import mongoose, { Schema, type Model } from "mongoose";

import {
    PAYMENT_ATTEMPT_STATUSES,
    PAYMENT_CURRENCIES,
    PAYMENT_GATEWAYS,
    VERIFIED_GATEWAY_STATUSES,
    type PaymentDocument,
} from "../types/payment.js";

const paymentSchema = new Schema<PaymentDocument>(
    {
        requestId: {
            type: Schema.Types.ObjectId,
            required: true,
            ref: "CollectionRequest",
        },

        customerId: {
            type: Schema.Types.ObjectId,
            required: true,
            ref: "User",
        },

        // Server-generated id shared with the gateway as `tran_id`.
        transactionId: {
            type: String,
            required: true,
            trim: true,
            maxlength: 64,
        },

        amount: {
            type: Number,
            required: true,
            min: 0,
        },

        currency: {
            type: String,
            required: true,
            enum: [...PAYMENT_CURRENCIES],
            default: "BDT",
        },

        gateway: {
            type: String,
            required: true,
            enum: [...PAYMENT_GATEWAYS],
            default: "SSLCOMMERZ",
        },

        status: {
            type: String,
            required: true,
            enum: [...PAYMENT_ATTEMPT_STATUSES],
            default: "PENDING",
        },

        // Gateway internals are never part of a client response.
        gatewaySessionKey: {
            type: String,
            default: null,
            select: false,
        },

        gatewayUrl: {
            type: String,
            default: null,
            trim: true,
            maxlength: 2048,
        },

        expiresAt: {
            type: Date,
            required: true,
        },

        // Server-side validation record. Callback parameters are never
        // stored directly; these values come from the validation API.
        valId: {
            type: String,
            default: null,
            trim: true,
            maxlength: 100,
        },

        gatewayStatus: {
            type: String,
            default: null,
            enum: [...VERIFIED_GATEWAY_STATUSES],
        },

        bankTransactionId: {
            type: String,
            default: null,
            trim: true,
            maxlength: 100,
        },

        verifiedAt: {
            type: Date,
            default: null,
        },

        reconciliationRequired: {
            type: Boolean,
            default: false,
        },

        reconciliationReason: {
            type: String,
            default: null,
            trim: true,
            maxlength: 500,
        },

        // Set only after Task 10D confirms the verified payment atomically.
        paidAt: {
            type: Date,
            default: null,
        },

        failureReason: {
            type: String,
            default: null,
            trim: true,
            maxlength: 500,
        },
    },
    {
        timestamps: true,
        versionKey: false,
        collection: "payments",
    }
);

// A gateway transaction can only ever map to one attempt.
paymentSchema.index({ transactionId: 1 }, { unique: true });

// At most one active attempt per request, enforced by the database even when
// two initiation requests race. Expired attempts are marked EXPIRED first.
paymentSchema.index(
    { requestId: 1 },
    {
        unique: true,
        partialFilterExpression: { status: "PENDING" },
        name: "one_active_payment_attempt_per_request",
    }
);

// At most one gateway-verified attempt per request. A genuinely verified
// transaction is never discarded: a losing concurrent verification is
// flagged for reconciliation instead.
paymentSchema.index(
    { requestId: 1 },
    {
        unique: true,
        partialFilterExpression: { status: "VERIFIED" },
        name: "one_verified_payment_per_request",
    }
);

// Exactly one payment may ever settle one request.
paymentSchema.index(
    { requestId: 1 },
    {
        unique: true,
        partialFilterExpression: { status: "SUCCESS" },
        name: "one_successful_payment_per_request",
    }
);

// Payment history for a request and for a customer.
paymentSchema.index({ requestId: 1, createdAt: -1 });
paymentSchema.index({ customerId: 1, createdAt: -1 });

// Stale pending attempts can be found by expiry.
paymentSchema.index({ expiresAt: 1 });

const PaymentModel: Model<PaymentDocument> =
    (mongoose.models.Payment as Model<PaymentDocument> | undefined) ??
    mongoose.model<PaymentDocument>("Payment", paymentSchema);

export default PaymentModel;
