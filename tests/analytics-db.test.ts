import "dotenv/config";

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";

import mongoose, { Types } from "mongoose";

import CollectionRequestModel from "../src/models/collection-request.model.js";
import RecyclingCenterModel from "../src/models/recycling-center.model.js";
import RecyclingRecordModel from "../src/models/recycling-record.model.js";

import {
    getAdminDashboardCharts,
    getAdminDashboardSummary,
} from "../src/services/dashboard.service.js";

import type { RecyclingProcessingStatus } from "../src/types/recycling.js";

const TEST_DB_NAME = "ecocycle_payment_test";

const MONGODB_URI = process.env.MONGODB_URI;

const shouldRun =
    process.env.RUN_PAYMENT_DB_TESTS === "1" && Boolean(MONGODB_URI);

const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;

interface AreaInput {
    id: Types.ObjectId;
    name: string;
    city: string;
}

const createCollectionRequest = async (input: {
    items?: Array<{ name: string; actualWeight: number }>;
    area?: AreaInput | null;
    status?: string;
    createdAt?: Date;
} = {}) => {
    const customerId = new Types.ObjectId();
    const createdAt = input.createdAt ?? new Date();

    const request = await CollectionRequestModel.create({
        requestNumber: `ECO-AN-${randomBytes(4)
            .toString("hex")
            .toUpperCase()}`,
        customerId,
        customerSnapshot: {
            name: "Analytics Customer",
            email: "analytics@example.com",
            phoneNumber: "01700000000",
        },
        items: (
            input.items ?? [{ name: "Plastic", actualWeight: 10 }]
        ).map((item) => ({
            categoryId: new Types.ObjectId(),
            name: item.name,
            image: "https://example.com/item.jpg",
            pricePerKg: 10,
            acceptedWaste: ["General"],
            estimatedWeight: item.actualWeight || 1,
            estimatedFee: 10,
            actualWeight: item.actualWeight,
        })),
        pickupAddress: "12 Test Road, Dhaka",
        serviceAreaSnapshot:
            input.area === null
                ? undefined
                : {
                      areaId: input.area?.id ?? new Types.ObjectId(),
                      name: input.area?.name ?? "Test Area",
                      city: input.area?.city ?? "Dhaka",
                  },
        preferredPickupDate: new Date(),
        preferredPickupTime: "08:00 AM - 10:00 AM",
        estimatedFee: 50,
        finalFee: 100,
        status: input.status ?? "PAID",
        paymentStatus: "PAID",
        timeline: [
            {
                status: "COLLECTED",
                message: "Waste collected by the Operator.",
                actorRole: "operator",
                actorId: null,
                createdAt,
            },
        ],
    });

    // Force a deterministic creation date for grouping tests.
    await CollectionRequestModel.collection.updateOne(
        { _id: request._id },
        { $set: { createdAt } }
    );

    return { request, customerId };
};

const createRecyclingRecord = async (input: {
    requestId: Types.ObjectId;
    customerId: Types.ObjectId;
    center?: { id: Types.ObjectId; name: string } | null;
    centerSnapshotName?: string | null;
    status?: RecyclingProcessingStatus;
    recycled: number;
    nonRecycled: number;
    total: number;
    processedAt?: Date | null;
}) =>
    RecyclingRecordModel.create({
        requestId: input.requestId,
        customerId: input.customerId,
        operatorId: new Types.ObjectId(),
        items: [
            {
                categoryId: new Types.ObjectId(),
                name: "Plastic",
                actualWeight: input.total,
                recyclableWeight: input.recycled,
                nonRecyclableWeight: input.nonRecycled,
                processingStatus: input.status ?? "PROCESSED",
                processedAt:
                    input.processedAt === undefined
                        ? new Date()
                        : input.processedAt,
                processedBy: null,
            },
        ],
        processingStatus: input.status ?? "PROCESSED",
        recycledWeight: input.recycled,
        nonRecycledWeight: input.nonRecycled,
        totalActualWeight: input.total,
        recyclingCenterId: input.center?.id ?? null,
        recyclingCenterName:
            input.centerSnapshotName !== undefined
                ? input.centerSnapshotName
                : (input.center?.name ?? null),
        processedAt:
            input.processedAt === undefined
                ? new Date()
                : input.processedAt,
    });

const createCenter = async (name: string, isActive = true) =>
    RecyclingCenterModel.create({ name, address: `${name} address`, isActive });

describe(
    "Advanced analytics aggregation with MongoDB",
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
            await RecyclingCenterModel.init();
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
                RecyclingCenterModel.deleteMany({}),
                CollectionRequestModel.deleteMany({}),
            ]);
        });

        it("aggregates multiple categories and areas without duplicating a request", async () => {
            const areaA = {
                id: new Types.ObjectId(),
                name: "Dhanmondi",
                city: "Dhaka",
            };
            const areaB = {
                id: new Types.ObjectId(),
                name: "Mirpur",
                city: "Dhaka",
            };

            await createCollectionRequest({
                area: areaA,
                items: [
                    { name: "Plastic", actualWeight: 10 },
                    { name: "Paper", actualWeight: 5 },
                ],
            });
            await createCollectionRequest({
                area: areaA,
                items: [{ name: "Plastic", actualWeight: 3 }],
            });
            await createCollectionRequest({
                area: areaB,
                items: [{ name: "Glass", actualWeight: 4 }],
            });

            const charts = await getAdminDashboardCharts(12);
            const summary = await getAdminDashboardSummary();

            const areaARow = charts.areaWiseCollection.find(
                (point) => point.areaId === areaA.id.toString()
            );
            const areaBRow = charts.areaWiseCollection.find(
                (point) => point.areaId === areaB.id.toString()
            );

            assert.ok(areaARow);
            assert.equal(areaARow.areaName, "Dhanmondi");
            // Two requests, each summed once (15 + 3), never 15 twice.
            assert.equal(areaARow.requests, 2);
            assert.equal(areaARow.weight, 18);

            assert.ok(areaBRow);
            assert.equal(areaBRow.requests, 1);
            assert.equal(areaBRow.weight, 4);

            const categoryWeights = new Map(
                charts.wasteCategoryDistribution.map((point) => [
                    point.category,
                    point.weight,
                ])
            );

            assert.equal(categoryWeights.get("Plastic"), 13);
            assert.equal(categoryWeights.get("Paper"), 5);
            assert.equal(categoryWeights.get("Glass"), 4);

            assert.equal(summary.totalWasteCollected, 22);
            // No request weight is duplicated across area rows.
            assert.equal(
                charts.areaWiseCollection.reduce(
                    (total, point) => total + point.weight,
                    0
                ),
                22
            );
        });

        it("keeps each historical area snapshot name after a rename", async () => {
            const areaId = new Types.ObjectId();
            const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
            const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

            await createCollectionRequest({
                area: { id: areaId, name: "Old Area Name", city: "Dhaka" },
                items: [{ name: "Plastic", actualWeight: 5 }],
                createdAt: twoDaysAgo,
            });
            await createCollectionRequest({
                area: { id: areaId, name: "Renamed Area", city: "Dhaka" },
                items: [{ name: "Paper", actualWeight: 7 }],
                createdAt: oneDayAgo,
            });

            const charts = await getAdminDashboardCharts(12);

            const rows = charts.areaWiseCollection.filter(
                (point) => point.areaId === areaId.toString()
            );

            // The rename creates a new historical row instead of rewriting
            // the name of the earlier collected request.
            assert.equal(rows.length, 2);

            const oldRow = rows.find(
                (point) => point.areaName === "Old Area Name"
            );
            const newRow = rows.find(
                (point) => point.areaName === "Renamed Area"
            );

            assert.ok(oldRow);
            assert.equal(oldRow.weight, 5);
            assert.equal(oldRow.requests, 1);

            assert.ok(newRow);
            assert.equal(newRow.weight, 7);
            assert.equal(newRow.requests, 1);

            // Combined weight is unchanged: no duplicated aggregation.
            assert.equal(
                rows.reduce((total, point) => total + point.weight, 0),
                12
            );
        });

        it("handles missing and invalid legacy area references safely", async () => {
            const now = new Date();

            const baseRequest = {
                customerId: new Types.ObjectId(),
                customerSnapshot: {
                    name: "Legacy Customer",
                    email: "legacy@example.com",
                    phoneNumber: "01700000000",
                },
                items: [
                    {
                        categoryId: new Types.ObjectId(),
                        name: "Plastic",
                        image: "https://example.com/plastic.jpg",
                        pricePerKg: 10,
                        acceptedWaste: [],
                        estimatedWeight: 1,
                        estimatedFee: 10,
                        actualWeight: 7,
                    },
                ],
                pickupAddress: "12 Legacy Road, Dhaka",
                preferredPickupDate: now,
                preferredPickupTime: "08:00 AM - 10:00 AM",
                estimatedFee: 10,
                status: "PAID",
                paymentStatus: "PAID",
                timeline: [
                    {
                        status: "COLLECTED",
                        message: "Legacy collected event.",
                        actorRole: "operator",
                        actorId: null,
                        createdAt: now,
                    },
                ],
                createdAt: now,
                updatedAt: now,
            };

            // Missing serviceAreaSnapshot entirely.
            await CollectionRequestModel.collection.insertOne({
                ...baseRequest,
                requestNumber: `ECO-LEGACY-${randomBytes(4)
                    .toString("hex")
                    .toUpperCase()}`,
            });

            // Non-ObjectId legacy area reference.
            await CollectionRequestModel.collection.insertOne({
                ...baseRequest,
                requestNumber: `ECO-LEGACY-${randomBytes(4)
                    .toString("hex")
                    .toUpperCase()}`,
                serviceAreaSnapshot: {
                    areaId: "legacy-area-1",
                    name: "Legacy Area",
                    city: "Old City",
                },
            });

            const charts = await getAdminDashboardCharts(12);

            const unknownRow = charts.areaWiseCollection.find(
                (point) => point.areaId === null
            );
            const legacyRow = charts.areaWiseCollection.find(
                (point) => point.areaId === "legacy-area-1"
            );

            assert.ok(unknownRow);
            assert.equal(unknownRow.areaName, "Unknown area");
            assert.equal(unknownRow.weight, 7);

            assert.ok(legacyRow);
            assert.equal(legacyRow.areaName, "Legacy Area");
            assert.equal(legacyRow.weight, 7);
        });

        it("reports center performance from PROCESSED records only", async () => {
            const activeCenter = await createCenter("Active Center", true);
            const inactiveCenter = await createCenter(
                "Inactive Center",
                true
            );

            const first = await createCollectionRequest();
            await createRecyclingRecord({
                requestId: first.request._id,
                customerId: first.customerId,
                center: {
                    id: activeCenter._id,
                    name: activeCenter.name,
                },
                recycled: 5,
                nonRecycled: 2,
                total: 7,
            });

            const second = await createCollectionRequest();
            await createRecyclingRecord({
                requestId: second.request._id,
                customerId: second.customerId,
                center: {
                    id: inactiveCenter._id,
                    name: inactiveCenter.name,
                },
                recycled: 3,
                nonRecycled: 1,
                total: 4,
            });

            // Deactivating after processing must not remove its history.
            await RecyclingCenterModel.findByIdAndUpdate(
                inactiveCenter._id,
                { $set: { isActive: false } }
            );

            const third = await createCollectionRequest();
            await createRecyclingRecord({
                requestId: third.request._id,
                customerId: third.customerId,
                center: null,
                recycled: 2,
                nonRecycled: 2,
                total: 4,
            });

            // PENDING work must never count as completed recycling.
            const fourth = await createCollectionRequest();
            await createRecyclingRecord({
                requestId: fourth.request._id,
                customerId: fourth.customerId,
                center: {
                    id: activeCenter._id,
                    name: activeCenter.name,
                },
                status: "PENDING",
                recycled: 100,
                nonRecycled: 100,
                total: 200,
                processedAt: null,
            });

            const charts = await getAdminDashboardCharts(12);
            const summary = await getAdminDashboardSummary();

            const rows = charts.recyclingCenterPerformance;

            const activeRow = rows.find(
                (row) => row.centerId === activeCenter._id.toString()
            );
            const inactiveRow = rows.find(
                (row) => row.centerId === inactiveCenter._id.toString()
            );
            const unassignedRow = rows.find(
                (row) => row.centerId === null
            );

            assert.ok(activeRow);
            assert.equal(activeRow.centerName, "Active Center");
            assert.equal(activeRow.isActive, true);
            assert.equal(activeRow.totalRequests, 1);
            assert.equal(activeRow.totalWeight, 7);
            assert.equal(activeRow.recyclableWeight, 5);
            assert.equal(activeRow.nonRecyclableWeight, 2);

            // A deactivated center keeps its historical performance and the
            // snapshot name stored on the recycling record.
            assert.ok(inactiveRow);
            assert.equal(inactiveRow.centerName, "Inactive Center");
            assert.equal(inactiveRow.isActive, false);
            assert.equal(inactiveRow.totalRequests, 1);
            assert.equal(inactiveRow.totalWeight, 4);

            // Records without a center are reported, not silently dropped.
            assert.ok(unassignedRow);
            assert.equal(unassignedRow.centerName, "Unassigned center");
            assert.equal(unassignedRow.isActive, null);
            assert.equal(unassignedRow.totalRequests, 1);
            assert.equal(unassignedRow.totalWeight, 4);

            assert.equal(summary.totalRecycledWaste, 10);
            assert.equal(summary.totalNonRecycledWaste, 5);
        });

        it("keeps the historical center name after a rename", async () => {
            const center = await createCenter("Original Center Name");

            const created = await createCollectionRequest();
            await createRecyclingRecord({
                requestId: created.request._id,
                customerId: created.customerId,
                center: {
                    id: center._id,
                    name: "Original Center Name",
                },
                recycled: 6,
                nonRecycled: 2,
                total: 8,
            });

            await RecyclingCenterModel.findByIdAndUpdate(center._id, {
                $set: { name: "Renamed Center Name" },
            });

            const charts = await getAdminDashboardCharts(12);

            const row = charts.recyclingCenterPerformance.find(
                (point) => point.centerId === center._id.toString()
            );

            assert.ok(row);
            // The record snapshot wins over the current center document.
            assert.equal(row.centerName, "Original Center Name");
            assert.equal(row.totalRequests, 1);
            assert.equal(row.totalWeight, 8);
            assert.equal(row.recyclableWeight, 6);
            assert.equal(row.nonRecyclableWeight, 2);
        });

        it("falls back to the current center name when the snapshot is missing", async () => {
            const center = await createCenter("Live Center Name");

            const created = await createCollectionRequest();
            await createRecyclingRecord({
                requestId: created.request._id,
                customerId: created.customerId,
                center: { id: center._id, name: center.name },
                centerSnapshotName: null,
                recycled: 2,
                nonRecycled: 1,
                total: 3,
            });

            const charts = await getAdminDashboardCharts(12);

            const row = charts.recyclingCenterPerformance.find(
                (point) => point.centerId === center._id.toString()
            );

            assert.ok(row);
            assert.equal(row.centerName, "Live Center Name");
            assert.equal(row.totalWeight, 3);
        });

        it("keeps zero-weight processed records in the center totals", async () => {
            const center = await createCenter("Zero Weight Center");

            const created = await createCollectionRequest();
            await createRecyclingRecord({
                requestId: created.request._id,
                customerId: created.customerId,
                center: { id: center._id, name: center.name },
                recycled: 0,
                nonRecycled: 0,
                total: 0,
            });

            const charts = await getAdminDashboardCharts(12);
            const summary = await getAdminDashboardSummary();

            const row = charts.recyclingCenterPerformance.find(
                (point) => point.centerId === center._id.toString()
            );

            assert.ok(row);
            assert.equal(row.totalRequests, 1);
            assert.equal(row.totalWeight, 0);
            assert.equal(row.recyclableWeight, 0);
            assert.equal(row.nonRecyclableWeight, 0);

            assert.equal(summary.totalRecycledWaste, 0);
            assert.equal(summary.totalNonRecycledWaste, 0);
        });

        it("falls back to the record snapshot for an invalid legacy center reference", async () => {
            const missingCenterId = new Types.ObjectId();

            const created = await createCollectionRequest();
            await createRecyclingRecord({
                requestId: created.request._id,
                customerId: created.customerId,
                center: {
                    id: missingCenterId,
                    name: "Closed Legacy Center",
                },
                recycled: 4,
                nonRecycled: 1,
                total: 5,
            });

            const charts = await getAdminDashboardCharts(12);

            const row = charts.recyclingCenterPerformance.find(
                (point) =>
                    point.centerId === missingCenterId.toString()
            );

            assert.ok(row);
            assert.equal(row.centerName, "Closed Legacy Center");
            assert.equal(row.isActive, false);
            assert.equal(row.totalWeight, 5);
        });

        it("buckets recycling into the Asia/Dhaka month at a UTC boundary", async () => {
            const now = new Date();
            const dhakaNow = new Date(
                now.getTime() + DHAKA_OFFSET_MS
            );

            // 00:30 on the first day of the current Dhaka month, which is
            // 18:30 UTC on the previous day/month.
            const boundary = new Date(
                Date.UTC(
                    dhakaNow.getUTCFullYear(),
                    dhakaNow.getUTCMonth(),
                    1,
                    0,
                    30
                ) - DHAKA_OFFSET_MS
            );

            const created = await createCollectionRequest();
            await createRecyclingRecord({
                requestId: created.request._id,
                customerId: created.customerId,
                recycled: 6,
                nonRecycled: 4,
                total: 10,
                processedAt: boundary,
            });

            const charts = await getAdminDashboardCharts(12);
            const currentMonth = charts.recyclingComparison.at(-1);

            assert.ok(currentMonth);
            assert.equal(currentMonth.recycled, 6);
            assert.equal(currentMonth.nonRecycled, 4);
        });

        it("excludes requests outside collected statuses from area totals", async () => {
            const area = {
                id: new Types.ObjectId(),
                name: "Pending Area",
                city: "Dhaka",
            };

            await createCollectionRequest({
                area,
                status: "SCHEDULED",
                items: [{ name: "Plastic", actualWeight: 9 }],
            });

            const charts = await getAdminDashboardCharts(12);

            assert.equal(
                charts.areaWiseCollection.some(
                    (point) => point.areaId === area.id.toString()
                ),
                false
            );
        });
    }
);
