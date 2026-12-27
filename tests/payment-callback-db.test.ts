import "dotenv/config";

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";

import mongoose, { Types } from "mongoose";

import CollectionRequestModel from "../src/models/collection-request.model.js";
import PaymentModel from "../src/models/payment.model.js";

import AppError from "../src/utils/AppError.js";

import {
    processCancelCallback,
    processFailCallback,
    processIpnCallback,
    processSuccessCallback,
    type TransactionValidator,
} from "../src/services/payment-callback.service.js";

import {
    SslCommerzError,
    type SslCommerzValidationResult,
} from "../src/services/sslcommerz.service.js";

import { verifiedPaymentCallbackSchema } from "../src/validators/payment.validator.js";

import type {
    PaymentAttemptStatus,
    PaymentDocument,
} from "../src/types/payment.js";

// Runs against a separate temporary database on the configured MongoDB
// server; the application database is never touched. Opt-in only.
const TEST_DB_NAME = "ecocycle_payment_test";

const MONGODB_URI = process.env.MONGODB_URI;

const shouldRun =
    process.env.RUN_PAYMENT_DB_TESTS === "1" && Boolean(MONGODB_URI);

const buildRequestNumber = (): string =>
    `ECO-TEST-${randomBytes(4).toString("hex").toUpperCase()}`;

const buildTransactionId = (): string =>
    `PAY-CB-${randomBytes(5).toString("hex").toUpperCase()}`;

const createRequest = async (overrides: Record<string, unknown> = {}) => {
    const customerId = new Types.ObjectId();

    const request = await CollectionRequestModel.create({
        requestNumber: buildRequestNumber(),
        customerId,
        customerSnapshot: {
            name: "Test Customer",
            email: "customer@example.com",
            phoneNumber: "01700000000",
        },
        items: [
            {
                categoryId: new Types.ObjectId(),
                name: "Plastic",
                image: "https://example.com/plastic.jpg",
                pricePerKg: 10,
                acceptedWaste: ["Bottle"],
                estimatedWeight: 5,
                estimatedFee: 50,
                actualWeight: 10,
            },
        ],
        pickupAddress: "12 Test Road, Dhaka",
        serviceAreaSnapshot: {
            areaId: new Types.ObjectId(),
            name: "Test Area",
            city: "Dhaka",
        },
        preferredPickupDate: new Date(),
        preferredPickupTime: "08:00 AM - 10:00 AM",
        description: null,
        wasteImages: [],
        pickupInstructions: null,
        estimatedFee: 50,
        finalFee: 100,
        status: "AWAITING_PAYMENT",
        paymentStatus: "UNPAID",
        ...overrides,
    });

    return { request, customerId };
};

const createPayment = async (input: {
    requestId: Types.ObjectId;
    customerId: Types.ObjectId;
    status?: PaymentAttemptStatus;
    amount?: number;
    expiresAt?: Date;
    valId?: string | null;
    transactionId?: string;
}) =>
    PaymentModel.create({
        requestId: input.requestId,
        customerId: input.customerId,
        transactionId: input.transactionId ?? buildTransactionId(),
        amount: input.amount ?? 100,
        currency: "BDT",
        gateway: "SSLCOMMERZ",
        status: input.status ?? "PENDING",
        expiresAt: input.expiresAt ?? new Date(Date.now() + 60_000),
        ...(input.valId ? { valId: input.valId } : {}),
    });

const buildValidation = (
    payment: PaymentDocument,
    overrides: Partial<SslCommerzValidationResult> = {}
): SslCommerzValidationResult => ({
    status: "VALID",
    valId: "VAL-TEST-1",
    transactionId: payment.transactionId,
    amount: payment.amount,
    currency: payment.currency,
    bankTransactionId: "BANK-TEST-1",
    storeId: "eco_test_store",
    ...overrides,
});

const validatorFor =
    (
        payment: PaymentDocument,
        overrides: Partial<SslCommerzValidationResult> = {}
    ): TransactionValidator =>
    async (valId) => ({
        ...buildValidation(payment, overrides),
        valId: overrides.valId ?? valId,
    });

const failingValidator =
    (error: Error): TransactionValidator =>
    async () => {
        throw error;
    };

const expectAppError = (statusCode: number) => (error: unknown) => {
    assert.ok(error instanceof AppError, `Expected AppError, got ${error}`);
    assert.equal(error.statusCode, statusCode);
    return true;
};

describe(
    "payment callback verification with MongoDB",
    {
        skip: shouldRun
            ? false
            : "Set RUN_PAYMENT_DB_TESTS=1 with MONGODB_URI to run.",
    },
    () => {
        before(async () => {
            await mongoose.connect(MONGODB_URI as string, {
                dbName: TEST_DB_NAME,
            });

            await mongoose.connection.dropDatabase();
            await PaymentModel.init();
        });

        after(async () => {
            if (mongoose.connection.readyState === 1) {
                await mongoose.connection.dropDatabase();
            }

            await mongoose.disconnect();
        });

        beforeEach(async () => {
            await Promise.all([
                PaymentModel.deleteMany({}),
                CollectionRequestModel.deleteMany({}),
            ]);
        });

        it("verifies a valid success callback", async () => {
            const { request, customerId } = await createRequest({
                paymentStatus: "PENDING",
            });

            const payment = await createPayment({
                requestId: request._id,
                customerId,
            });

            const result = await processSuccessCallback(
                {
                    valId: "VAL-SUCCESS-1",
                    transactionId: payment.transactionId,
                },
                validatorFor(payment)
            );

            assert.equal(result.outcome, "verified");
            assert.equal(result.requestId, request._id.toString());

            const stored = await PaymentModel.findById(
                payment._id
            ).lean<PaymentDocument>();

            assert.ok(stored);
            assert.equal(stored.status, "VERIFIED");
            assert.equal(stored.valId, "VAL-SUCCESS-1");
            assert.equal(stored.gatewayStatus, "VALID");
            assert.equal(stored.bankTransactionId, "BANK-TEST-1");
            assert.ok(stored.verifiedAt instanceof Date);
            assert.equal(stored.reconciliationRequired, false);
            assert.equal(stored.paidAt, null);

            // Task 10C never changes the request itself.
            const requestAfter = await CollectionRequestModel.findById(
                request._id
            ).lean();

            assert.equal(requestAfter?.status, "AWAITING_PAYMENT");
            assert.equal(requestAfter?.paymentStatus, "PENDING");
        });

        it("verifies a valid IPN callback", async () => {
            const { request, customerId } = await createRequest();

            const payment = await createPayment({
                requestId: request._id,
                customerId,
            });

            const result = await processIpnCallback(
                {
                    valId: "VAL-IPN-1",
                    transactionId: payment.transactionId,
                },
                validatorFor(payment)
            );

            assert.equal(result.outcome, "verified");

            const stored = await PaymentModel.findById(
                payment._id
            ).lean<PaymentDocument>();

            assert.equal(stored?.status, "VERIFIED");
        });

        it("rejects an invalid val_id without changing the attempt", async () => {
            const { request, customerId } = await createRequest();

            const payment = await createPayment({
                requestId: request._id,
                customerId,
            });

            await assert.rejects(
                processSuccessCallback(
                    { valId: "VAL-INVALID", transactionId: payment.transactionId },
                    failingValidator(
                        new SslCommerzError(
                            "invalid",
                            "VALIDATION_REJECTED"
                        )
                    )
                ),
                (error: unknown) =>
                    error instanceof SslCommerzError &&
                    error.code === "VALIDATION_REJECTED"
            );

            const stored = await PaymentModel.findById(
                payment._id
            ).lean<PaymentDocument>();

            assert.equal(stored?.status, "PENDING");
            assert.equal(stored?.valId, null);
        });

        it("rejects an unknown transaction id", async () => {
            await assert.rejects(
                processSuccessCallback(
                    {
                        valId: "VAL-1",
                        transactionId: buildTransactionId(),
                    },
                    async () => {
                        throw new Error("must not be called");
                    }
                ),
                expectAppError(404)
            );
        });

        it("rejects a mismatched verified transaction id", async () => {
            const { request, customerId } = await createRequest();

            const payment = await createPayment({
                requestId: request._id,
                customerId,
            });

            await assert.rejects(
                processSuccessCallback(
                    { valId: "VAL-1", transactionId: payment.transactionId },
                    validatorFor(payment, {
                        transactionId: buildTransactionId(),
                    })
                ),
                expectAppError(400)
            );

            const stored = await PaymentModel.findById(
                payment._id
            ).lean<PaymentDocument>();

            assert.equal(stored?.status, "PENDING");
        });

        it("rejects an amount mismatch", async () => {
            const { request, customerId } = await createRequest();

            const payment = await createPayment({
                requestId: request._id,
                customerId,
            });

            await assert.rejects(
                processSuccessCallback(
                    { valId: "VAL-1", transactionId: payment.transactionId },
                    validatorFor(payment, { amount: 99.99 })
                ),
                expectAppError(400)
            );
        });

        it("rejects a currency mismatch", async () => {
            const { request, customerId } = await createRequest();

            const payment = await createPayment({
                requestId: request._id,
                customerId,
            });

            await assert.rejects(
                processSuccessCallback(
                    { valId: "VAL-1", transactionId: payment.transactionId },
                    validatorFor(payment, { currency: "USD" })
                ),
                expectAppError(400)
            );
        });

        it("ignores a forged posted status", async () => {
            const { request, customerId } = await createRequest();

            const payment = await createPayment({
                requestId: request._id,
                customerId,
            });

            // The gateway callback claims success, but server-side
            // validation rejects it.
            const parsed = verifiedPaymentCallbackSchema.parse({
                val_id: "VAL-FORGED",
                tran_id: payment.transactionId,
                status: "VALID",
            });

            await assert.rejects(
                processSuccessCallback(
                    {
                        valId: parsed.val_id,
                        transactionId: parsed.tran_id,
                    },
                    failingValidator(
                        new SslCommerzError(
                            "not valid",
                            "VALIDATION_REJECTED"
                        )
                    )
                )
            );

            const stored = await PaymentModel.findById(
                payment._id
            ).lean<PaymentDocument>();

            assert.equal(stored?.status, "PENDING");
        });

        it("rejects a malformed validation response", async () => {
            const { request, customerId } = await createRequest();

            const payment = await createPayment({
                requestId: request._id,
                customerId,
            });

            await assert.rejects(
                processSuccessCallback(
                    { valId: "VAL-1", transactionId: payment.transactionId },
                    failingValidator(
                        new SslCommerzError(
                            "malformed",
                            "MALFORMED_RESPONSE"
                        )
                    )
                )
            );
        });

        it("rejects a validation timeout", async () => {
            const { request, customerId } = await createRequest();

            const payment = await createPayment({
                requestId: request._id,
                customerId,
            });

            await assert.rejects(
                processSuccessCallback(
                    { valId: "VAL-1", transactionId: payment.transactionId },
                    failingValidator(
                        new SslCommerzError("timeout", "TIMEOUT")
                    )
                )
            );

            const stored = await PaymentModel.findById(
                payment._id
            ).lean<PaymentDocument>();

            assert.equal(stored?.status, "PENDING");
        });

        it("handles a replayed callback idempotently", async () => {
            const { request, customerId } = await createRequest();

            const payment = await createPayment({
                requestId: request._id,
                customerId,
            });

            const payload = {
                valId: "VAL-REPLAY-1",
                transactionId: payment.transactionId,
            };

            const first = await processSuccessCallback(
                payload,
                validatorFor(payment)
            );
            const second = await processIpnCallback(
                payload,
                validatorFor(payment)
            );

            assert.equal(first.outcome, "verified");
            assert.equal(second.outcome, "already-verified");

            const stored = await PaymentModel.findById(
                payment._id
            ).lean<PaymentDocument>();

            assert.equal(stored?.status, "VERIFIED");
            assert.equal(stored?.valId, "VAL-REPLAY-1");
            assert.equal(
                await PaymentModel.countDocuments({
                    requestId: request._id,
                    status: "VERIFIED",
                }),
                1
            );
        });

        it("handles concurrent callbacks for the same attempt", async () => {
            const { request, customerId } = await createRequest();

            const payment = await createPayment({
                requestId: request._id,
                customerId,
            });

            const validator: TransactionValidator = async (valId) => {
                await new Promise((resolve) => setTimeout(resolve, 20));
                return { ...buildValidation(payment), valId };
            };

            const payload = {
                valId: "VAL-CONCURRENT-1",
                transactionId: payment.transactionId,
            };

            const [first, second] = await Promise.all([
                processSuccessCallback(payload, validator),
                processIpnCallback(payload, validator),
            ]);

            assert.deepEqual(
                [first.outcome, second.outcome].sort(),
                ["already-verified", "verified"]
            );

            assert.equal(
                await PaymentModel.countDocuments({
                    requestId: request._id,
                    status: "VERIFIED",
                }),
                1
            );
        });

        it("reconciles an expired attempt when the gateway confirms payment", async () => {
            const { request, customerId } = await createRequest();

            const payment = await createPayment({
                requestId: request._id,
                customerId,
                status: "EXPIRED",
                expiresAt: new Date(Date.now() - 60_000),
            });

            const result = await processSuccessCallback(
                {
                    valId: "VAL-LATE-1",
                    transactionId: payment.transactionId,
                },
                validatorFor(payment)
            );

            assert.equal(result.outcome, "verified");

            const stored = await PaymentModel.findById(
                payment._id
            ).lean<PaymentDocument>();

            assert.equal(stored?.status, "VERIFIED");
            assert.equal(stored?.valId, "VAL-LATE-1");
        });

        it("flags a duplicate verified payment for an already-paid request", async () => {
            const { request, customerId } = await createRequest({
                status: "PAID",
                paymentStatus: "PAID",
            });

            await createPayment({
                requestId: request._id,
                customerId,
                status: "SUCCESS",
                valId: "VAL-FIRST",
            });

            const secondPayment = await createPayment({
                requestId: request._id,
                customerId,
            });

            const result = await processSuccessCallback(
                {
                    valId: "VAL-SECOND",
                    transactionId: secondPayment.transactionId,
                },
                validatorFor(secondPayment, { valId: "VAL-SECOND" })
            );

            assert.equal(result.outcome, "duplicate");

            const stored = await PaymentModel.findById(
                secondPayment._id
            ).lean<PaymentDocument>();

            assert.equal(stored?.status, "SUPERSEDED");
            assert.equal(stored?.reconciliationRequired, true);
            assert.ok(stored?.reconciliationReason);
            assert.equal(stored?.valId, "VAL-SECOND");
        });

        it("keeps only one verified payment under concurrent verification", async () => {
            const { request, customerId } = await createRequest();

            const firstPayment = await createPayment({
                requestId: request._id,
                customerId,
                status: "PENDING",
            });

            const secondPayment = await createPayment({
                requestId: request._id,
                customerId,
                status: "EXPIRED",
            });

            const delayedValidator =
                (payment: PaymentDocument): TransactionValidator =>
                async (valId) => {
                    await new Promise((resolve) =>
                        setTimeout(resolve, 20)
                    );
                    return { ...buildValidation(payment), valId };
                };

            const results = await Promise.all([
                processSuccessCallback(
                    {
                        valId: "VAL-CONCURRENT-A",
                        transactionId: firstPayment.transactionId,
                    },
                    delayedValidator(firstPayment)
                ),
                processSuccessCallback(
                    {
                        valId: "VAL-CONCURRENT-B",
                        transactionId: secondPayment.transactionId,
                    },
                    delayedValidator(secondPayment)
                ),
            ]);

            assert.deepEqual(
                results.map((result) => result.outcome).sort(),
                ["duplicate", "verified"]
            );

            assert.equal(
                await PaymentModel.countDocuments({
                    requestId: request._id,
                    status: "VERIFIED",
                }),
                1
            );
            assert.equal(
                await PaymentModel.countDocuments({
                    requestId: request._id,
                    status: "SUPERSEDED",
                }),
                1
            );
        });

        it("never downgrades a successful payment on a fail callback", async () => {
            const { request, customerId } = await createRequest();

            const payment = await createPayment({
                requestId: request._id,
                customerId,
                status: "SUCCESS",
                valId: "VAL-SUCCESS",
            });

            const result = await processFailCallback(
                payment.transactionId
            );

            assert.equal(result.outcome, "ignored");

            const stored = await PaymentModel.findById(
                payment._id
            ).lean<PaymentDocument>();

            assert.equal(stored?.status, "SUCCESS");
        });

        it("never downgrades a verified payment on a cancel callback", async () => {
            const { request, customerId } = await createRequest();

            const payment = await createPayment({
                requestId: request._id,
                customerId,
                status: "VERIFIED",
                valId: "VAL-VERIFIED",
            });

            const result = await processCancelCallback(
                payment.transactionId
            );

            assert.equal(result.outcome, "ignored");

            const stored = await PaymentModel.findById(
                payment._id
            ).lean<PaymentDocument>();

            assert.equal(stored?.status, "VERIFIED");
        });

        it("releases the request payment summary on a fail callback", async () => {
            const { request, customerId } = await createRequest({
                paymentStatus: "PENDING",
            });

            const payment = await createPayment({
                requestId: request._id,
                customerId,
            });

            const result = await processFailCallback(
                payment.transactionId
            );

            assert.equal(result.outcome, "failed");

            const stored = await PaymentModel.findById(
                payment._id
            ).lean<PaymentDocument>();

            assert.equal(stored?.status, "FAILED");

            const requestAfter = await CollectionRequestModel.findById(
                request._id
            ).lean();

            assert.equal(requestAfter?.paymentStatus, "FAILED");
            assert.equal(requestAfter?.status, "AWAITING_PAYMENT");
        });

        it("does not release the request when another attempt is pending", async () => {
            const { request, customerId } = await createRequest({
                paymentStatus: "PENDING",
            });

            const failedTarget = await createPayment({
                requestId: request._id,
                customerId,
                status: "EXPIRED",
            });

            await createPayment({
                requestId: request._id,
                customerId,
                status: "PENDING",
            });

            const result = await processFailCallback(
                failedTarget.transactionId
            );

            assert.equal(result.outcome, "failed");

            const requestAfter = await CollectionRequestModel.findById(
                request._id
            ).lean();

            assert.equal(requestAfter?.paymentStatus, "PENDING");
        });

        it("returns 404 for an unknown fail transaction", async () => {
            await assert.rejects(
                processFailCallback(buildTransactionId()),
                expectAppError(404)
            );
        });
    }
);
