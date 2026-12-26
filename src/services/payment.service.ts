import { randomBytes } from "node:crypto";

import { Types, type ClientSession } from "mongoose";

import CollectionRequestModel from "../models/collection-request.model.js";
import PaymentModel from "../models/payment.model.js";
import AppError from "../utils/AppError.js";
import { isDuplicateKeyError } from "../utils/mongo-error.js";
import { runInTransaction, sessionOptions } from "../utils/transaction.js";

import {
    createSslCommerzSession,
    SslCommerzError,
    type CreateSslCommerzSessionInput,
    type SslCommerzSession,
} from "./sslcommerz.service.js";

import type { ListCustomerPaymentsQuery } from "../validators/payment.validator.js";

import type {
    CollectionRequest,
    CollectionRequestStatus,
    PaymentStatus,
} from "../types/collection-request.js";
import type {
    CustomerPaymentListResult,
    CustomerPaymentSummary,
    CustomerRequestPayments,
    InitiatedPayment,
    PaymentCurrency,
    PaymentDocument,
} from "../types/payment.js";

// A pending gateway session is only reused while it is fresh. After this
// window the attempt is expired and the customer may start a new one.
export const PAYMENT_ATTEMPT_TTL_MS = 15 * 60 * 1000;

export type PaymentSessionCreator = (
    input: CreateSslCommerzSessionInput
) => Promise<SslCommerzSession>;

export interface PaymentInitiationResult {
    payment: InitiatedPayment;
    reused: boolean;
}

// The request shape required after assertRequestPayable succeeds.
export type PayableCollectionRequest = CollectionRequest & {
    finalFee: number;
};

const parseCustomerId = (customerId: string): Types.ObjectId => {
    if (!Types.ObjectId.isValid(customerId)) {
        throw new AppError("Invalid customer ID.", 401);
    }

    return new Types.ObjectId(customerId);
};

const parseRequestId = (requestId: string): Types.ObjectId => {
    if (!Types.ObjectId.isValid(requestId)) {
        throw new AppError("Invalid collection request ID.", 400);
    }

    return new Types.ObjectId(requestId);
};

/**
 * Every payment rule is enforced here, never in the UI:
 * the request must be awaiting payment, not already paid, and have a
 * positive server-calculated final fee.
 */
export function assertRequestPayable(
    request: CollectionRequest
): asserts request is PayableCollectionRequest {
    if (request.status !== "AWAITING_PAYMENT") {
        throw new AppError(
            `Payment is not available while the request status is ${request.status}.`,
            409
        );
    }

    if (request.paymentStatus === "PAID") {
        throw new AppError(
            "This collection request has already been paid.",
            409
        );
    }

    if (request.finalFee === null || request.finalFee === undefined) {
        throw new AppError(
            "The final fee has not been calculated for this request yet.",
            409
        );
    }

    if (request.finalFee <= 0) {
        throw new AppError(
            "This request has no payable amount.",
            409
        );
    }
}

export const isPaymentAttemptExpired = (
    expiresAt: Date,
    now: Date
): boolean => expiresAt.getTime() <= now.getTime();

// The gateway transaction id is always generated on the backend. The unique
// database index turns any accidental collision into a safe retryable error.
export const generatePaymentTransactionId = (): string =>
    `PAY-${Date.now().toString(36).toUpperCase()}-${randomBytes(6)
        .toString("hex")
        .toUpperCase()}`;

const toInitiatedPayment = (
    payment: PaymentDocument
): InitiatedPayment => {
    if (!payment.gatewayUrl) {
        throw new AppError(
            "The payment session is not ready yet.",
            409
        );
    }

    return {
        paymentId: payment._id.toString(),
        transactionId: payment.transactionId,
        gatewayUrl: payment.gatewayUrl,
        amount: payment.amount,
        currency: payment.currency,
        expiresAt: payment.expiresAt.toISOString(),
    };
};

const createPaymentAttempt = async (
    input: {
        requestId: Types.ObjectId;
        customerId: Types.ObjectId;
        amount: number;
        expiresAt: Date;
    },
    session: ClientSession | null
): Promise<PaymentDocument> => {
    const documents = await PaymentModel.create(
        [
            {
                requestId: input.requestId,
                customerId: input.customerId,
                transactionId: generatePaymentTransactionId(),
                amount: input.amount,
                currency: "BDT" as PaymentCurrency,
                gateway: "SSLCOMMERZ",
                status: "PENDING",
                expiresAt: input.expiresAt,
            },
        ],
        sessionOptions(session)
    );

    const created = documents[0];

    if (!created) {
        throw new Error("Payment attempt was not created.");
    }

    return created.toObject() as PaymentDocument;
};

/**
 * Marks a gateway initialization failure and restores the request payment
 * state only when no verified/successful (or other active) payment exists.
 */
const cleanupFailedAttempt = async (
    paymentId: Types.ObjectId,
    requestId: Types.ObjectId
): Promise<void> => {
    await PaymentModel.updateOne(
        { _id: paymentId, status: "PENDING" },
        {
            $set: {
                status: "FAILED",
                failureReason:
                    "The payment gateway session could not be created.",
                gatewayUrl: null,
                gatewaySessionKey: null,
            },
        }
    );

    const [hasProtectedPayment, hasOtherPendingAttempt] =
        await Promise.all([
            PaymentModel.exists({
                requestId,
                status: { $in: ["VERIFIED", "SUCCESS"] },
            }),
            PaymentModel.exists({
                requestId,
                status: "PENDING",
                _id: { $ne: paymentId },
            }),
        ]);

    if (hasProtectedPayment || hasOtherPendingAttempt) {
        return;
    }

    await CollectionRequestModel.updateOne(
        {
            _id: requestId,
            status: "AWAITING_PAYMENT",
            paymentStatus: "PENDING",
        },
        { $set: { paymentStatus: "FAILED" } }
    );
};

type PaymentReservation =
    | {
          reused: true;
          payment: InitiatedPayment;
          request: PayableCollectionRequest;
      }
    | {
          reused: false;
          payment: PaymentDocument;
          request: PayableCollectionRequest;
      };

/**
 * Customer payment initiation.
 *
 * Identity comes exclusively from the verified JWT. The request is looked up
 * by both request id and customer id, so another customer's request is
 * indistinguishable from a missing one (404).
 *
 * The database reservation (attempt + request payment status) runs in a short
 * transaction. The external gateway call happens afterwards so no transaction
 * is held open during network I/O; failures clean the attempt up.
 */
export const initiatePayment = async (
    customerId: string,
    requestId: string,
    createSession: PaymentSessionCreator = createSslCommerzSession
): Promise<PaymentInitiationResult> => {
    const customerObjectId = parseCustomerId(customerId);
    const requestObjectId = parseRequestId(requestId);

    let reservation: PaymentReservation;

    try {
        reservation = await runInTransaction(async (session) => {
            const request = await CollectionRequestModel.findOne(
                {
                    _id: requestObjectId,
                    customerId: customerObjectId,
                },
                null,
                sessionOptions(session)
            ).lean<CollectionRequest>();

            if (!request) {
                throw new AppError(
                    "Collection request not found.",
                    404
                );
            }

            assertRequestPayable(request);

            // A verified (or already successful) transaction always wins over
            // a new attempt, even before Task 10D updates the request.
            const settledAttempt = await PaymentModel.findOne(
                {
                    requestId: requestObjectId,
                    status: { $in: ["VERIFIED", "SUCCESS"] },
                },
                { _id: 1 },
                sessionOptions(session)
            ).lean();

            if (settledAttempt) {
                throw new AppError(
                    "This request already has a verified payment. Please wait for confirmation.",
                    409
                );
            }

            const now = new Date();

            const activeAttempt = await PaymentModel.findOne(
                {
                    requestId: requestObjectId,
                    status: "PENDING",
                },
                null,
                sessionOptions(session)
            ).lean<PaymentDocument>();

            if (activeAttempt) {
                if (
                    !isPaymentAttemptExpired(
                        activeAttempt.expiresAt,
                        now
                    )
                ) {
                    if (activeAttempt.gatewayUrl) {
                        return {
                            reused: true,
                            payment:
                                toInitiatedPayment(activeAttempt),
                            request,
                        };
                    }

                    throw new AppError(
                        "A payment attempt is already being initialized. Please try again in a moment.",
                        409
                    );
                }

                const expiredAttempt =
                    await PaymentModel.findOneAndUpdate(
                        {
                            _id: activeAttempt._id,
                            status: "PENDING",
                            expiresAt: { $lte: now },
                        },
                        {
                            $set: {
                                status: "EXPIRED",
                                failureReason:
                                    "Payment session expired.",
                            },
                        },
                        {
                            new: true,
                            ...sessionOptions(session),
                        }
                    ).lean<PaymentDocument>();

                if (!expiredAttempt) {
                    throw new AppError(
                        "A payment attempt is already in progress. Please try again in a moment.",
                        409
                    );
                }
            }

            const payment = await createPaymentAttempt(
                {
                    requestId: requestObjectId,
                    customerId: customerObjectId,
                    amount: request.finalFee,
                    expiresAt: new Date(
                        now.getTime() + PAYMENT_ATTEMPT_TTL_MS
                    ),
                },
                session
            );

            const reservedRequest =
                await CollectionRequestModel.findOneAndUpdate(
                    {
                        _id: requestObjectId,
                        customerId: customerObjectId,
                        status: "AWAITING_PAYMENT",
                        paymentStatus: { $ne: "PAID" },
                    },
                    { $set: { paymentStatus: "PENDING" } },
                    {
                        new: true,
                        ...sessionOptions(session),
                    }
                );

            if (!reservedRequest) {
                await PaymentModel.updateOne(
                    { _id: payment._id, status: "PENDING" },
                    {
                        $set: {
                            status: "FAILED",
                            failureReason:
                                "The request is no longer awaiting payment.",
                        },
                    },
                    sessionOptions(session)
                );

                throw new AppError(
                    "The request is no longer awaiting payment. Please reload and try again.",
                    409
                );
            }

            return {
                reused: false,
                payment,
                request,
            };
        });
    } catch (error) {
        // Another initiation won the race for the single active attempt.
        if (isDuplicateKeyError(error)) {
            const existingAttempt = await PaymentModel.findOne({
                requestId: requestObjectId,
                status: "PENDING",
            }).lean<PaymentDocument>();

            if (existingAttempt?.gatewayUrl) {
                return {
                    payment: toInitiatedPayment(existingAttempt),
                    reused: true,
                };
            }

            throw new AppError(
                "A payment attempt is already in progress. Please try again in a moment.",
                409
            );
        }

        throw error;
    }

    if (reservation.reused) {
        return {
            payment: reservation.payment,
            reused: true,
        };
    }

    const { payment, request } = reservation;

    let gatewaySession: SslCommerzSession;

    try {
        gatewaySession = await createSession({
            paymentId: payment._id.toString(),
            transactionId: payment.transactionId,
            amount: payment.amount,
            requestNumber: request.requestNumber,
            customer: {
                name: request.customerSnapshot.name,
                email: request.customerSnapshot.email,
                phoneNumber: request.customerSnapshot.phoneNumber,
                address: request.pickupAddress,
                city: request.serviceAreaSnapshot.city,
            },
        });
    } catch (error) {
        await cleanupFailedAttempt(payment._id, requestObjectId);

        if (error instanceof AppError) {
            throw error;
        }

        if (
            error instanceof SslCommerzError &&
            error.code === "TIMEOUT"
        ) {
            throw new AppError(
                "The payment gateway timed out. Please try again.",
                504
            );
        }

        throw new AppError(
            "Unable to create a payment session with the gateway. Please try again.",
            502
        );
    }

    const finalizedPayment = await PaymentModel.findOneAndUpdate(
        { _id: payment._id, status: "PENDING" },
        {
            $set: {
                gatewayUrl: gatewaySession.gatewayUrl,
                gatewaySessionKey: gatewaySession.sessionKey,
            },
        },
        { new: true }
    ).lean<PaymentDocument>();

    if (!finalizedPayment) {
        throw new AppError(
            "The payment attempt changed while the session was being created. Please retry.",
            409
        );
    }

    return {
        payment: toInitiatedPayment(finalizedPayment),
        reused: false,
    };
};

const PAYMENTS_PER_REQUEST_LIMIT = 20;

type PaymentRequestSummary = {
    _id: Types.ObjectId;
    requestNumber: string;
    status: CollectionRequestStatus;
    paymentStatus: PaymentStatus;
};

// Only safe, customer-relevant fields leave the backend.
const toCustomerPaymentSummary = (
    payment: PaymentDocument,
    request: {
        requestNumber: string;
        status: CollectionRequestStatus;
        paymentStatus: PaymentStatus;
    } | null
): CustomerPaymentSummary => ({
    id: payment._id.toString(),
    transactionId: payment.transactionId,
    requestId: payment.requestId.toString(),
    requestNumber: request?.requestNumber ?? null,
    requestStatus: request?.status ?? null,
    requestPaymentStatus: request?.paymentStatus ?? null,
    amount: payment.amount,
    currency: payment.currency,
    gateway: payment.gateway,
    status: payment.status,
    createdAt: payment.createdAt.toISOString(),
    verifiedAt: payment.verifiedAt
        ? new Date(payment.verifiedAt).toISOString()
        : null,
    paidAt: payment.paidAt
        ? new Date(payment.paidAt).toISOString()
        : null,
    expiresAt: payment.expiresAt.toISOString(),
});

// Payment history is always scoped by the JWT customer id.
export const listCustomerPayments = async (
    customerId: string,
    query: ListCustomerPaymentsQuery
): Promise<CustomerPaymentListResult> => {
    const customerObjectId = parseCustomerId(customerId);
    const skip = (query.page - 1) * query.limit;

    const [payments, total] = await Promise.all([
        PaymentModel.find({ customerId: customerObjectId })
            .sort({ createdAt: -1, _id: -1 })
            .skip(skip)
            .limit(query.limit)
            .lean<PaymentDocument[]>(),
        PaymentModel.countDocuments({ customerId: customerObjectId }),
    ]);

    const requestObjectIds = [
        ...new Set(
            payments.map((payment) => payment.requestId.toString())
        ),
    ].map((id) => new Types.ObjectId(id));

    const requests = requestObjectIds.length
        ? await CollectionRequestModel.find(
              { _id: { $in: requestObjectIds } },
              { requestNumber: 1, status: 1, paymentStatus: 1 }
          ).lean<PaymentRequestSummary[]>()
        : [];

    const requestById = new Map(
        requests.map((request) => [request._id.toString(), request])
    );

    const totalPages = Math.max(1, Math.ceil(total / query.limit));

    return {
        payments: payments.map((payment) =>
            toCustomerPaymentSummary(
                payment,
                requestById.get(payment.requestId.toString()) ?? null
            )
        ),
        pagination: {
            page: query.page,
            limit: query.limit,
            total,
            totalPages,
            hasNextPage: query.page < totalPages,
            hasPreviousPage: query.page > 1,
        },
    };
};

// One owned request with its latest payment attempts. Used by the payment
// result page so redirect parameters are never authoritative.
export const getCustomerRequestPayments = async (
    customerId: string,
    requestId: string
): Promise<CustomerRequestPayments> => {
    const customerObjectId = parseCustomerId(customerId);
    const requestObjectId = parseRequestId(requestId);

    const request = await CollectionRequestModel.findOne(
        { _id: requestObjectId, customerId: customerObjectId },
        { requestNumber: 1, status: 1, paymentStatus: 1, finalFee: 1 }
    ).lean<{
        _id: Types.ObjectId;
        requestNumber: string;
        status: CollectionRequestStatus;
        paymentStatus: PaymentStatus;
        finalFee: number | null;
    }>();

    if (!request) {
        throw new AppError("Collection request not found.", 404);
    }

    const payments = await PaymentModel.find({
        requestId: requestObjectId,
        customerId: customerObjectId,
    })
        .sort({ createdAt: -1, _id: -1 })
        .limit(PAYMENTS_PER_REQUEST_LIMIT)
        .lean<PaymentDocument[]>();

    return {
        request: {
            id: request._id.toString(),
            requestNumber: request.requestNumber,
            status: request.status,
            paymentStatus: request.paymentStatus,
            finalFee: request.finalFee ?? null,
        },
        payments: payments.map((payment) =>
            toCustomerPaymentSummary(payment, request)
        ),
    };
};
