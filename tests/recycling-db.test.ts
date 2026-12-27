import "dotenv/config";

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";

import mongoose, { Types } from "mongoose";

import CollectionRequestModel from "../src/models/collection-request.model.js";
import NotificationModel from "../src/models/notification.model.js";
import OperatorUserModel from "../src/models/operator-user.model.js";
import RecyclingRecordModel from "../src/models/recycling-record.model.js";

import AppError from "../src/utils/AppError.js";

import {
    getOperatorRecyclingQueue,
    getRecyclingDetails,
    processRecycling,
    saveRecyclingRecord,
    type RecyclingNotificationCreator,
    type RecyclingTransactionRunner,
} from "../src/services/recycling.service.js";

import type { CollectionRequest } from "../src/types/collection-request.js";
import type { RecyclingRecord } from "../src/types/recycling.js";
import type { SaveRecyclingRecordInput } from "../src/validators/recycling.validator.js";

const TEST_DB_NAME = "ecocycle_payment_test";

const MONGODB_URI = process.env.MONGODB_URI;

const shouldRun =
    process.env.RUN_PAYMENT_DB_TESTS === "1" && Boolean(MONGODB_URI);

const buildRequestNumber = (): string =>
    `ECO-REC-${randomBytes(4).toString("hex").toUpperCase()}`;

const createRequest = async (overrides: Record<string, unknown> = {}) => {
    const operatorId = new Types.ObjectId();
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
            {
                categoryId: new Types.ObjectId(),
                name: "Paper",
                image: "https://example.com/paper.jpg",
                pricePerKg: 5,
                acceptedWaste: ["Newspaper"],
                estimatedWeight: 2,
                estimatedFee: 10,
                actualWeight: 4,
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
        estimatedFee: 60,
        finalFee: 120,
        status: "PAID",
        paymentStatus: "PAID",
        operatorId,
        operatorSnapshot: {
            name: "Test Operator",
            email: "operator@example.com",
            phoneNumber: "01800000000",
        },
        ...overrides,
    });

    return { request, operatorId, customerId };
};

const scopeFor = (
    request: Pick<CollectionRequest, "_id">,
    operatorId: Types.ObjectId
) => ({ requestId: request._id, operatorId });

const buildSaveInput = (
    request: CollectionRequest,
    split: (
        item: CollectionRequest["items"][number],
        index: number
    ) => { recyclableWeight: number; nonRecyclableWeight: number } = (
        item
    ) => ({
        recyclableWeight: item.actualWeight ?? 0,
        nonRecyclableWeight: 0,
    })
): SaveRecyclingRecordInput => ({
    items: request.items.map((item, index) => ({
        categoryId: item.categoryId.toString(),
        ...split(item, index),
    })),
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

const expectAppError = (statusCode: number) => (error: unknown) => {
    assert.ok(error instanceof AppError, `Expected AppError, got ${error}`);
    assert.equal(error.statusCode, statusCode);
    return true;
};

describe(
    "operator recycling workflow with MongoDB",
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
            await RecyclingRecordModel.init();
        });

        after(async () => {
            if (mongoose.connection.readyState === 1) {
                await mongoose.connection.dropDatabase();
            }

            await mongoose.disconnect();
        });

        beforeEach(async () => {
            await Promise.all([
                RecyclingRecordModel.deleteMany({}),
                CollectionRequestModel.deleteMany({}),
                NotificationModel.deleteMany({}),
                OperatorUserModel.deleteMany({}),
            ]);
        });

        it("requires a PAID request", async () => {
            const { request, operatorId } = await createRequest({
                status: "AWAITING_PAYMENT",
                paymentStatus: "UNPAID",
            });

            await assert.rejects(
                saveRecyclingRecord(
                    scopeFor(request, operatorId),
                    buildSaveInput(request)
                ),
                expectAppError(409)
            );

            assert.equal(
                await RecyclingRecordModel.countDocuments({}),
                0
            );
        });

        it("requires the payment status to be PAID", async () => {
            const { request, operatorId } = await createRequest({
                status: "PAID",
                paymentStatus: "PENDING",
            });

            await assert.rejects(
                saveRecyclingRecord(
                    scopeFor(request, operatorId),
                    buildSaveInput(request)
                ),
                expectAppError(409)
            );
        });

        it("protects another operator's request", async () => {
            const { request } = await createRequest();

            await assert.rejects(
                saveRecyclingRecord(
                    scopeFor(request, new Types.ObjectId()),
                    buildSaveInput(request)
                ),
                expectAppError(404)
            );
        });

        it("saves server-side snapshots and totals", async () => {
            const { request, operatorId } = await createRequest();

            const details = await saveRecyclingRecord(
                scopeFor(request, operatorId),
                buildSaveInput(request, (item, index) =>
                    index === 0
                        ? {
                              recyclableWeight: 6,
                              nonRecyclableWeight: 4,
                          }
                        : {
                              recyclableWeight: 3,
                              nonRecyclableWeight: 1,
                          }
                )
            );

            assert.equal(details.processingStatus, "PENDING");
            assert.equal(details.items.length, 2);
            assert.equal(details.items[0]?.name, "Plastic");
            assert.equal(details.items[0]?.actualWeight, 10);
            assert.equal(details.items[0]?.recyclableWeight, 6);
            assert.equal(details.items[0]?.nonRecyclableWeight, 4);
            assert.equal(details.items[0]?.processingStatus, "PENDING");
            assert.equal(details.recycledWeight, 9);
            assert.equal(details.nonRecycledWeight, 5);
            assert.equal(details.totalActualWeight, 14);
            assert.equal(details.processedAt, null);
        });

        it("updates only a PENDING record", async () => {
            const { request, operatorId } = await createRequest();
            const scope = scopeFor(request, operatorId);

            const first = await saveRecyclingRecord(
                scope,
                buildSaveInput(request)
            );

            const second = await saveRecyclingRecord(
                scope,
                buildSaveInput(request, (item) => ({
                    recyclableWeight: 0,
                    nonRecyclableWeight: item.actualWeight ?? 0,
                }))
            );

            assert.equal(first.id, second.id);
            assert.equal(second.recycledWeight, 0);
            assert.equal(second.nonRecycledWeight, 14);
            assert.equal(
                await RecyclingRecordModel.countDocuments({}),
                1
            );
        });

        it("rejects missing, duplicate, unknown and mismatched categories", async () => {
            const { request, operatorId } = await createRequest();
            const scope = scopeFor(request, operatorId);

            const valid = buildSaveInput(request);

            await assert.rejects(
                saveRecyclingRecord(scope, {
                    items: [valid.items[0]!],
                }),
                expectAppError(400)
            );

            await assert.rejects(
                saveRecyclingRecord(scope, {
                    items: [valid.items[0]!, valid.items[0]!],
                }),
                expectAppError(400)
            );

            await assert.rejects(
                saveRecyclingRecord(scope, {
                    items: [
                        valid.items[0]!,
                        {
                            categoryId: new Types.ObjectId().toString(),
                            recyclableWeight: 0,
                            nonRecyclableWeight: 0,
                        },
                    ],
                }),
                expectAppError(400)
            );

            await assert.rejects(
                saveRecyclingRecord(scope, {
                    items: [
                        {
                            ...valid.items[0]!,
                            nonRecyclableWeight: 1,
                        },
                        valid.items[1]!,
                    ],
                }),
                expectAppError(400)
            );

            assert.equal(
                await RecyclingRecordModel.countDocuments({}),
                0
            );
        });

        it("supports zero-weight categories", async () => {
            const { request, operatorId } = await createRequest({
                items: [
                    {
                        categoryId: new Types.ObjectId(),
                        name: "Glass",
                        image: "https://example.com/glass.jpg",
                        pricePerKg: 3,
                        acceptedWaste: [],
                        estimatedWeight: 1,
                        estimatedFee: 3,
                        actualWeight: 0,
                    },
                ],
            });

            const details = await saveRecyclingRecord(
                scopeFor(request, operatorId),
                buildSaveInput(request)
            );

            assert.equal(details.totalActualWeight, 0);
            assert.equal(details.items[0]?.actualWeight, 0);
        });

        it("prevents duplicate records under concurrent saves", async () => {
            const { request, operatorId } = await createRequest();
            const scope = scopeFor(request, operatorId);

            const results = await Promise.allSettled([
                saveRecyclingRecord(scope, buildSaveInput(request)),
                saveRecyclingRecord(
                    scope,
                    buildSaveInput(request, (item) => ({
                        recyclableWeight: 0,
                        nonRecyclableWeight: item.actualWeight ?? 0,
                    }))
                ),
            ]);

            assert.ok(
                results.some((result) => result.status === "fulfilled")
            );

            for (const result of results) {
                if (result.status === "rejected") {
                    assert.ok(result.reason instanceof AppError);
                }
            }

            assert.equal(
                await RecyclingRecordModel.countDocuments({
                    requestId: request._id,
                }),
                1
            );
        });

        it("completes the request atomically and notifies customer and admins", async () => {
            const adminIds = await createAdminUsers(2);
            const { request, operatorId, customerId } =
                await createRequest();

            const scope = scopeFor(request, operatorId);

            await saveRecyclingRecord(scope, buildSaveInput(request));

            const result = await processRecycling(scope);

            assert.equal(result.outcome, "completed");
            assert.equal(result.recycling.processingStatus, "PROCESSED");
            assert.equal(
                result.recycling.items.every(
                    (item) => item.processingStatus === "PROCESSED"
                ),
                true
            );

            const record = await RecyclingRecordModel.findOne({
                requestId: request._id,
            }).lean<RecyclingRecord>();

            assert.ok(record);
            assert.ok(record.processedAt instanceof Date);
            assert.ok(record.processedBy?.equals(operatorId));

            const completedRequest =
                await CollectionRequestModel.findById(
                    request._id
                ).lean<CollectionRequest>();

            assert.equal(completedRequest?.status, "COMPLETED");
            assert.equal(completedRequest?.paymentStatus, "PAID");

            const completedEntries =
                completedRequest?.timeline.filter(
                    (entry) => entry.status === "COMPLETED"
                ) ?? [];

            assert.equal(completedEntries.length, 1);
            assert.equal(completedEntries[0]?.actorRole, "operator");
            assert.equal(
                completedEntries[0]?.createdAt.getTime(),
                record.processedAt?.getTime()
            );

            const notifications = await NotificationModel.find({
                requestId: request._id,
                type: "RECYCLING_COMPLETED",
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

        it("is idempotent and never duplicates completion or notifications", async () => {
            await createAdminUsers(1);
            const { request, operatorId } = await createRequest();
            const scope = scopeFor(request, operatorId);

            await saveRecyclingRecord(scope, buildSaveInput(request));
            await processRecycling(scope);
            const replay = await processRecycling(scope);

            assert.equal(replay.outcome, "already-completed");

            const completedRequest =
                await CollectionRequestModel.findById(
                    request._id
                ).lean<CollectionRequest>();

            assert.equal(
                completedRequest?.timeline.filter(
                    (entry) => entry.status === "COMPLETED"
                ).length,
                1
            );
            assert.equal(
                await NotificationModel.countDocuments({
                    requestId: request._id,
                    type: "RECYCLING_COMPLETED",
                }),
                2
            );
        });

        it("handles concurrent processing safely", async () => {
            await createAdminUsers(1);
            const { request, operatorId } = await createRequest();
            const scope = scopeFor(request, operatorId);

            await saveRecyclingRecord(scope, buildSaveInput(request));

            const results = await Promise.all([
                processRecycling(scope),
                processRecycling(scope),
            ]);

            assert.deepEqual(
                results.map((result) => result.outcome).sort(),
                ["already-completed", "completed"]
            );

            const completedRequest =
                await CollectionRequestModel.findById(
                    request._id
                ).lean<CollectionRequest>();

            assert.equal(
                completedRequest?.timeline.filter(
                    (entry) => entry.status === "COMPLETED"
                ).length,
                1
            );
            assert.equal(
                await NotificationModel.countDocuments({
                    requestId: request._id,
                    type: "RECYCLING_COMPLETED",
                }),
                2
            );
        });

        it("fails closed when a real transaction is unavailable", async () => {
            const { request, operatorId } = await createRequest();
            const scope = scopeFor(request, operatorId);

            await saveRecyclingRecord(scope, buildSaveInput(request));

            const withoutTransaction: RecyclingTransactionRunner =
                async (work) => work(null);

            await assert.rejects(
                processRecycling(scope, {
                    runTransaction: withoutTransaction,
                }),
                expectAppError(503)
            );

            const record = await RecyclingRecordModel.findOne({
                requestId: request._id,
            }).lean<RecyclingRecord>();

            assert.equal(record?.processingStatus, "PENDING");
            assert.equal(record?.processedAt, null);

            const storedRequest =
                await CollectionRequestModel.findById(
                    request._id
                ).lean<CollectionRequest>();

            assert.equal(storedRequest?.status, "PAID");
            assert.equal(
                storedRequest?.timeline.some(
                    (entry) => entry.status === "COMPLETED"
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

        it("rolls back when notification insertion fails", async () => {
            const { request, operatorId } = await createRequest();
            const scope = scopeFor(request, operatorId);

            await saveRecyclingRecord(scope, buildSaveInput(request));

            const failingNotify: RecyclingNotificationCreator =
                async () => {
                    throw new Error("notification failure");
                };

            await assert.rejects(
                processRecycling(scope, { notify: failingNotify }),
                /notification failure/
            );

            const record = await RecyclingRecordModel.findOne({
                requestId: request._id,
            }).lean<RecyclingRecord>();

            assert.equal(record?.processingStatus, "PENDING");
            assert.equal(
                record?.items.every(
                    (item) => item.processingStatus === "PENDING"
                ),
                true
            );

            const storedRequest =
                await CollectionRequestModel.findById(
                    request._id
                ).lean<CollectionRequest>();

            assert.equal(storedRequest?.status, "PAID");
            assert.equal(
                storedRequest?.timeline.some(
                    (entry) => entry.status === "COMPLETED"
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

        it("allows saving after a failed processing attempt", async () => {
            const { request, operatorId } = await createRequest();
            const scope = scopeFor(request, operatorId);

            await saveRecyclingRecord(scope, buildSaveInput(request));

            const failingNotify: RecyclingNotificationCreator =
                async () => {
                    throw new Error("notification failure");
                };

            await assert.rejects(
                processRecycling(scope, { notify: failingNotify })
            );

            const updated = await saveRecyclingRecord(
                scope,
                buildSaveInput(request, (item) => ({
                    recyclableWeight: 0,
                    nonRecyclableWeight: item.actualWeight ?? 0,
                }))
            );

            assert.equal(updated.processingStatus, "PENDING");
        });

        it("builds the recycling queue by stage with pagination", async () => {
            const { request: readyRequest, operatorId } =
                await createRequest();

            const { request: pendingRequest } = await createRequest({
                operatorId,
            });
            await saveRecyclingRecord(
                scopeFor(pendingRequest, operatorId),
                buildSaveInput(pendingRequest)
            );

            const { request: processedRequest } = await createRequest({
                operatorId,
            });
            await saveRecyclingRecord(
                scopeFor(processedRequest, operatorId),
                buildSaveInput(processedRequest)
            );
            await processRecycling(scopeFor(processedRequest, operatorId));

            await createRequest(); // another operator's request

            const all = await getOperatorRecyclingQueue(
                operatorId.toString(),
                { stage: "all", page: 1, limit: 10 }
            );

            assert.equal(all.pagination.total, 3);
            assert.equal(all.requests.length, 3);
            assert.ok(
                all.requests.some(
                    (row) => row.id === readyRequest._id.toString()
                )
            );

            const ready = await getOperatorRecyclingQueue(
                operatorId.toString(),
                { stage: "ready", page: 1, limit: 10 }
            );
            assert.equal(ready.pagination.total, 1);
            assert.equal(ready.requests[0]?.recycling.recordId, null);

            const pending = await getOperatorRecyclingQueue(
                operatorId.toString(),
                { stage: "pending", page: 1, limit: 10 }
            );
            assert.equal(pending.pagination.total, 1);
            assert.equal(
                pending.requests[0]?.recycling.processingStatus,
                "PENDING"
            );

            const processed = await getOperatorRecyclingQueue(
                operatorId.toString(),
                { stage: "processed", page: 1, limit: 10 }
            );
            assert.equal(processed.pagination.total, 1);
            assert.equal(
                processed.requests[0]?.recycling.processingStatus,
                "PROCESSED"
            );

            const firstPage = await getOperatorRecyclingQueue(
                operatorId.toString(),
                { stage: "all", page: 1, limit: 2 }
            );
            const secondPage = await getOperatorRecyclingQueue(
                operatorId.toString(),
                { stage: "all", page: 2, limit: 2 }
            );

            assert.equal(firstPage.requests.length, 2);
            assert.equal(firstPage.pagination.hasNextPage, true);
            assert.equal(secondPage.requests.length, 1);
            assert.equal(secondPage.pagination.hasPreviousPage, true);
        });

        it("returns owned recycling details only", async () => {
            const { request, operatorId } = await createRequest();
            const scope = scopeFor(request, operatorId);

            const beforeSave = await getRecyclingDetails(scope);

            assert.equal(beforeSave.canRecycle, true);
            assert.equal(beforeSave.recycling, null);
            assert.equal(beforeSave.items.length, 2);
            assert.equal(beforeSave.items[0]?.actualWeight, 10);

            await saveRecyclingRecord(scope, buildSaveInput(request));

            const afterSave = await getRecyclingDetails(scope);

            assert.equal(afterSave.recycling?.processingStatus, "PENDING");

            await assert.rejects(
                getRecyclingDetails(
                    scopeFor(request, new Types.ObjectId())
                ),
                expectAppError(404)
            );
        });

        it("stays compatible with the Admin dashboard recycling aggregation", async () => {
            const { request, operatorId } = await createRequest();
            const scope = scopeFor(request, operatorId);

            await saveRecyclingRecord(
                scope,
                buildSaveInput(request, (item, index) =>
                    index === 0
                        ? {
                              recyclableWeight: 6,
                              nonRecyclableWeight: 4,
                          }
                        : {
                              recyclableWeight: 3,
                              nonRecyclableWeight: 1,
                          }
                )
            );
            await processRecycling(scope);

            const [dashboard] = await RecyclingRecordModel.aggregate<{
                total: number;
            }>([
                { $match: { processingStatus: { $ne: "PENDING" } } },
                {
                    $project: {
                        weight: {
                            $ifNull: [
                                "$recycledWeight",
                                "$recyclableWeight",
                            ],
                        },
                    },
                },
                { $group: { _id: null, total: { $sum: "$weight" } } },
            ]);

            assert.equal(dashboard?.total, 9);
        });
    }
);
