import "dotenv/config";

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";

import mongoose, { Types } from "mongoose";

import CollectionRequestModel from "../src/models/collection-request.model.js";
import RecyclingRecordModel from "../src/models/recycling-record.model.js";

import AppError from "../src/utils/AppError.js";

import {
    cancelCustomerCollectionRequest,
    getCollectionRequestById,
    getCustomerCollectionRequestById,
} from "../src/services/collection-request.service.js";

import type { CollectionRequest } from "../src/types/collection-request.js";
import type { RecyclingProcessingStatus } from "../src/types/recycling.js";

const TEST_DB_NAME = "ecocycle_payment_test";

const MONGODB_URI = process.env.MONGODB_URI;

const shouldRun =
    process.env.RUN_PAYMENT_DB_TESTS === "1" && Boolean(MONGODB_URI);

const createRequest = async (overrides: Record<string, unknown> = {}) => {
    const customerId = new Types.ObjectId();

    const request = await CollectionRequestModel.create({
        requestNumber: `ECO-VIS-${randomBytes(4)
            .toString("hex")
            .toUpperCase()}`,
        customerId,
        customerSnapshot: {
            name: "Visibility Customer",
            email: "visibility@example.com",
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
        ...overrides,
    });

    return { request, customerId };
};

const createRecyclingRecord = async (input: {
    requestId: Types.ObjectId;
    customerId: Types.ObjectId;
    status: RecyclingProcessingStatus;
    recyclingCenterName?: string | null;
}) =>
    RecyclingRecordModel.create({
        requestId: input.requestId,
        customerId: input.customerId,
        operatorId: new Types.ObjectId(),
        items: [
            {
                categoryId: new Types.ObjectId(),
                name: "Plastic",
                actualWeight: 10,
                recyclableWeight: 6,
                nonRecyclableWeight: 4,
                processingStatus: input.status,
                processedAt:
                    input.status === "PROCESSED" ? new Date() : null,
                processedBy:
                    input.status === "PROCESSED"
                        ? new Types.ObjectId()
                        : null,
            },
        ],
        processingStatus: input.status,
        recycledWeight: 6,
        nonRecycledWeight: 4,
        totalActualWeight: 10,
        recyclingCenterId: null,
        recyclingCenterName: input.recyclingCenterName ?? null,
        notes: "Sorted at the depot.",
        processedAt:
            input.status === "PROCESSED" ? new Date() : null,
        processedBy:
            input.status === "PROCESSED"
                ? new Types.ObjectId()
                : null,
    });

const expectAppError = (statusCode: number) => (error: unknown) => {
    assert.ok(error instanceof AppError, `Expected AppError, got ${error}`);
    assert.equal(error.statusCode, statusCode);
    return true;
};

describe(
    "recycling visibility in request details",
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
            ]);
        });

        it("shows a Customer their own PROCESSED recycling information", async () => {
            const { request, customerId } = await createRequest();

            await createRecyclingRecord({
                requestId: request._id,
                customerId,
                status: "PROCESSED",
            });

            const details = await getCustomerCollectionRequestById(
                customerId.toString(),
                request._id.toString()
            );

            assert.ok(details.recycling);
            assert.equal(
                details.recycling.processingStatus,
                "PROCESSED"
            );
            assert.equal(details.recycling.items.length, 1);
            assert.equal(details.recycling.items[0]?.name, "Plastic");
            assert.equal(
                details.recycling.items[0]?.actualWeight,
                10
            );
            assert.equal(
                details.recycling.items[0]?.recyclableWeight,
                6
            );
            assert.equal(
                details.recycling.items[0]?.nonRecyclableWeight,
                4
            );
            assert.equal(details.recycling.recycledWeight, 6);
            assert.equal(details.recycling.nonRecycledWeight, 4);
            assert.equal(details.recycling.totalActualWeight, 10);
            assert.equal(details.recycling.notes, "Sorted at the depot.");
            assert.ok(details.recycling.processedAt);
        });

        it("hides another Customer's request behind 404", async () => {
            const { request } = await createRequest();

            await createRecyclingRecord({
                requestId: request._id,
                customerId: request.customerId,
                status: "PROCESSED",
            });

            await assert.rejects(
                getCustomerCollectionRequestById(
                    new Types.ObjectId().toString(),
                    request._id.toString()
                ),
                expectAppError(404)
            );
        });

        it("shows an Admin PROCESSED recycling information", async () => {
            const { request, customerId } = await createRequest();

            await createRecyclingRecord({
                requestId: request._id,
                customerId,
                status: "PROCESSED",
                recyclingCenterName: "Dhaka Recycling Center",
            });

            const details = await getCollectionRequestById(
                request._id.toString()
            );

            assert.ok(details.recycling);
            assert.equal(
                details.recycling.processingStatus,
                "PROCESSED"
            );
            assert.equal(
                details.recycling.recyclingCenterName,
                "Dhaka Recycling Center"
            );
        });

        it("returns null when no recycling record exists", async () => {
            const { request, customerId } = await createRequest();

            const customerDetails =
                await getCustomerCollectionRequestById(
                    customerId.toString(),
                    request._id.toString()
                );

            const adminDetails = await getCollectionRequestById(
                request._id.toString()
            );

            assert.equal(customerDetails.recycling, null);
            assert.equal(adminDetails.recycling, null);
        });

        it("returns null for a PENDING recycling record", async () => {
            const { request, customerId } = await createRequest();

            await createRecyclingRecord({
                requestId: request._id,
                customerId,
                status: "PENDING",
            });

            const customerDetails =
                await getCustomerCollectionRequestById(
                    customerId.toString(),
                    request._id.toString()
                );

            const adminDetails = await getCollectionRequestById(
                request._id.toString()
            );

            assert.equal(customerDetails.recycling, null);
            assert.equal(adminDetails.recycling, null);
        });

        it("never exposes internal recycling fields", async () => {
            const { request, customerId } = await createRequest();

            await createRecyclingRecord({
                requestId: request._id,
                customerId,
                status: "PROCESSED",
            });

            const details = await getCustomerCollectionRequestById(
                customerId.toString(),
                request._id.toString()
            );

            assert.ok(details.recycling);

            assert.deepEqual(
                Object.keys(details.recycling).sort(),
                [
                    "items",
                    "nonRecycledWeight",
                    "notes",
                    "processedAt",
                    "processingStatus",
                    "recycledWeight",
                    "recyclingCenterName",
                    "totalActualWeight",
                ]
            );

            const serialized = JSON.stringify(details.recycling);

            for (const internalField of [
                "customerId",
                "operatorId",
                "processedBy",
                "recyclingCenterId",
                "requestId",
                "categoryId",
                "valId",
                "transactionId",
                "bankTransactionId",
                "gatewayStatus",
            ]) {
                assert.equal(
                    serialized.includes(internalField),
                    false,
                    `${internalField} must not be exposed`
                );
            }
        });

        it("keeps existing request detail fields intact", async () => {
            const { request, customerId } = await createRequest();

            const details = await getCustomerCollectionRequestById(
                customerId.toString(),
                request._id.toString()
            );

            assert.equal(details.id, request._id.toString());
            assert.equal(
                details.requestNumber,
                request.requestNumber
            );
            assert.equal(details.status, "PAID");
            assert.equal(details.paymentStatus, "PAID");
            assert.equal(details.items.length, 1);
            assert.equal(details.items[0]?.name, "Plastic");
            assert.equal(details.customer.id, customerId.toString());
            assert.ok(Array.isArray(details.timeline));
        });

        it("keeps invalid-id authorization behavior intact", async () => {
            await assert.rejects(
                getCustomerCollectionRequestById(
                    new Types.ObjectId().toString(),
                    "not-an-object-id"
                ),
                expectAppError(400)
            );

            await assert.rejects(
                getCollectionRequestById("not-an-object-id"),
                expectAppError(400)
            );
        });

        it("does not expose recycling through unrelated workflow responses", async () => {
            const { request, customerId } = await createRequest({
                status: "REQUESTED",
                paymentStatus: "UNPAID",
                finalFee: null,
            });

            // Even with a record present, only the details endpoints populate
            // the visibility DTO.
            await createRecyclingRecord({
                requestId: request._id,
                customerId,
                status: "PROCESSED",
            });

            const result = await cancelCustomerCollectionRequest(
                customerId.toString(),
                request._id.toString()
            );

            assert.equal(result.request.status, "CANCELLED");
            assert.equal(result.request.recycling, null);
        });
    }
);
