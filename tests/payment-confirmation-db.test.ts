import "dotenv/config";

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";

import mongoose, { Types } from "mongoose";

import CollectionRequestModel from "../src/models/collection-request.model.js";
import NotificationModel from "../src/models/notification.model.js";
import OperatorUserModel from "../src/models/operator-user.model.js";
import PaymentModel from "../src/models/payment.model.js";

import AppError from "../src/utils/AppError.js";
import { isDuplicateKeyError } from "../src/utils/mongo-error.js";

import {
    buildNotificationDedupeKey,
    createNotifications,
} from "../src/services/notification.service.js";

import {
    confirmVerifiedPayment,
    type PaymentNotificationCreator,
    type PaymentTransactionRunner,
} from "../src/services/payment-confirmation.service.js";

import {
    processFailCallback,
    verifyAndConfirmPayment,
    type TransactionValidator,
} from "../src/services/payment-callback.service.js";

import type { SslCommerzValidationResult } from "../src/services/sslcommerz.service.js";

import type { CollectionRequest } from "../src/types/collection-request.js";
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
    `PAY-CONFIRM-${randomBytes(5).toString("hex").toUpperCase()}`;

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
        paymentStatus: "PENDING",
        ...overrides,
    });

    return { request, customerId };
};

const createPayment = async (input: {
    requestId: Types.ObjectId;
    customerId: Types.ObjectId;
    status?: PaymentAttemptStatus;
    amount?: number;
    valId?: string | null;
    verifiedAt?: Date | null;
    gatewayStatus?: "VALID" | "VALIDATED" | null;
}) =>
    PaymentModel.create({
        requestId: input.requestId,
        customerId: input.customerId,
        transactionId: buildTransactionId(),
        amount: input.amount ?? 100,
        currency: "BDT",
        gateway: "SSLCOMMERZ",
        status: input.status ?? "VERIFIED",
        expiresAt: new Date(Date.now() + 60_000),
        valId: input.valId === undefined ? "VAL-CONFIRM-1" : input.valId,
        verifiedAt:
            input.verifiedAt === undefined
                ? new Date()
                : input.verifiedAt,
        gatewayStatus:
            input.gatewayStatus === undefined
                ? "VALID"
                : input.gatewayStatus,
    });

const createAdminUsers = async (count: number) => {
    const admins = await Promise.all(
        Array.from({ length: count }, (_, index) =>
            OperatorUserModel.create({
                name: `Test Admin ${index + 1}`,
                email: `admin-${randomBytes(4).toString(
                    "hex"
                )}@example.com`,
                role: "admin",
                isActive: true,
            })
        )
    );

    return admins.map((admin) => admin._id);
};

const validatorFor =
    (payment: PaymentDocument): TransactionValidator =>
    async (valId) => ({
        status: "VALID",
        valId,
        transactionId: payment.transactionId,
        amount: payment.amount,
        currency: payment.currency,
        bankTransactionId: "BANK-CONFIRM-1",
        storeId: "eco_test_store",
    });

const expectAppError = (statusCode: number) => (error: unknown) => {
    assert.ok(error instanceof AppError, `Expected AppError, got ${error}`);
    assert.equal(error.statusCode, statusCode);
    return true;
};

describe(
    "payment confirmation with MongoDB",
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
                NotificationModel.deleteMany({}),
                OperatorUserModel.deleteMany({}),
            ]);
        });

        it("confirms a verified payment and updates the request atomically", async () => {
            const adminIds = await createAdminUsers(2);

            const { request, customerId } = await createRequest();

            const payment = await createPayment({
                requestId: request._id,
                customerId,
                status: "VERIFIED",
            });

            const result = await confirmVerifiedPayment(
                payment._id.toString()
            );

            assert.equal(result.outcome, "confirmed");
            assert.equal(result.requestId, request._id.toString());

            const storedPayment = await PaymentModel.findById(
                payment._id
            ).lean<PaymentDocument>();

            assert.ok(storedPayment);
            assert.equal(storedPayment.status, "SUCCESS");
            assert.ok(storedPayment.paidAt instanceof Date);

            const storedRequest = await CollectionRequestModel.findById(
                request._id
            ).lean<CollectionRequest>();

            assert.ok(storedRequest);
            assert.equal(storedRequest.status, "PAID");
            assert.equal(storedRequest.paymentStatus, "PAID");
            assert.notEqual(storedRequest.status, "COMPLETED");

            const paidEntries = storedRequest.timeline.filter(
                (entry) => entry.status === "PAID"
            );

            assert.equal(paidEntries.length, 1);
            assert.equal(paidEntries[0]?.actorRole, "system");
            assert.equal(
                paidEntries[0]?.createdAt.getTime(),
                storedPayment.paidAt?.getTime()
            );

            const notifications = await NotificationModel.find({
                requestId: request._id,
                type: "PAYMENT_SUCCESS",
            }).lean();

            assert.equal(notifications.length, 3);

            assert.ok(
                notifications.some((notification) =>
                    notification.userId.equals(customerId)
                )
            );

            for (const adminId of adminIds) {
                assert.ok(
                    notifications.some((notification) =>
                        notification.userId.equals(adminId)
                    )
                );
            }
        });

        it("keeps dashboard revenue attribution compatible", async () => {
            const { request, customerId } = await createRequest();

            const payment = await createPayment({
                requestId: request._id,
                customerId,
                status: "VERIFIED",
            });

            await confirmVerifiedPayment(payment._id.toString());

            // Mirrors the Admin monthly revenue pipeline: PAID payment status
            // plus the last PAID timeline timestamp.
            const [revenue] = await CollectionRequestModel.aggregate<{
                total: number;
                paymentDate: Date;
            }>([
                {
                    $match: {
                        _id: request._id,
                        paymentStatus: "PAID",
                    },
                },
                {
                    $addFields: {
                        paymentDate: {
                            $arrayElemAt: [
                                {
                                    $map: {
                                        input: {
                                            $filter: {
                                                input: {
                                                    $ifNull: [
                                                        "$timeline",
                                                        [],
                                                    ],
                                                },
                                                as: "entry",
                                                cond: {
                                                    $eq: [
                                                        "$$entry.status",
                                                        "PAID",
                                                    ],
                                                },
                                            },
                                        },
                                        as: "entry",
                                        in: "$$entry.createdAt",
                                    },
                                },
                                -1,
                            ],
                        },
                    },
                },
                {
                    $group: {
                        _id: null,
                        total: {
                            $sum: {
                                $ifNull: ["$finalFee", "$estimatedFee"],
                            },
                        },
                        paymentDate: { $first: "$paymentDate" },
                    },
                },
            ]);

            assert.equal(revenue?.total, 100);
            assert.ok(revenue?.paymentDate instanceof Date);
        });

        it("rejects an unverified payment", async () => {
            const { request, customerId } = await createRequest();

            const payment = await createPayment({
                requestId: request._id,
                customerId,
                status: "PENDING",
            });

            await assert.rejects(
                confirmVerifiedPayment(payment._id.toString()),
                expectAppError(409)
            );

            const storedRequest = await CollectionRequestModel.findById(
                request._id
            ).lean<CollectionRequest>();

            assert.equal(storedRequest?.status, "AWAITING_PAYMENT");
            assert.equal(storedRequest?.paymentStatus, "PENDING");
        });

        it("fails closed when a real transaction is unavailable", async () => {
            const { request, customerId } = await createRequest();

            const payment = await createPayment({
                requestId: request._id,
                customerId,
                status: "VERIFIED",
            });

            // Simulates the standalone-MongoDB fallback, where
            // runInTransaction invokes the work with a null session.
            const withoutTransaction: PaymentTransactionRunner =
                async (work) => work(null);

            await assert.rejects(
                confirmVerifiedPayment(
                    payment._id.toString(),
                    createNotifications,
                    withoutTransaction
                ),
                expectAppError(503)
            );

            const storedPayment = await PaymentModel.findById(
                payment._id
            ).lean<PaymentDocument>();

            assert.equal(storedPayment?.status, "VERIFIED");
            assert.equal(storedPayment?.paidAt, null);

            const storedRequest = await CollectionRequestModel.findById(
                request._id
            ).lean<CollectionRequest>();

            assert.equal(storedRequest?.status, "AWAITING_PAYMENT");
            assert.equal(storedRequest?.paymentStatus, "PENDING");
            assert.equal(
                storedRequest?.timeline.some(
                    (entry) => entry.status === "PAID"
                ),
                false
            );

            assert.equal(
                await NotificationModel.countDocuments({
                    requestId: request._id,
                }),
                0
            );

            // Nothing was corrupted: the same payment settles normally once
            // a real transaction is available.
            const confirmed = await confirmVerifiedPayment(
                payment._id.toString()
            );

            assert.equal(confirmed.outcome, "confirmed");
        });

        it("rejects an amount mismatch and flags reconciliation", async () => {
            const { request, customerId } = await createRequest();

            const payment = await createPayment({
                requestId: request._id,
                customerId,
                status: "VERIFIED",
                amount: 90,
            });

            await assert.rejects(
                confirmVerifiedPayment(payment._id.toString()),
                expectAppError(409)
            );

            const storedPayment = await PaymentModel.findById(
                payment._id
            ).lean<PaymentDocument>();

            assert.equal(storedPayment?.status, "VERIFIED");
            assert.equal(storedPayment?.reconciliationRequired, true);

            const storedRequest = await CollectionRequestModel.findById(
                request._id
            ).lean<CollectionRequest>();

            assert.equal(storedRequest?.status, "AWAITING_PAYMENT");
        });

        it("rejects a currency mismatch", async () => {
            const { request, customerId } = await createRequest();

            const paymentId = new Types.ObjectId();

            await PaymentModel.collection.insertOne({
                _id: paymentId,
                requestId: request._id,
                customerId,
                transactionId: buildTransactionId(),
                amount: 100,
                currency: "USD",
                gateway: "SSLCOMMERZ",
                status: "VERIFIED",
                gatewaySessionKey: null,
                gatewayUrl:
                    "https://sandbox.sslcommerz.com/gwprocess/v4/payment.php",
                expiresAt: new Date(Date.now() + 60_000),
                valId: "VAL-USD-1",
                gatewayStatus: "VALID",
                bankTransactionId: "BANK-USD-1",
                verifiedAt: new Date(),
                reconciliationRequired: false,
                reconciliationReason: null,
                paidAt: null,
                failureReason: null,
                createdAt: new Date(),
                updatedAt: new Date(),
            });

            await assert.rejects(
                confirmVerifiedPayment(paymentId.toString()),
                expectAppError(409)
            );

            const storedPayment = await PaymentModel.findById(
                paymentId
            ).lean<PaymentDocument>();

            assert.equal(storedPayment?.reconciliationRequired, true);
        });

        it("rejects a payment/request ownership mismatch", async () => {
            const { request } = await createRequest();

            const payment = await createPayment({
                requestId: request._id,
                customerId: new Types.ObjectId(),
                status: "VERIFIED",
            });

            await assert.rejects(
                confirmVerifiedPayment(payment._id.toString()),
                expectAppError(409)
            );

            const storedPayment = await PaymentModel.findById(
                payment._id
            ).lean<PaymentDocument>();

            assert.equal(storedPayment?.status, "VERIFIED");
            assert.equal(storedPayment?.reconciliationRequired, true);
        });

        it("is idempotent on repeated confirmation", async () => {
            await createAdminUsers(1);

            const { request, customerId } = await createRequest();

            const payment = await createPayment({
                requestId: request._id,
                customerId,
                status: "VERIFIED",
            });

            const first = await confirmVerifiedPayment(
                payment._id.toString()
            );
            const second = await confirmVerifiedPayment(
                payment._id.toString()
            );

            assert.equal(first.outcome, "confirmed");
            assert.equal(second.outcome, "already-confirmed");

            const storedPayment = await PaymentModel.findById(
                payment._id
            ).lean<PaymentDocument>();

            assert.equal(storedPayment?.status, "SUCCESS");
            assert.equal(
                await NotificationModel.countDocuments({
                    requestId: request._id,
                    type: "PAYMENT_SUCCESS",
                }),
                2
            );
        });

        it("handles concurrent confirmation attempts", async () => {
            await createAdminUsers(1);

            const { request, customerId } = await createRequest();

            const payment = await createPayment({
                requestId: request._id,
                customerId,
                status: "VERIFIED",
            });

            const results = await Promise.all([
                confirmVerifiedPayment(payment._id.toString()),
                confirmVerifiedPayment(payment._id.toString()),
            ]);

            assert.deepEqual(
                results.map((result) => result.outcome).sort(),
                ["already-confirmed", "confirmed"]
            );

            assert.equal(
                await PaymentModel.countDocuments({
                    requestId: request._id,
                    status: "SUCCESS",
                }),
                1
            );

            const storedRequest = await CollectionRequestModel.findById(
                request._id
            ).lean<CollectionRequest>();

            assert.equal(storedRequest?.paymentStatus, "PAID");

            assert.equal(
                await NotificationModel.countDocuments({
                    requestId: request._id,
                    type: "PAYMENT_SUCCESS",
                }),
                2
            );
        });

        it("deduplicates payment notifications", async () => {
            const { request, customerId } = await createRequest();

            const payment = await createPayment({
                requestId: request._id,
                customerId,
                status: "VERIFIED",
            });

            await confirmVerifiedPayment(payment._id.toString());

            const beforeCount = await NotificationModel.countDocuments({
                requestId: request._id,
            });

            await createNotifications([
                {
                    userId: customerId,
                    recipientRole: "customer",
                    type: "PAYMENT_SUCCESS",
                    title: "Retried delivery",
                    message: "This should not create a second row.",
                    requestId: request._id,
                    requestNumber: request.requestNumber,
                    dedupeKey: buildNotificationDedupeKey(
                        request._id,
                        "PAYMENT_SUCCESS",
                        customerId,
                        payment.verifiedAt as Date
                    ),
                },
            ]);

            assert.equal(
                await NotificationModel.countDocuments({
                    requestId: request._id,
                }),
                beforeCount
            );
        });

        it("rolls back when notification insertion fails", async () => {
            const { request, customerId } = await createRequest();

            const payment = await createPayment({
                requestId: request._id,
                customerId,
                status: "VERIFIED",
            });

            const failingNotify: PaymentNotificationCreator =
                async () => {
                    throw new Error("notification failure");
                };

            await assert.rejects(
                confirmVerifiedPayment(
                    payment._id.toString(),
                    failingNotify
                ),
                /notification failure/
            );

            const storedPayment = await PaymentModel.findById(
                payment._id
            ).lean<PaymentDocument>();

            assert.equal(storedPayment?.status, "VERIFIED");
            assert.equal(storedPayment?.paidAt, null);

            const storedRequest = await CollectionRequestModel.findById(
                request._id
            ).lean<CollectionRequest>();

            assert.equal(storedRequest?.status, "AWAITING_PAYMENT");
            assert.equal(storedRequest?.paymentStatus, "PENDING");
            assert.equal(
                storedRequest?.timeline.some(
                    (entry) => entry.status === "PAID"
                ),
                false
            );
            assert.equal(
                await NotificationModel.countDocuments({
                    requestId: request._id,
                }),
                0
            );
        });

        it("flags a verified payment when the request is already paid", async () => {
            const { request, customerId } = await createRequest({
                status: "PAID",
                paymentStatus: "PAID",
            });

            await createPayment({
                requestId: request._id,
                customerId,
                status: "SUCCESS",
            });

            const secondPayment = await createPayment({
                requestId: request._id,
                customerId,
                status: "VERIFIED",
            });

            const result = await confirmVerifiedPayment(
                secondPayment._id.toString()
            );

            assert.equal(result.outcome, "duplicate");

            const stored = await PaymentModel.findById(
                secondPayment._id
            ).lean<PaymentDocument>();

            assert.equal(stored?.status, "SUPERSEDED");
            assert.equal(stored?.reconciliationRequired, true);

            assert.equal(
                await PaymentModel.countDocuments({
                    requestId: request._id,
                    status: "SUCCESS",
                }),
                1
            );
        });

        it("runs verification and confirmation through the production path", async () => {
            await createAdminUsers(1);

            const { request, customerId } = await createRequest();

            const payment = await createPayment({
                requestId: request._id,
                customerId,
                status: "PENDING",
                valId: null,
                verifiedAt: null,
                gatewayStatus: null,
            });

            const result = await verifyAndConfirmPayment(
                {
                    valId: "VAL-PRODUCTION-1",
                    transactionId: payment.transactionId,
                },
                validatorFor(payment)
            );

            assert.equal(result.outcome, "confirmed");

            const storedRequest = await CollectionRequestModel.findById(
                request._id
            ).lean<CollectionRequest>();

            assert.equal(storedRequest?.status, "PAID");
            assert.equal(storedRequest?.paymentStatus, "PAID");

            const replay = await verifyAndConfirmPayment(
                {
                    valId: "VAL-PRODUCTION-1",
                    transactionId: payment.transactionId,
                },
                validatorFor(payment)
            );

            assert.equal(replay.outcome, "already-confirmed");
        });

        it("cannot be downgraded by a later fail callback", async () => {
            const { request, customerId } = await createRequest();

            const payment = await createPayment({
                requestId: request._id,
                customerId,
                status: "VERIFIED",
            });

            await confirmVerifiedPayment(payment._id.toString());

            const result = await processFailCallback(
                payment.transactionId
            );

            assert.equal(result.outcome, "ignored");

            const storedPayment = await PaymentModel.findById(
                payment._id
            ).lean<PaymentDocument>();

            assert.equal(storedPayment?.status, "SUCCESS");

            const storedRequest = await CollectionRequestModel.findById(
                request._id
            ).lean<CollectionRequest>();

            assert.equal(storedRequest?.status, "PAID");
            assert.equal(storedRequest?.paymentStatus, "PAID");
        });

        it("enforces one successful payment per request", async () => {
            const { request, customerId } = await createRequest();

            await createPayment({
                requestId: request._id,
                customerId,
                status: "SUCCESS",
            });

            await assert.rejects(
                PaymentModel.create({
                    requestId: request._id,
                    customerId,
                    transactionId: buildTransactionId(),
                    amount: 100,
                    currency: "BDT",
                    gateway: "SSLCOMMERZ",
                    status: "SUCCESS",
                    expiresAt: new Date(Date.now() + 60_000),
                }),
                (error: unknown) => isDuplicateKeyError(error)
            );
        });
    }
);
