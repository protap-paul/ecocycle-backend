import type { Types } from "mongoose";

import type {
    CollectionRequestStatus,
    PaymentStatus,
} from "./collection-request.js";

// Lifecycle of one gateway payment attempt. This is deliberately separate
// from CollectionRequest.paymentStatus (UNPAID/PENDING/PAID/FAILED), which is
// the short customer/admin-facing summary of the request's payment state.
export const PAYMENT_ATTEMPT_STATUSES = [
    "PENDING",
    // Gateway-verified, waiting for Task 10D's atomic confirmation.
    "VERIFIED",
    "SUCCESS",
    "FAILED",
    "CANCELLED",
    "EXPIRED",
    "SUPERSEDED",
] as const;

export type PaymentAttemptStatus =
    (typeof PAYMENT_ATTEMPT_STATUSES)[number];

// Transaction states accepted from the SSLCommerz validation API.
export const VERIFIED_GATEWAY_STATUSES = [
    "VALID",
    "VALIDATED",
] as const;

export type VerifiedGatewayStatus =
    (typeof VERIFIED_GATEWAY_STATUSES)[number];

export const PAYMENT_GATEWAYS = ["SSLCOMMERZ"] as const;

export type PaymentGateway = (typeof PAYMENT_GATEWAYS)[number];

export const PAYMENT_CURRENCIES = ["BDT"] as const;

export type PaymentCurrency = (typeof PAYMENT_CURRENCIES)[number];

// Persistent payment attempt document (collection: payments).
export interface PaymentDocument {
    _id: Types.ObjectId;
    requestId: Types.ObjectId;
    customerId: Types.ObjectId;
    transactionId: string;
    amount: number;
    currency: PaymentCurrency;
    gateway: PaymentGateway;
    status: PaymentAttemptStatus;
    // Never returned to the client; kept for gateway correlation/audit.
    gatewaySessionKey: string | null;
    gatewayUrl: string | null;
    expiresAt: Date;
    // Server-side validation record (never taken from callback parameters).
    valId: string | null;
    gatewayStatus: VerifiedGatewayStatus | null;
    bankTransactionId: string | null;
    verifiedAt: Date | null;
    reconciliationRequired: boolean;
    reconciliationReason: string | null;
    // Set only by Task 10D after atomic confirmation.
    paidAt: Date | null;
    failureReason: string | null;
    createdAt: Date;
    updatedAt: Date;
}

// Minimal response returned by the payment initiation endpoint.
export interface InitiatedPayment {
    paymentId: string;
    transactionId: string;
    gatewayUrl: string;
    amount: number;
    currency: PaymentCurrency;
    expiresAt: string;
}

/**
 * Safe customer-facing payment summary.
 *
 * Gateway session keys, validation ids, bank references and reconciliation
 * internals are intentionally excluded.
 */
export interface CustomerPaymentSummary {
    id: string;
    transactionId: string;
    requestId: string;
    requestNumber: string | null;
    requestStatus: CollectionRequestStatus | null;
    requestPaymentStatus: PaymentStatus | null;
    amount: number;
    currency: PaymentCurrency;
    gateway: PaymentGateway;
    status: PaymentAttemptStatus;
    createdAt: string;
    verifiedAt: string | null;
    paidAt: string | null;
    expiresAt: string;
}

export interface PaymentPagination {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
}

export interface CustomerPaymentListResult {
    payments: CustomerPaymentSummary[];
    pagination: PaymentPagination;
}

// Latest payment state for one owned collection request. The request
// summary is included so the result page never trusts redirect parameters.
export interface CustomerRequestPayments {
    request: {
        id: string;
        requestNumber: string;
        status: CollectionRequestStatus;
        paymentStatus: PaymentStatus;
        finalFee: number | null;
    };
    payments: CustomerPaymentSummary[];
}
