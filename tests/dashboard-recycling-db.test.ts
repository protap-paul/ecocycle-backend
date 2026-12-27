import "dotenv/config";

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";

import mongoose, { Types } from "mongoose";

import CollectionRequestModel from "../src/models/collection-request.model.js";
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

const createCollectionRequest = async (
    overrides: Record<string, unknown> = {}
) => {
    const customerId = new Types.ObjectId();

    const request = await CollectionRequestModel.create({
        requestNumber: `ECO-DASH-${randomBytes(4)
            .toString("hex")
            .toUpperCase()}`,
        customerId,
        customerSnapshot: {
            name: "Dashboard Customer",
            email: "dashboard@example.com",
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
        status: "PAID",
        paymentStatus: "PAID",
        timeline: [
            {
                status: "COLLECTED",
                message: "Waste collected by the Operator.",
                actorRole: "operator",
                actorId: null,
                createdAt: new Date(),
            },
        ],
        ...overrides,
    });

    return { request, customerId };
};

const createRecyclingRecord = async (input: {
    requestId: Types.ObjectId;
    customerId: Types.ObjectId;
    processingStatus: RecyclingProcessingStatus;
    recycledWeight: number;
    nonRecycledWeight: number;
    totalActualWeight: number;
    processedAt: Date | null;
}) =>
    RecyclingRecordModel.create({
        requestId: input.requestId,
        customerId: input.customerId,
        operatorId: new Types.ObjectId(),
        items: [
            {
                categoryId: new Types.ObjectId(),
                name: "Plastic",
                actualWeight: input.totalActualWeight,
                recyclableWeight: input.recycledWeight,
                nonRecyclableWeight: input.nonRecycledWeight,
                processingStatus: input.processingStatus,
                processedAt: input.processedAt,
                processedBy: null,
            },
        ],
        processingStatus: input.processingStatus,
        recycledWeight: input.recycledWeight,
        nonRecycledWeight: input.nonRecycledWeight,
        totalActualWeight: input.totalActualWeight,
        processedAt: input.processedAt,
    });

describe(
    "Admin dashboard recycling aggregation",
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
            const database = mongoose.connection.db;

            await Promise.all([
                RecyclingRecordModel.deleteMany({}),
                CollectionRequestModel.deleteMany({}),
                database?.collection("recyclingrecords").deleteMany({}),
            ]);
        });

        it("counts only PROCESSED records and preserves zero weights", async () => {
            const first = await createCollectionRequest();

            await createRecyclingRecord({
                requestId: first.request._id,
                customerId: first.customerId,
                processingStatus: "PROCESSED",
                recycledWeight: 9,
                nonRecycledWeight: 1,
                totalActualWeight: 10,
                processedAt: new Date(),
            });

            const second = await createCollectionRequest();

            await createRecyclingRecord({
                requestId: second.request._id,
                customerId: second.customerId,
                processingStatus: "PENDING",
                recycledWeight: 5,
                nonRecycledWeight: 5,
                totalActualWeight: 10,
                processedAt: null,
            });

            const third = await createCollectionRequest();

            await createRecyclingRecord({
                requestId: third.request._id,
                customerId: third.customerId,
                processingStatus: "PROCESSED",
                recycledWeight: 0,
                nonRecycledWeight: 0,
                totalActualWeight: 0,
                processedAt: new Date(),
            });

            const summary = await getAdminDashboardSummary();

            assert.equal(summary.totalRecycledWaste, 9);
            assert.equal(summary.totalNonRecycledWaste, 1);
            assert.equal(summary.totalWasteCollected, 30);

            const charts = await getAdminDashboardCharts(12);
            const currentMonth = charts.recyclingComparison.at(-1);

            assert.ok(currentMonth);
            // Collected weight and processed recycling weights are separate
            // measurements: nonRecycled is NOT collected - recycled.
            assert.equal(currentMonth.collected, 30);
            assert.equal(currentMonth.recycled, 9);
            assert.equal(currentMonth.nonRecycled, 1);
        });

        it("does not double count alias recycling collections", async () => {
            const first = await createCollectionRequest();

            await createRecyclingRecord({
                requestId: first.request._id,
                customerId: first.customerId,
                processingStatus: "PROCESSED",
                recycledWeight: 4,
                nonRecycledWeight: 6,
                totalActualWeight: 10,
                processedAt: new Date(),
            });

            await mongoose.connection
                .db!.collection("recyclingrecords")
                .insertOne({
                    requestId: first.request._id,
                    processingStatus: "PROCESSED",
                    recycledWeight: 4,
                    processedAt: new Date(),
                });

            const summary = await getAdminDashboardSummary();

            assert.equal(summary.totalRecycledWaste, 4);
        });

        it("returns zero and an empty chart when no records exist", async () => {
            const summary = await getAdminDashboardSummary();

            assert.equal(summary.totalRecycledWaste, 0);
            assert.equal(summary.totalWasteCollected, 0);

            const charts = await getAdminDashboardCharts(12);

            assert.deepEqual(charts.recyclingComparison, []);
        });

        it("buckets recycling by processedAt month, independent of collection month", async () => {
            const { request, customerId } = await createCollectionRequest();

            const now = new Date();
            // Mid-month noon avoids month-boundary/timezone overflow.
            const processedAt = new Date(
                now.getFullYear(),
                now.getMonth() - 2,
                15,
                12,
                0,
                0
            );

            await createRecyclingRecord({
                requestId: request._id,
                customerId,
                processingStatus: "PROCESSED",
                recycledWeight: 7,
                nonRecycledWeight: 3,
                totalActualWeight: 10,
                processedAt,
            });

            const charts = await getAdminDashboardCharts(12);

            const recyclingMonth = charts.recyclingComparison.find(
                (point) => point.recycled === 7
            );

            assert.ok(recyclingMonth);
            // Recycled/non-recycled are attributed to processedAt; collected
            // is attributed to the COLLECTED timeline entry (this month).
            assert.equal(recyclingMonth.nonRecycled, 3);
            assert.equal(
                charts.recyclingComparison.at(-1)?.collected,
                10
            );
            assert.equal(
                charts.recyclingComparison.at(-1)?.recycled,
                0
            );
            assert.equal(
                charts.recyclingComparison.at(-1)?.nonRecycled,
                0
            );
        });

        it("sums multiple item categories when no record total is stored", async () => {
            const { request, customerId } = await createCollectionRequest();

            // Raw insert: no top-level recycledWeight, so the aggregation
            // must fall back to summing item weights.
            await RecyclingRecordModel.collection.insertOne({
                requestId: request._id,
                customerId,
                operatorId: new Types.ObjectId(),
                items: [
                    {
                        categoryId: new Types.ObjectId(),
                        name: "Plastic",
                        actualWeight: 6,
                        recyclableWeight: 4,
                        nonRecyclableWeight: 2,
                        processingStatus: "PROCESSED",
                        processedAt: new Date(),
                        processedBy: null,
                    },
                    {
                        categoryId: new Types.ObjectId(),
                        name: "Paper",
                        actualWeight: 4,
                        recyclableWeight: 3,
                        nonRecyclableWeight: 1,
                        processingStatus: "PROCESSED",
                        processedAt: new Date(),
                        processedBy: null,
                    },
                ],
                processingStatus: "PROCESSED",
                nonRecycledWeight: 3,
                totalActualWeight: 10,
                processedAt: new Date(),
                createdAt: new Date(),
                updatedAt: new Date(),
            });

            const summary = await getAdminDashboardSummary();

            assert.equal(summary.totalRecycledWaste, 7);
        });
    }
);
