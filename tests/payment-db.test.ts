import "dotenv/config";

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";

import mongoose, { Types } from "mongoose";

import CollectionRequestModel from "../src/models/collection-request.model.js";
import PaymentModel from "../src/models/payment.model.js";

import AppError from "../src/utils/AppError.js";
import { isDuplicateKeyError } from "../src/utils/mongo-error.js";

import {
    initiatePayment,
    type PaymentSessionCreator,
} from "../src/services/payment.service.js";
import { SslCommerzError } from "../src/services/sslcommerz.service.js";

import type { PaymentDocument } from "../src/types/payment.js";

// Runs against a separate temporary database on the configured MongoDB
// server; the application database is never touched. Opt-in only.
const TEST_DB_NAME = "ecocycle_payment_test";

const MONGODB_URI = process.env.MONGODB_URI;

const shouldRun =
    process.env.RUN_PAYMENT_DB_TESTS === "1" && Boolean(MONGODB_URI);

const VALID_SANDBOX_URL =
    "https://sandbox.sslcommerz.com/gwprocess/v4/payment.php?token=db-test";

const createGateway = (delayMs = 0): PaymentSessionCreator =>
    async (input) => {
        if (delayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, delayMs));
        }

        return {
            gatewayUrl: `${VALID_SANDBOX_URL}&tran=${encodeURIComponent(
                input.transactionId
            )}`,
            sessionKey: `session-${input.transactionId}`,
        };
    };

const failingGateway = (error: Error): PaymentSessionCreator =>
    async () => {
        throw error;
    };

const buildRequestNumber = (): string =>
    `ECO-TEST-${randomBytes(4).toString("hex").toUpperCase()}`;

const buildTransactionId = (): string =>
    `PAY-DB-${randomBytes(5).toString("hex").toUpperCase()}`;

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

const createPendingAttempt = async (input: {
    requestId: Types.ObjectId;
    customerId: Types.ObjectId;
    expiresAt: Date;
    gatewayUrl?: string | null;
}) =>
    PaymentModel.create({
        requestId: input.requestId,
        customerId: input.customerId,
        transactionId: buildTransactionId(),
        amount: 100,
        currency: "BDT",
        gateway: "SSLCOMMERZ",
        status: "PENDING",
        gatewayUrl: input.gatewayUrl ?? null,
        expiresAt: input.expiresAt,
    });

const expectAppError = (statusCode: number) => (error: unknown) => {
    assert.ok(error instanceof AppError, `Expected AppError, got ${error}`);
    assert.equal(error.statusCode, statusCode);
    return true;
};

describe(
    "payment initiation with MongoDB",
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

        it("initiates a payment for an owned awaiting-payment request", async () => {
            const { request, customerId } = await createRequest();

            const result = await initiatePayment(
                customerId.toString(),
                request._id.toString(),
                createGateway()
            );

            assert.equal(result.reused, false);
            assert.equal(result.payment.amount, 100);
            assert.equal(result.payment.currency, "BDT");
            assert.match(result.payment.transactionId, /^PAY-/);
            assert.match(
                result.payment.gatewayUrl,
                /^https:\/\/sandbox\.sslcommerz\.com\//
            );
            assert.ok(
                new Date(result.payment.expiresAt).getTime() > Date.now()
            );

            const stored = await PaymentModel.findById(
                result.payment.paymentId
            ).lean<PaymentDocument>();

            assert.ok(stored);
            assert.equal(stored.status, "PENDING");
            assert.equal(stored.gateway, "SSLCOMMERZ");
            // select:false gateway internals are never exposed by default
            assert.equal("gatewaySessionKey" in stored, false);

            const updatedRequest = await CollectionRequestModel.findById(
                request._id
            ).lean();

            assert.equal(updatedRequest?.status, "AWAITING_PAYMENT");
            assert.equal(updatedRequest?.paymentStatus, "PENDING");
        });

        it("returns 404 for a missing request", async () => {
            await assert.rejects(
                initiatePayment(
                    new Types.ObjectId().toString(),
                    new Types.ObjectId().toString(),
                    createGateway()
                ),
                expectAppError(404)
            );
        });

        it("returns 404 for another customer's request", async () => {
            const { request } = await createRequest();

            await assert.rejects(
                initiatePayment(
                    new Types.ObjectId().toString(),
                    request._id.toString(),
                    createGateway()
                ),
                expectAppError(404)
            );
        });

        it("rejects an invalid request ObjectId", async () => {
            await assert.rejects(
                initiatePayment(
                    new Types.ObjectId().toString(),
                    "not-an-object-id",
                    createGateway()
                ),
                expectAppError(400)
            );
        });

        it("rejects a request that is not awaiting payment", async () => {
            const { request, customerId } = await createRequest({
                status: "SCHEDULED",
            });

            await assert.rejects(
                initiatePayment(
                    customerId.toString(),
                    request._id.toString(),
                    createGateway()
                ),
                expectAppError(409)
            );

            assert.equal(
                await PaymentModel.countDocuments({
                    requestId: request._id,
                }),
                0
            );
        });

        it("rejects a request without a final fee", async () => {
            const { request, customerId } = await createRequest({
                finalFee: null,
            });

            await assert.rejects(
                initiatePayment(
                    customerId.toString(),
                    request._id.toString(),
                    createGateway()
                ),
                expectAppError(409)
            );
        });

        it("rejects a zero-fee request", async () => {
            const { request, customerId } = await createRequest({
                finalFee: 0,
            });

            await assert.rejects(
                initiatePayment(
                    customerId.toString(),
                    request._id.toString(),
                    createGateway()
                ),
                expectAppError(409)
            );
        });

        it("reuses an active pending attempt", async () => {
            const { request, customerId } = await createRequest({
                paymentStatus: "PENDING",
            });

            const existing = await createPendingAttempt({
                requestId: request._id,
                customerId,
                expiresAt: new Date(Date.now() + 60_000),
                gatewayUrl: VALID_SANDBOX_URL,
            });

            const result = await initiatePayment(
                customerId.toString(),
                request._id.toString(),
                createGateway()
            );

            assert.equal(result.reused, true);
            assert.equal(
                result.payment.paymentId,
                existing._id.toString()
            );
            assert.equal(
                await PaymentModel.countDocuments({
                    requestId: request._id,
                }),
                1
            );
        });

        it("expires a stale pending attempt and creates a new one", async () => {
            const { request, customerId } = await createRequest({
                paymentStatus: "PENDING",
            });

            const stale = await createPendingAttempt({
                requestId: request._id,
                customerId,
                expiresAt: new Date(Date.now() - 60_000),
                gatewayUrl: VALID_SANDBOX_URL,
            });

            const result = await initiatePayment(
                customerId.toString(),
                request._id.toString(),
                createGateway()
            );

            assert.equal(result.reused, false);
            assert.notEqual(
                result.payment.paymentId,
                stale._id.toString()
            );

            const refreshed = await PaymentModel.findById(
                stale._id
            ).lean<PaymentDocument>();

            assert.equal(refreshed?.status, "EXPIRED");
            assert.equal(
                await PaymentModel.countDocuments({
                    requestId: request._id,
                    status: "PENDING",
                }),
                1
            );
        });

        it("prevents multiple active attempts under concurrent initiation", async () => {
            const { request, customerId } = await createRequest();

            const results = await Promise.allSettled([
                initiatePayment(
                    customerId.toString(),
                    request._id.toString(),
                    createGateway(25)
                ),
                initiatePayment(
                    customerId.toString(),
                    request._id.toString(),
                    createGateway(25)
                ),
            ]);

            assert.ok(
                results.some((result) => result.status === "fulfilled")
            );

            for (const result of results) {
                if (result.status === "rejected") {
                    assert.ok(
                        result.reason instanceof AppError,
                        `Unexpected rejection: ${String(result.reason)}`
                    );
                }
            }

            assert.equal(
                await PaymentModel.countDocuments({
                    requestId: request._id,
                    status: "PENDING",
                }),
                1
            );

            const updatedRequest = await CollectionRequestModel.findById(
                request._id
            ).lean();

            assert.equal(updatedRequest?.paymentStatus, "PENDING");
        });

        it("cleans up when the gateway rejects the session", async () => {
            const { request, customerId } = await createRequest();

            await assert.rejects(
                initiatePayment(
                    customerId.toString(),
                    request._id.toString(),
                    failingGateway(
                        new SslCommerzError("rejected", "REJECTED")
                    )
                ),
                expectAppError(502)
            );

            const attempts = await PaymentModel.find({
                requestId: request._id,
            }).lean<PaymentDocument[]>();

            assert.equal(attempts.length, 1);
            assert.equal(attempts[0]?.status, "FAILED");
            assert.equal(attempts[0]?.gatewayUrl, null);
            assert.equal(
                await PaymentModel.countDocuments({
                    requestId: request._id,
                    status: "PENDING",
                }),
                0
            );

            const updatedRequest = await CollectionRequestModel.findById(
                request._id
            ).lean();

            assert.equal(updatedRequest?.paymentStatus, "FAILED");
        });

        it("cleans up after a gateway timeout", async () => {
            const { request, customerId } = await createRequest();

            await assert.rejects(
                initiatePayment(
                    customerId.toString(),
                    request._id.toString(),
                    failingGateway(
                        new SslCommerzError("timeout", "TIMEOUT")
                    )
                ),
                expectAppError(504)
            );

            assert.equal(
                await PaymentModel.countDocuments({
                    requestId: request._id,
                    status: "PENDING",
                }),
                0
            );

            const updatedRequest = await CollectionRequestModel.findById(
                request._id
            ).lean();

            assert.equal(updatedRequest?.paymentStatus, "FAILED");
        });

        it("cleans up after an invalid gateway URL", async () => {
            const { request, customerId } = await createRequest();

            await assert.rejects(
                initiatePayment(
                    customerId.toString(),
                    request._id.toString(),
                    failingGateway(
                        new SslCommerzError(
                            "invalid url",
                            "INVALID_GATEWAY_URL"
                        )
                    )
                ),
                expectAppError(502)
            );

            assert.equal(
                await PaymentModel.countDocuments({
                    requestId: request._id,
                    status: "PENDING",
                }),
                0
            );
        });

        it("does not reset the request when a verified payment exists", async () => {
            const { request, customerId } = await createRequest();

            const gatewayThatVerifiesThenFails: PaymentSessionCreator =
                async (input) => {
                    // Simulate a callback verifying the attempt while the
                    // gateway call is still in flight, then a failure.
                    await PaymentModel.findOneAndUpdate(
                        {
                            _id: new Types.ObjectId(input.paymentId),
                            status: "PENDING",
                        },
                        {
                            $set: {
                                status: "VERIFIED",
                                valId: "VAL-IN-FLIGHT",
                                gatewayStatus: "VALID",
                                verifiedAt: new Date(),
                            },
                        }
                    );

                    throw new SslCommerzError("rejected", "REJECTED");
                };

            await assert.rejects(
                initiatePayment(
                    customerId.toString(),
                    request._id.toString(),
                    gatewayThatVerifiesThenFails
                ),
                (error: unknown) =>
                    error instanceof AppError && error.statusCode === 502
            );

            const updatedRequest = await CollectionRequestModel.findById(
                request._id
            ).lean();

            assert.equal(updatedRequest?.paymentStatus, "PENDING");

            const payment = await PaymentModel.findOne({
                requestId: request._id,
            }).lean<PaymentDocument>();

            assert.equal(payment?.status, "VERIFIED");
        });

        it("enforces a unique gateway transaction id", async () => {
            const first = await createRequest();
            const second = await createRequest();

            const transactionId = buildTransactionId();

            await PaymentModel.create({
                requestId: first.request._id,
                customerId: first.customerId,
                transactionId,
                amount: 100,
                currency: "BDT",
                gateway: "SSLCOMMERZ",
                status: "FAILED",
                expiresAt: new Date(),
            });

            await assert.rejects(
                PaymentModel.create({
                    requestId: second.request._id,
                    customerId: second.customerId,
                    transactionId,
                    amount: 100,
                    currency: "BDT",
                    gateway: "SSLCOMMERZ",
                    status: "FAILED",
                    expiresAt: new Date(),
                }),
                (error: unknown) => isDuplicateKeyError(error)
            );
        });
    }
);
