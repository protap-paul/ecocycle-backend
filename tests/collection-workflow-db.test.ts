import "dotenv/config";

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";

import mongoose, { Types } from "mongoose";

import CollectionRequestModel from "../src/models/collection-request.model.js";
import NotificationModel from "../src/models/notification.model.js";
import OperatorUserModel from "../src/models/operator-user.model.js";
import PaymentModel from "../src/models/payment.model.js";
import UploadAssetModel from "../src/models/upload-asset.model.js";

import AppError from "../src/utils/AppError.js";

import { recordUploadedAsset } from "../src/services/upload.service.js";

import {
    collectOperatorCollectionRequest,
} from "../src/services/collection-request.service.js";

import {
    initiatePayment,
    type PaymentSessionCreator,
} from "../src/services/payment.service.js";

import { collectCollectionRequestSchema } from "../src/validators/collection-request.validator.js";

import type { CollectionRequest } from "../src/types/collection-request.js";

const TEST_DB_NAME = "ecocycle_payment_test";

const MONGODB_URI = process.env.MONGODB_URI;

const shouldRun =
    process.env.RUN_PAYMENT_DB_TESTS === "1" && Boolean(MONGODB_URI);

const createScheduledRequest = async () => {
    const operatorId = new Types.ObjectId();
    const customerId = new Types.ObjectId();

    const request = await CollectionRequestModel.create({
        requestNumber: `ECO-COL-${randomBytes(4)
            .toString("hex")
            .toUpperCase()}`,
        customerId,
        customerSnapshot: {
            name: "Collection Customer",
            email: "collection@example.com",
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
            },
            {
                categoryId: new Types.ObjectId(),
                name: "Paper",
                image: "https://example.com/paper.jpg",
                pricePerKg: 5,
                acceptedWaste: ["Newspaper"],
                estimatedWeight: 2,
                estimatedFee: 10,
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
        scheduledPickupDate: new Date(),
        scheduledPickupTime: "08:00 AM - 10:00 AM",
        scheduledAt: new Date(),
        description: null,
        wasteImages: [],
        pickupInstructions: null,
        estimatedFee: 60,
        status: "SCHEDULED",
        paymentStatus: "UNPAID",
        operatorId,
        operatorSnapshot: {
            name: "Collection Operator",
            email: "operator@example.com",
            phoneNumber: "01800000000",
        },
    });

    // The proof URL must be a registered upload owned by this Operator.
    await recordUploadedAsset({
        url: "https://example.com/collection-proof.jpg",
        ownerId: operatorId,
        purpose: "COLLECTION_PROOF",
        requestId: request._id,
    });

    return {
        request,
        operatorId,
        customerId,
        scope: { operatorId, requestId: request._id },
    };
};

const buildCollectInput = (
    request: CollectionRequest,
    weights: number[] = [6, 4]
) => ({
    items: request.items.map((item, index) => ({
        categoryId: item.categoryId.toString(),
        actualWeight: weights[index] ?? 0,
    })),
    collectionProofUrl: "https://example.com/collection-proof.jpg",
    collectionNotes: "Collected at the main gate.",
});

const gateway: PaymentSessionCreator = async (input) => ({
    gatewayUrl: `https://sandbox.sslcommerz.com/gwprocess/v4/payment.php?tran=${encodeURIComponent(
        input.transactionId
    )}`,
    sessionKey: `session-${input.transactionId}`,
});

const createAdminUser = async () =>
    OperatorUserModel.create({
        name: "Collection Admin",
        email: `admin-${randomBytes(4).toString("hex")}@example.com`,
        role: "admin",
        isActive: true,
    });

const expectAppError = (statusCode: number) => (error: unknown) => {
    assert.ok(error instanceof AppError, `Expected AppError, got ${error}`);
    assert.equal(error.statusCode, statusCode);
    return true;
};

describe(
    "collection workflow with MongoDB",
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
        });

        after(async () => {
            if (mongoose.connection.readyState === 1) {
                await mongoose.connection.dropDatabase();
            }

            await mongoose.disconnect();
        });

        beforeEach(async () => {
            await Promise.all([
                CollectionRequestModel.deleteMany({}),
                NotificationModel.deleteMany({}),
                OperatorUserModel.deleteMany({}),
                PaymentModel.deleteMany({}),
                UploadAssetModel.deleteMany({}),
            ]);
        });

        it("rejects a non-assigned Operator", async () => {
            const { request } = await createScheduledRequest();

            await assert.rejects(
                collectOperatorCollectionRequest(
                    {
                        operatorId: new Types.ObjectId(),
                        requestId: request._id,
                    },
                    buildCollectInput(request)
                ),
                expectAppError(404)
            );
        });

        it("rejects invalid actual-weight input in the validator", () => {
            const categoryId = new Types.ObjectId().toString();

            assert.equal(
                collectCollectionRequestSchema.safeParse({
                    items: [{ categoryId, actualWeight: 5 }],
                }).success,
                true
            );

            assert.equal(
                collectCollectionRequestSchema.safeParse({
                    items: [{ categoryId, actualWeight: -1 }],
                }).success,
                false
            );

            assert.equal(
                collectCollectionRequestSchema.safeParse({
                    items: [
                        { categoryId, actualWeight: 5, pricePerKg: 1 },
                    ],
                }).success,
                false
            );

            assert.equal(
                collectCollectionRequestSchema.safeParse({
                    items: [{ categoryId, actualWeight: 5 }],
                    finalFee: 100,
                }).success,
                false
            );

            assert.equal(
                collectCollectionRequestSchema.safeParse({
                    items: [
                        { categoryId, actualWeight: 5 },
                        { categoryId, actualWeight: 5 },
                    ],
                }).success,
                false
            );
        });

        it("requires a weight for every saved category", async () => {
            const { request, scope } = await createScheduledRequest();

            await assert.rejects(
                collectOperatorCollectionRequest(scope, {
                    items: [
                        {
                            categoryId:
                                request.items[0]!.categoryId.toString(),
                            actualWeight: 5,
                        },
                    ],
                }),
                expectAppError(400)
            );
        });

        it("rejects an unknown category and a zero total", async () => {
            const { request, scope } = await createScheduledRequest();

            await assert.rejects(
                collectOperatorCollectionRequest(scope, {
                    items: [
                        {
                            categoryId: new Types.ObjectId().toString(),
                            actualWeight: 5,
                        },
                        {
                            categoryId:
                                request.items[1]!.categoryId.toString(),
                            actualWeight: 5,
                        },
                    ],
                }),
                expectAppError(400)
            );

            await assert.rejects(
                collectOperatorCollectionRequest(scope, {
                    items: request.items.map((item) => ({
                        categoryId: item.categoryId.toString(),
                        actualWeight: 0,
                    })),
                }),
                expectAppError(400)
            );
        });

        it("records collection details, timeline and backend final fee", async () => {
            const admin = await createAdminUser();
            const { request, scope, customerId } =
                await createScheduledRequest();

            const details = await collectOperatorCollectionRequest(
                scope,
                buildCollectInput(request, [6, 4])
            );

            // 6 kg x 10 + 4 kg x 5 = 80; the client never supplies the fee.
            assert.equal(details.finalFee, 80);
            assert.equal(details.status, "AWAITING_PAYMENT");
            assert.equal(details.paymentStatus, "UNPAID");
            assert.equal(
                details.collectionProofUrl,
                "https://example.com/collection-proof.jpg"
            );
            assert.equal(
                details.collectionNotes,
                "Collected at the main gate."
            );
            assert.ok(details.collectedAt);

            assert.deepEqual(
                details.wasteCategories.map((item) => item.actualWeight),
                [6, 4]
            );

            const stored = await CollectionRequestModel.findById(
                request._id
            ).lean<CollectionRequest>();

            assert.ok(stored);
            assert.equal(stored.status, "AWAITING_PAYMENT");
            assert.notEqual(stored.status, "COLLECTED");
            assert.equal(stored.finalFee, 80);

            const collectedEntries = stored.timeline.filter(
                (entry) => entry.status === "COLLECTED"
            );
            const awaitingEntries = stored.timeline.filter(
                (entry) => entry.status === "AWAITING_PAYMENT"
            );

            assert.equal(collectedEntries.length, 1);
            assert.equal(awaitingEntries.length, 1);
            assert.equal(
                collectedEntries[0]?.createdAt.getTime(),
                awaitingEntries[0]?.createdAt.getTime()
            );

            const notifications = await NotificationModel.find({
                requestId: request._id,
                type: "REQUEST_COLLECTED",
            }).lean();

            assert.equal(notifications.length, 2);
            assert.ok(
                notifications.some((notification) =>
                    notification.userId.equals(customerId)
                )
            );
            assert.ok(
                notifications.some((notification) =>
                    notification.userId.equals(admin._id)
                )
            );
        });

        it("blocks payment before collection and allows it afterwards", async () => {
            const { request, scope, customerId } =
                await createScheduledRequest();

            await assert.rejects(
                initiatePayment(
                    customerId.toString(),
                    request._id.toString(),
                    async () => {
                        throw new Error("gateway must not be called");
                    }
                ),
                expectAppError(409)
            );

            await collectOperatorCollectionRequest(
                scope,
                buildCollectInput(request, [6, 4])
            );

            const initiated = await initiatePayment(
                customerId.toString(),
                request._id.toString(),
                gateway
            );

            assert.equal(initiated.reused, false);
            assert.equal(initiated.payment.amount, 80);
            assert.equal(initiated.payment.currency, "BDT");
        });

        it("cannot collect twice or corrupt the final fee", async () => {
            const { request, scope } = await createScheduledRequest();

            await collectOperatorCollectionRequest(
                scope,
                buildCollectInput(request, [6, 4])
            );

            await assert.rejects(
                collectOperatorCollectionRequest(
                    scope,
                    buildCollectInput(request, [1, 1])
                ),
                expectAppError(409)
            );

            const stored = await CollectionRequestModel.findById(
                request._id
            ).lean<CollectionRequest>();

            assert.equal(stored?.finalFee, 80);
            assert.equal(
                stored?.timeline.filter(
                    (entry) => entry.status === "COLLECTED"
                ).length,
                1
            );
        });

        it("handles concurrent collection submissions safely", async () => {
            const { request, scope } = await createScheduledRequest();

            const results = await Promise.allSettled([
                collectOperatorCollectionRequest(
                    scope,
                    buildCollectInput(request, [6, 4])
                ),
                collectOperatorCollectionRequest(
                    scope,
                    buildCollectInput(request, [7, 3])
                ),
            ]);

            assert.equal(
                results.filter(
                    (result) => result.status === "fulfilled"
                ).length,
                1
            );

            const rejected = results.find(
                (result) => result.status === "rejected"
            );

            assert.ok(rejected && rejected.status === "rejected");
            assert.ok(rejected.reason instanceof AppError);
            assert.equal(rejected.reason.statusCode, 409);

            const stored = await CollectionRequestModel.findById(
                request._id
            ).lean<CollectionRequest>();

            assert.ok(stored);
            assert.equal(stored.status, "AWAITING_PAYMENT");
            assert.equal(
                stored.timeline.filter(
                    (entry) => entry.status === "COLLECTED"
                ).length,
                1
            );

            const expectedFee =
                Math.round(
                    stored.items.reduce(
                        (total, item) =>
                            total +
                            (item.actualWeight ?? 0) * item.pricePerKg,
                        0
                    ) * 100
                ) / 100;

            assert.equal(stored.finalFee, expectedFee);
        });
    }
);
