import { Types, type ClientSession } from "mongoose";

import CollectionRequestModel from "../models/collection-request.model.js";
import PaymentModel from "../models/payment.model.js";
import AppError from "../utils/AppError.js";
import { amountsMatch } from "../utils/currency.js";
import { isDuplicateKeyError } from "../utils/mongo-error.js";
import { runInTransaction, sessionOptions } from "../utils/transaction.js";

import {
    buildNotificationDedupeKey,
    createNotifications,
    getAdminRecipients,
    type CreateNotificationInput,
} from "./notification.service.js";

import type { CollectionRequest } from "../types/collection-request.js";
import type { PaymentDocument } from "../types/payment.js";

export type PaymentConfirmationOutcome =
    | "confirmed"
    | "already-confirmed"
    | "duplicate";

export interface PaymentConfirmationResult {
    outcome: PaymentConfirmationOutcome;
    paymentId: string;
    requestId: string;
}

export type PaymentNotificationCreator = (
    inputs: CreateNotificationInput[],
    session: ClientSession | null
) => Promise<number>;

// Injected in tests to simulate the standalone-MongoDB fallback.
export type PaymentTransactionRunner = <T>(
    work: (session: ClientSession | null) => Promise<T>
) => Promise<T>;

// A verified payment that cannot be applied to its request is never
// discarded: it is flagged for manual reconciliation and the error surfaces.
class PaymentReconciliationError extends AppError {
    constructor(message: string) {
        super(message, 409);
        this.name = "PaymentReconciliationError";
    }
}

const toConfirmationResult = (
    payment: PaymentDocument,
    outcome: PaymentConfirmationOutcome
): PaymentConfirmationResult => ({
    outcome,
    paymentId: payment._id.toString(),
    requestId: payment.requestId.toString(),
});

const flagReconciliation = async (
    paymentId: Types.ObjectId,
    reason: string
): Promise<void> => {
    await PaymentModel.updateOne(
        { _id: paymentId, status: "VERIFIED" },
        {
            $set: {
                reconciliationRequired: true,
                reconciliationReason: reason.slice(0, 500),
            },
        }
    );
};

const markSuperseded = async (
    paymentId: Types.ObjectId,
    reason: string
): Promise<PaymentDocument | null> =>
    PaymentModel.findOneAndUpdate(
        { _id: paymentId, status: "VERIFIED" },
        {
            $set: {
                status: "SUPERSEDED",
                reconciliationRequired: true,
                reconciliationReason: reason.slice(0, 500),
            },
        },
        { new: true }
    ).lean<PaymentDocument>();

/**
 * Resolves a confirmation that lost a race. It never downgrades a successful
 * payment and never leaves a verified one silently discarded.
 */
const resolveConfirmationConflict = async (
    paymentId: Types.ObjectId
): Promise<PaymentConfirmationResult | null> => {
    const payment = await PaymentModel.findById(
        paymentId
    ).lean<PaymentDocument>();

    if (!payment) {
        return null;
    }

    if (payment.status === "SUCCESS") {
        const request = await CollectionRequestModel.findById(
            payment.requestId
        ).lean<CollectionRequest>();

        return request?.paymentStatus === "PAID"
            ? toConfirmationResult(payment, "already-confirmed")
            : null;
    }

    if (payment.status === "VERIFIED") {
        const request = await CollectionRequestModel.findById(
            payment.requestId
        ).lean<CollectionRequest>();

        if (
            request &&
            (request.paymentStatus === "PAID" ||
                request.status === "PAID" ||
                request.status === "COMPLETED")
        ) {
            const superseded = await markSuperseded(
                paymentId,
                "Another payment already settled this request."
            );

            if (superseded) {
                return toConfirmationResult(superseded, "duplicate");
            }
        }
    }

    return null;
};

/**
 * Atomically confirms one gateway-verified payment.
 *
 * Inside a single MongoDB transaction:
 * - the payment must be VERIFIED with its validation record intact,
 * - the request must belong to the same customer and be AWAITING_PAYMENT,
 * - the payment amount must equal the request final fee (integer paisa),
 * - the payment moves VERIFIED -> SUCCESS and gets paidAt,
 * - the request moves AWAITING_PAYMENT -> PAID (paymentStatus PAID) with a
 *   PAID timeline entry whose timestamp drives monthly revenue reporting,
 * - customer and Admin notifications are inserted through the existing
 *   notification service with idempotent dedupe keys.
 *
 * Any failure rolls the whole unit back, leaving the payment VERIFIED so a
 * retried IPN or an Admin reconciliation can process it again.
 */
export const confirmVerifiedPayment = async (
    paymentId: string,
    notify: PaymentNotificationCreator = createNotifications,
    runTransaction: PaymentTransactionRunner = runInTransaction
): Promise<PaymentConfirmationResult> => {
    if (!Types.ObjectId.isValid(paymentId)) {
        throw new AppError("Invalid payment ID.", 400);
    }

    const paymentObjectId = new Types.ObjectId(paymentId);

    try {
        return await runTransaction(async (session) => {
            // Settlement is a multi-document financial operation: it must
            // never run through the standalone-MongoDB fallback (session
            // null), which cannot roll back a partial payment.
            if (!session) {
                throw new AppError(
                    "Payment confirmation requires a MongoDB transaction, which is not available.",
                    503
                );
            }

            const payment = await PaymentModel.findById(
                paymentObjectId,
                null,
                sessionOptions(session)
            ).lean<PaymentDocument>();

            if (!payment) {
                throw new AppError("Payment not found.", 404);
            }

            if (payment.status === "SUPERSEDED") {
                return toConfirmationResult(payment, "duplicate");
            }

            const request = await CollectionRequestModel.findById(
                payment.requestId,
                null,
                sessionOptions(session)
            ).lean<CollectionRequest>();

            if (!request) {
                throw new AppError("Collection request not found.", 404);
            }

            if (payment.status === "SUCCESS") {
                if (request.paymentStatus === "PAID") {
                    return toConfirmationResult(
                        payment,
                        "already-confirmed"
                    );
                }

                throw new PaymentReconciliationError(
                    "A successful payment is not reflected on its collection request."
                );
            }

            if (payment.status !== "VERIFIED") {
                throw new AppError(
                    "Only gateway-verified payments can be confirmed.",
                    409
                );
            }

            if (
                !payment.valId ||
                !payment.verifiedAt ||
                !payment.gatewayStatus
            ) {
                throw new PaymentReconciliationError(
                    "The verified payment is missing its gateway validation record."
                );
            }

            if (!request.customerId.equals(payment.customerId)) {
                throw new PaymentReconciliationError(
                    "The payment owner does not match the collection request owner."
                );
            }

            if (
                request.paymentStatus === "PAID" ||
                request.status === "PAID" ||
                request.status === "COMPLETED"
            ) {
                const superseded = await PaymentModel.findOneAndUpdate(
                    { _id: payment._id, status: "VERIFIED" },
                    {
                        $set: {
                            status: "SUPERSEDED",
                            reconciliationRequired: true,
                            reconciliationReason:
                                "The collection request was already paid by another transaction.",
                        },
                    },
                    {
                        new: true,
                        ...sessionOptions(session),
                    }
                ).lean<PaymentDocument>();

                return toConfirmationResult(
                    superseded ?? payment,
                    "duplicate"
                );
            }

            if (request.status !== "AWAITING_PAYMENT") {
                throw new PaymentReconciliationError(
                    `The request cannot be paid while its status is ${request.status}.`
                );
            }

            if (
                request.finalFee === null ||
                request.finalFee === undefined
            ) {
                throw new PaymentReconciliationError(
                    "The request has no final fee to confirm."
                );
            }

            if (!amountsMatch(payment.amount, request.finalFee)) {
                throw new PaymentReconciliationError(
                    "The verified payment amount does not match the request final fee."
                );
            }

            if (payment.currency !== "BDT") {
                throw new PaymentReconciliationError(
                    "The verified payment currency is not BDT."
                );
            }

            const paidAt = new Date();

            const confirmedPayment =
                await PaymentModel.findOneAndUpdate(
                    { _id: payment._id, status: "VERIFIED" },
                    { $set: { status: "SUCCESS", paidAt } },
                    {
                        new: true,
                        ...sessionOptions(session),
                    }
                ).lean<PaymentDocument>();

            if (!confirmedPayment) {
                throw new AppError(
                    "The payment changed while it was being confirmed.",
                    409
                );
            }

            const updatedRequest =
                await CollectionRequestModel.findOneAndUpdate(
                    {
                        _id: request._id,
                        customerId: payment.customerId,
                        status: "AWAITING_PAYMENT",
                        paymentStatus: { $ne: "PAID" },
                    },
                    {
                        $set: {
                            status: "PAID",
                            paymentStatus: "PAID",
                        },
                        $push: {
                            timeline: {
                                status: "PAID",
                                message: `Payment of ৳${request.finalFee} received via SSLCommerz.`,
                                actorRole: "system",
                                actorId: null,
                                createdAt: paidAt,
                            },
                        },
                    },
                    {
                        new: true,
                        ...sessionOptions(session),
                    }
                ).lean<CollectionRequest>();

            if (!updatedRequest) {
                throw new AppError(
                    "The request changed while the payment was being confirmed.",
                    409
                );
            }

            const adminRecipients = await getAdminRecipients(
                null,
                session
            );

            // Stable across transaction retries so notification delivery
            // stays idempotent.
            const eventTimestamp = payment.verifiedAt;

            const notifications: CreateNotificationInput[] = [
                {
                    userId: request.customerId,
                    recipientRole: "customer",
                    type: "PAYMENT_SUCCESS",
                    title: "Payment received",
                    message: `Your payment of ৳${request.finalFee} for request ${request.requestNumber} was received successfully.`,
                    requestId: request._id,
                    requestNumber: request.requestNumber,
                    dedupeKey: buildNotificationDedupeKey(
                        request._id,
                        "PAYMENT_SUCCESS",
                        request.customerId,
                        eventTimestamp
                    ),
                },
                ...adminRecipients.map((adminUserId) => ({
                    userId: adminUserId,
                    recipientRole: "admin" as const,
                    type: "PAYMENT_SUCCESS" as const,
                    title: "Payment received",
                    message: `Payment of ৳${request.finalFee} received for ${request.requestNumber} from ${request.customerSnapshot.name}.`,
                    requestId: request._id,
                    requestNumber: request.requestNumber,
                    dedupeKey: buildNotificationDedupeKey(
                        request._id,
                        "PAYMENT_SUCCESS",
                        adminUserId,
                        eventTimestamp
                    ),
                })),
            ];

            await notify(notifications, session);

            return toConfirmationResult(confirmedPayment, "confirmed");
        });
    } catch (error) {
        if (isDuplicateKeyError(error)) {
            const resolved = await resolveConfirmationConflict(
                paymentObjectId
            );

            if (resolved) {
                return resolved;
            }
        }

        if (error instanceof PaymentReconciliationError) {
            await flagReconciliation(paymentObjectId, error.message);
            throw error;
        }

        if (error instanceof AppError && error.statusCode === 409) {
            const resolved = await resolveConfirmationConflict(
                paymentObjectId
            );

            if (resolved) {
                return resolved;
            }
        }

        throw error;
    }
};
