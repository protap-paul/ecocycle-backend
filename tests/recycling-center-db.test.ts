import "dotenv/config";

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";

import mongoose, { Types } from "mongoose";

import CollectionRequestModel from "../src/models/collection-request.model.js";
import RecyclingCenterModel from "../src/models/recycling-center.model.js";
import RecyclingRecordModel from "../src/models/recycling-record.model.js";

import AppError from "../src/utils/AppError.js";

import { saveRecyclingRecord } from "../src/services/recycling.service.js";

import {
    createRecyclingCenter,
    getActiveRecyclingCenters,
    listRecyclingCenters,
    updateRecyclingCenter,
    updateRecyclingCenterStatus,
} from "../src/services/recycling-center.service.js";

import type { CollectionRequest } from "../src/types/collection-request.js";
import type { SaveRecyclingRecordInput } from "../src/validators/recycling.validator.js";

const TEST_DB_NAME = "ecocycle_payment_test";

const MONGODB_URI = process.env.MONGODB_URI;

const shouldRun =
    process.env.RUN_PAYMENT_DB_TESTS === "1" && Boolean(MONGODB_URI);

const expectAppError = (statusCode: number) => (error: unknown) => {
    assert.ok(error instanceof AppError, `Expected AppError, got ${error}`);
    assert.equal(error.statusCode, statusCode);
    return true;
};

const createPaidRequest = async () => {
    const operatorId = new Types.ObjectId();
    const customerId = new Types.ObjectId();

    const request = await CollectionRequestModel.create({
        requestNumber: `ECO-CTR-${randomBytes(4)
            .toString("hex")
            .toUpperCase()}`,
        customerId,
        customerSnapshot: {
            name: "Center Customer",
            email: "center@example.com",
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
        estimatedFee: 50,
        finalFee: 100,
        status: "PAID",
        paymentStatus: "PAID",
        operatorId,
        operatorSnapshot: {
            name: "Test Operator",
            email: "operator@example.com",
            phoneNumber: "01800000000",
        },
    });

    return { request, operatorId, customerId };
};

const buildSaveInput = (
    request: CollectionRequest,
    overrides: Partial<SaveRecyclingRecordInput> = {}
): SaveRecyclingRecordInput => ({
    items: request.items.map((item) => ({
        categoryId: item.categoryId.toString(),
        recyclableWeight: item.actualWeight ?? 0,
        nonRecyclableWeight: 0,
    })),
    ...overrides,
});

describe(
    "recycling center management and selection with MongoDB",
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
            await RecyclingCenterModel.init();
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
                RecyclingCenterModel.deleteMany({}),
                RecyclingRecordModel.deleteMany({}),
                CollectionRequestModel.deleteMany({}),
            ]);
        });

        it("creates, lists, updates and deactivates a center", async () => {
            const created = await createRecyclingCenter({
                name: "Central Recycling Center",
                address: "45 Green Road, Dhaka",
            });

            assert.equal(created.isActive, true);
            assert.equal(created.name, "Central Recycling Center");

            const listed = await listRecyclingCenters({
                search: "central",
                status: "all",
                sortBy: "createdAt",
                sortOrder: "desc",
                page: 1,
                limit: 10,
            });

            assert.equal(listed.centers.length, 1);
            assert.equal(listed.stats.total, 1);
            assert.equal(listed.stats.active, 1);

            const updated = await updateRecyclingCenter(created.id, {
                address: "46 Green Road, Dhaka",
            });

            assert.equal(updated.address, "46 Green Road, Dhaka");

            const deactivated = await updateRecyclingCenterStatus(
                created.id,
                false
            );

            assert.equal(deactivated.isActive, false);

            const activeCenters = await getActiveRecyclingCenters();

            assert.equal(activeCenters.length, 0);

            const statsAfter = await listRecyclingCenters({
                search: "",
                status: "inactive",
                sortBy: "name",
                sortOrder: "asc",
                page: 1,
                limit: 10,
            });

            assert.equal(statsAfter.stats.inactive, 1);
        });

        it("rejects duplicate center names case-insensitively", async () => {
            await createRecyclingCenter({
                name: "Mirpur Center",
                address: "12 Mirpur Road, Dhaka",
            });

            await assert.rejects(
                createRecyclingCenter({
                    name: "mirpur center",
                    address: "99 Another Road, Dhaka",
                }),
                expectAppError(409)
            );
        });

        it("attaches an active center with a name snapshot", async () => {
            const center = await createRecyclingCenter({
                name: "Active Center",
                address: "10 Active Road, Dhaka",
            });

            const { request, operatorId } = await createPaidRequest();

            const saved = await saveRecyclingRecord(
                { requestId: request._id, operatorId },
                buildSaveInput(request, {
                    recyclingCenterId: center.id,
                })
            );

            assert.equal(saved.recyclingCenterId, center.id);
            assert.equal(saved.recyclingCenterName, "Active Center");
        });

        it("rejects an inactive center and preserves the existing record", async () => {
            const center = await createRecyclingCenter({
                name: "Soon Inactive",
                address: "20 Closing Road, Dhaka",
            });

            const { request, operatorId } = await createPaidRequest();
            const scope = { requestId: request._id, operatorId };

            await saveRecyclingRecord(
                scope,
                buildSaveInput(request, {
                    recyclingCenterId: center.id,
                })
            );

            await updateRecyclingCenterStatus(center.id, false);

            // Historical record keeps its center reference and snapshot.
            const stored = await RecyclingRecordModel.findOne({
                requestId: request._id,
            }).lean();

            assert.ok(stored);
            assert.equal(
                stored.recyclingCenterId?.toString(),
                center.id
            );
            assert.equal(stored.recyclingCenterName, "Soon Inactive");

            // New saves cannot select the inactive center.
            await assert.rejects(
                saveRecyclingRecord(
                    scope,
                    buildSaveInput(request, {
                        recyclingCenterId: center.id,
                    })
                ),
                expectAppError(409)
            );
        });

        it("rejects a center that does not exist", async () => {
            const { request, operatorId } = await createPaidRequest();

            await assert.rejects(
                saveRecyclingRecord(
                    { requestId: request._id, operatorId },
                    buildSaveInput(request, {
                        recyclingCenterId: new Types.ObjectId().toString(),
                    })
                ),
                expectAppError(400)
            );
        });

        it("keeps a saved center when omitted and clears it when null", async () => {
            const center = await createRecyclingCenter({
                name: "Keep Or Clear",
                address: "30 Choice Road, Dhaka",
            });

            const { request, operatorId } = await createPaidRequest();
            const scope = { requestId: request._id, operatorId };

            await saveRecyclingRecord(
                scope,
                buildSaveInput(request, {
                    recyclingCenterId: center.id,
                })
            );

            const kept = await saveRecyclingRecord(
                scope,
                buildSaveInput(request)
            );

            assert.equal(kept.recyclingCenterId, center.id);

            const cleared = await saveRecyclingRecord(
                scope,
                buildSaveInput(request, {
                    recyclingCenterId: null,
                })
            );

            assert.equal(cleared.recyclingCenterId, null);
            assert.equal(cleared.recyclingCenterName, null);
        });
    }
);
