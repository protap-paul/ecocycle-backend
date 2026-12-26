import { Types } from "mongoose";

import CollectionRequestModel from "../models/collection-request.model.js";
import PaymentModel from "../models/payment.model.js";
import { getPaymentConfig } from "../config/payment.js";
import AppError from "../utils/AppError.js";
import { amountsMatch } from "../utils/currency.js";
import { isDuplicateKeyError } from "../utils/mongo-error.js";

import {
    validateSslCommerzTransaction,
    type SslCommerzValidationResult,
} from "./sslcommerz.service.js";

import {
    confirmVerifiedPayment,
    type PaymentConfirmationResult,
} from "./payment-confirmation.service.js";

import type { CollectionRequest } from "../types/collection-request.js";
import type { PaymentDocument } from "../types/payment.js";

export type TransactionValidator = (
    valId: string
) => Promise<SslCommerzValidationResult>;

export type PaymentCallbackOutcome =
    | "verified"
    | "already-verified"
    | "already-succeeded"
    | "confirmed"
    | "already-confirmed"
    | "duplicate"
    | "failed"
    | "cancelled"
    | "already-processed"
    | "ignored";

export interface PaymentCallbackResult {
    outcome: PaymentCallbackOutcome;
    paymentId: string;
    requestId: string;
}

export interface VerifiedCallbackPayload {
    valId: string;
    transactionId: string;
}

const toCallbackResult = (
    payment: PaymentDocument,
    outcome: PaymentCallbackOutcome
): PaymentCallbackResult => ({
    outcome,
    paymentId: payment._id.toString(),
    requestId: payment.requestId.toString(),
});

// The single transaction lookup used by every callback type. Callback values
// are only ever used as exact strings, never as MongoDB query operators.
const findPaymentByTransactionId = async (
    transactionId: string
): Promise<PaymentDocument> => {
    const payment = await PaymentModel.findOne({
        transactionId,
    }).lean<PaymentDocument>();

    if (!payment) {
        throw new AppError("Payment transaction not found.", 404);
    }

    return payment;
};

const hasProtectedPayment = (
    requestId: Types.ObjectId
): Promise<{ _id: Types.ObjectId } | null> =>
    PaymentModel.exists({
        requestId,
        status: { $in: ["VERIFIED", "SUCCESS"] },
    });

/**
 * Releases a pending request payment summary after a non-success callback.
 * A verified/successful transaction or another live attempt always wins.
 */
const releaseRequestPayment = async (
    requestId: Types.ObjectId,
    paymentId: Types.ObjectId
): Promise<void> => {
    const [protectedPayment, otherPendingAttempt] = await Promise.all([
        hasProtectedPayment(requestId),
        PaymentModel.exists({
            requestId,
            status: "PENDING",
            _id: { $ne: paymentId },
        }),
    ]);

    if (protectedPayment || otherPendingAttempt) {
        return;
    }

    // Only a still-pending, unpaid request is updated. A PAID request can
    // never be downgraded by a late failure/cancel callback.
    await CollectionRequestModel.updateOne(
        {
            _id: requestId,
            status: "AWAITING_PAYMENT",
            paymentStatus: "PENDING",
        },
        { $set: { paymentStatus: "FAILED" } }
    );
};

const processVerifiedCallback = async (
    payload: VerifiedCallbackPayload,
    validate: TransactionValidator
): Promise<PaymentCallbackResult> => {
    const payment = await findPaymentByTransactionId(
        payload.transactionId
    );

    // Idempotent replays: no gateway call and no state change.
    if (payment.status === "SUCCESS") {
        return toCallbackResult(payment, "already-succeeded");
    }

    if (
        payment.status === "VERIFIED" &&
        payment.valId === payload.valId
    ) {
        return toCallbackResult(payment, "already-verified");
    }

    if (payment.status === "SUPERSEDED") {
        return toCallbackResult(payment, "duplicate");
    }

    // A recorded validation must never be overwritten by a different one.
    if (
        payment.valId &&
        payment.valId !== payload.valId &&
        ["VERIFIED", "SUCCESS", "SUPERSEDED"].includes(payment.status)
    ) {
        throw new AppError(
            "Payment verification conflict. Please contact support.",
            409
        );
    }

    // Only the gateway's server-to-server response decides validity. The
    // posted callback status is never read.
    const validation = await validate(payload.valId);

    if (validation.transactionId !== payment.transactionId) {
        throw new AppError(
            "The verified payment transaction does not match this request.",
            400
        );
    }

    if (!amountsMatch(validation.amount, payment.amount)) {
        throw new AppError(
            "The verified payment amount does not match this request.",
            400
        );
    }

    if (
        validation.currency.toUpperCase() !==
        payment.currency.toUpperCase()
    ) {
        throw new AppError(
            "The verified payment currency does not match this request.",
            400
        );
    }

    const [request, otherSuccessfulPayment] = await Promise.all([
        CollectionRequestModel.findById(
            payment.requestId
        ).lean<CollectionRequest>(),
        PaymentModel.exists({
            requestId: payment.requestId,
            status: { $in: ["VERIFIED", "SUCCESS"] },
            _id: { $ne: payment._id },
        }),
    ]);

    if (!request) {
        throw new AppError("Collection request not found.", 404);
    }

    // A verified payment is never discarded: if another transaction already
    // settled this request it is kept and flagged for reconciliation.
    const isDuplicate =
        Boolean(otherSuccessfulPayment) ||
        request.paymentStatus === "PAID";

    const verifiedAt = new Date();

    const update = isDuplicate
        ? {
              $set: {
                  status: "SUPERSEDED",
                  valId: payload.valId,
                  gatewayStatus: validation.status,
                  bankTransactionId: validation.bankTransactionId,
                  verifiedAt,
                  reconciliationRequired: true,
                  reconciliationReason:
                      "Another payment already settled this request.",
              },
          }
        : {
              $set: {
                  status: "VERIFIED",
                  valId: payload.valId,
                  gatewayStatus: validation.status,
                  bankTransactionId: validation.bankTransactionId,
                  verifiedAt,
              },
          };

    // Expired (and previously failed) attempts are reconciled rather than
    // rejected when the gateway confirms that money was received.
    let updatedPayment: PaymentDocument | null = null;
    let verifiedIndexConflict = false;

    try {
        updatedPayment = await PaymentModel.findOneAndUpdate(
            {
                _id: payment._id,
                status: {
                    $in: ["PENDING", "EXPIRED", "FAILED", "CANCELLED"],
                },
            },
            update,
            { new: true }
        ).lean<PaymentDocument>();
    } catch (error) {
        if (!isDuplicateKeyError(error)) {
            throw error;
        }

        // The unique verified-payment index rejected this attempt because
        // another transaction was verified first. Keep this one for
        // reconciliation instead of discarding it.
        verifiedIndexConflict = true;
    }

    if (verifiedIndexConflict) {
        const supersededPayment = await PaymentModel.findOneAndUpdate(
            {
                _id: payment._id,
                status: {
                    $in: ["PENDING", "EXPIRED", "FAILED", "CANCELLED"],
                },
            },
            {
                $set: {
                    status: "SUPERSEDED",
                    valId: payload.valId,
                    gatewayStatus: validation.status,
                    bankTransactionId: validation.bankTransactionId,
                    verifiedAt,
                    reconciliationRequired: true,
                    reconciliationReason:
                        "Another payment was verified first.",
                },
            },
            { new: true }
        ).lean<PaymentDocument>();

        if (supersededPayment) {
            return toCallbackResult(supersededPayment, "duplicate");
        }
    }

    if (updatedPayment) {
        return toCallbackResult(
            updatedPayment,
            isDuplicate ? "duplicate" : "verified"
        );
    }

    // A concurrent callback won the race. Resolve idempotently.
    const current = await PaymentModel.findById(
        payment._id
    ).lean<PaymentDocument>();

    if (!current) {
        throw new AppError("Payment transaction not found.", 404);
    }

    if (current.status === "SUCCESS") {
        return toCallbackResult(current, "already-succeeded");
    }

    if (
        current.status === "VERIFIED" &&
        current.valId === payload.valId
    ) {
        return toCallbackResult(current, "already-verified");
    }

    if (current.status === "SUPERSEDED") {
        return toCallbackResult(current, "duplicate");
    }

    throw new AppError(
        "Payment verification conflict. Please contact support.",
        409
    );
};

/**
 * Success callback: validates the transaction server-side and records the
 * verified state. Task 10D is responsible for the atomic request update.
 */
export const processSuccessCallback = (
    payload: VerifiedCallbackPayload,
    validate: TransactionValidator = validateSslCommerzTransaction
): Promise<PaymentCallbackResult> =>
    processVerifiedCallback(payload, validate);

/**
 * IPN callback: shares the exact same validation path as the browser
 * success callback so both channels are equally strict and idempotent.
 */
export const processIpnCallback = (
    payload: VerifiedCallbackPayload,
    validate: TransactionValidator = validateSslCommerzTransaction
): Promise<PaymentCallbackResult> =>
    processVerifiedCallback(payload, validate);

export type PaymentConfirmationHandler = (
    paymentId: string
) => Promise<PaymentConfirmationResult>;

/**
 * Production callback path used by both the browser success callback and the
 * IPN: verify with SSLCommerz first, then atomically confirm the payment.
 * Repeated deliveries are idempotent.
 */
export const verifyAndConfirmPayment = async (
    payload: VerifiedCallbackPayload,
    validate: TransactionValidator = validateSslCommerzTransaction,
    confirm: PaymentConfirmationHandler = confirmVerifiedPayment
): Promise<PaymentCallbackResult> => {
    const verification = await processVerifiedCallback(
        payload,
        validate
    );

    if (verification.outcome === "duplicate") {
        return verification;
    }

    const confirmation = await confirm(verification.paymentId);

    return {
        outcome:
            confirmation.outcome === "duplicate"
                ? "duplicate"
                : confirmation.outcome === "already-confirmed"
                  ? "already-confirmed"
                  : "confirmed",
        paymentId: confirmation.paymentId,
        requestId: confirmation.requestId,
    };
};

const processNegativeCallback = async (
    transactionId: string,
    nextStatus: "FAILED" | "CANCELLED"
): Promise<PaymentCallbackResult> => {
    const payment = await findPaymentByTransactionId(transactionId);

    // A failure/cancel signal is never authoritative enough to downgrade a
    // verified or completed transaction.
    if (
        payment.status === "VERIFIED" ||
        payment.status === "SUCCESS"
    ) {
        return toCallbackResult(payment, "ignored");
    }

    if (payment.status === "SUPERSEDED") {
        return toCallbackResult(payment, "ignored");
    }

    if (payment.status === nextStatus) {
        return toCallbackResult(payment, "already-processed");
    }

    const updatedPayment = await PaymentModel.findOneAndUpdate(
        {
            _id: payment._id,
            // Stale attempts may still be released; verified ones never are.
            status: { $in: ["PENDING", "EXPIRED"] },
        },
        {
            $set: {
                status: nextStatus,
                failureReason:
                    nextStatus === "FAILED"
                        ? "The payment gateway reported a failed payment."
                        : "The payment was cancelled by the customer.",
            },
        },
        { new: true }
    ).lean<PaymentDocument>();

    if (!updatedPayment) {
        const current = await PaymentModel.findById(
            payment._id
        ).lean<PaymentDocument>();

        if (!current) {
            throw new AppError("Payment transaction not found.", 404);
        }

        if (current.status === nextStatus) {
            return toCallbackResult(current, "already-processed");
        }

        // Concurrent verification/success always wins.
        return toCallbackResult(current, "ignored");
    }

    await releaseRequestPayment(
        updatedPayment.requestId,
        updatedPayment._id
    );

    return toCallbackResult(
        updatedPayment,
        nextStatus === "FAILED" ? "failed" : "cancelled"
    );
};

/**
 * Fail callback.
 *
 * SSLCommerz does not provide a validation API for unsuccessful
 * transactions (the validation API only accepts a successful `val_id`).
 * The only trusted element is the exact `tran_id` we generated, so a fail
 * callback is treated as a non-authoritative negative signal: it may release
 * a pending/expired attempt but can never downgrade a verified or successful
 * payment. A later verified success always reconciles a failed attempt.
 */
export const processFailCallback = (
    transactionId: string
): Promise<PaymentCallbackResult> =>
    processNegativeCallback(transactionId, "FAILED");

/** Cancel callback: same non-authoritative strategy as the fail callback. */
export const processCancelCallback = (
    transactionId: string
): Promise<PaymentCallbackResult> =>
    processNegativeCallback(transactionId, "CANCELLED");

export const getCallbackOutcomeHint = (
    outcome: PaymentCallbackOutcome
): string => {
    switch (outcome) {
        case "verified":
        case "already-verified":
            return "verified";
        case "already-succeeded":
        case "confirmed":
        case "already-confirmed":
            return "paid";
        case "duplicate":
            return "duplicate";
        case "failed":
            return "failed";
        case "cancelled":
            return "cancelled";
        case "already-processed":
        case "ignored":
            return "pending";
        default:
            return "invalid";
    }
};

// Browser redirects carry only non-authoritative hints and a request id.
// The result page must fetch the authoritative request/payment state.
export const buildPaymentResultRedirectUrl = (options: {
    outcome: string;
    requestId?: string | null;
}): string => {
    const { clientUrl } = getPaymentConfig();

    const url = new URL("/dashboard/payments/result", clientUrl);

    url.searchParams.set("payment", options.outcome);

    if (options.requestId) {
        url.searchParams.set("requestId", options.requestId);
    }

    return url.toString();
};
