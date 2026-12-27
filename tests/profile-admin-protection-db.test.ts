import "dotenv/config";

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";

import mongoose, { Types } from "mongoose";

import type { NextFunction, Request, Response } from "express";

import { disconnectAuthDB } from "../src/config/auth-database.js";

import CollectionRequestModel from "../src/models/collection-request.model.js";
import OperatorUserModel from "../src/models/operator-user.model.js";
import ServiceAreaModel from "../src/models/service-area.model.js";
import WasteCategoryModel from "../src/models/waste-category.model.js";

import AppError from "../src/utils/AppError.js";

import {
    deleteWasteCategory,
} from "../src/controllers/admin-waste-category.controller.js";
import { getActiveWasteCategories } from "../src/controllers/waste-category.controller.js";
import { listActiveServiceAreas } from "../src/controllers/service-area.controller.js";

import {
    approveCollectionRequest,
} from "../src/services/collection-request.service.js";
import { deleteOperator } from "../src/services/operator.service.js";
import {
    getUserProfile,
    updateUserProfile,
} from "../src/services/profile.service.js";
import { deleteServiceArea } from "../src/services/service-area.service.js";

import { updateProfileSchema } from "../src/validators/profile.validator.js";

const TEST_DB_NAME = "ecocycle_payment_test";

const MONGODB_URI = process.env.MONGODB_URI;

const shouldRun =
    process.env.RUN_PAYMENT_DB_TESTS === "1" && Boolean(MONGODB_URI);

const createUser = async (overrides: Record<string, unknown> = {}) =>
    OperatorUserModel.create({
        name: "Test User",
        email: `user-${randomBytes(4).toString("hex")}@example.com`,
        role: "customer",
        phoneNumber: "01700000000",
        image: null,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...overrides,
    });

const createCategory = async (overrides: Record<string, unknown> = {}) =>
    WasteCategoryModel.create({
        name: `Category ${randomBytes(3).toString("hex")}`,
        description: "A valid category description",
        image: "https://example.com/category.jpg",
        acceptedWaste: ["Bottle"],
        pricePerKg: 10,
        isActive: true,
        ...overrides,
    });

const createArea = async (overrides: Record<string, unknown> = {}) =>
    ServiceAreaModel.create({
        name: `Area ${randomBytes(3).toString("hex")}`,
        city: "Dhaka",
        description: "A valid service area description",
        isActive: true,
        ...overrides,
    });

const createRequest = async (
    options: {
        categoryId?: Types.ObjectId;
        areaId?: Types.ObjectId;
        operatorId?: Types.ObjectId | null;
        status?: string;
        paymentStatus?: string;
        assignmentHistory?: unknown[];
    } = {}
) => {
    const customerId = new Types.ObjectId();
    const categoryId = options.categoryId ?? new Types.ObjectId();
    const areaId = options.areaId ?? new Types.ObjectId();

    const request = await CollectionRequestModel.create({
        requestNumber: `ECO-AUD-${randomBytes(4)
            .toString("hex")
            .toUpperCase()}`,
        customerId,
        customerSnapshot: {
            name: "Audit Customer",
            email: "audit@example.com",
            phoneNumber: "01700000000",
        },
        items: [
            {
                categoryId,
                name: "Plastic",
                image: "https://example.com/plastic.jpg",
                pricePerKg: 10,
                acceptedWaste: ["Bottle"],
                estimatedWeight: 1,
                estimatedFee: 10,
            },
        ],
        pickupAddress: "12 Test Road, Dhaka",
        serviceAreaSnapshot: {
            areaId,
            name: "Test Area",
            city: "Dhaka",
        },
        preferredPickupDate: new Date(),
        preferredPickupTime: "08:00 AM - 10:00 AM",
        description: null,
        wasteImages: [],
        pickupInstructions: null,
        estimatedFee: 10,
        status: options.status ?? "REQUESTED",
        paymentStatus: options.paymentStatus ?? "UNPAID",
        operatorId: options.operatorId ?? null,
        assignmentHistory: options.assignmentHistory ?? [],
    });

    return { request, customerId, categoryId, areaId };
};

const createResponse = () => {
    const captured: {
        json?: { statusCode: number; body: unknown };
    } = {};

    let statusCode = 200;

    const res = {
        status(code: number) {
            statusCode = code;
            return res;
        },
        json(body: unknown) {
            captured.json = { statusCode, body };
            return res;
        },
    } as unknown as Response;

    return { res, captured };
};

const callDeleteCategory = async (id: string) => {
    const { res, captured } = createResponse();
    let nextError: unknown;

    await deleteWasteCategory(
        { params: { id } } as unknown as Request,
        res,
        ((error?: unknown) => {
            nextError = error;
        }) as NextFunction
    );

    return { captured, nextError };
};

const callPublicCategories = async () => {
    const { res, captured } = createResponse();

    await getActiveWasteCategories(
        {} as Request,
        res,
        (() => {}) as NextFunction
    );

    return captured;
};

const callPublicAreas = async () => {
    const { res, captured } = createResponse();

    await listActiveServiceAreas(
        {} as Request,
        res,
        (() => {}) as NextFunction
    );

    return captured;
};

const expectAppError = (statusCode: number) => (error: unknown) => {
    assert.ok(error instanceof AppError, `Expected AppError, got ${error}`);
    assert.equal(error.statusCode, statusCode);
    return true;
};

describe(
    "profile and Admin management protections",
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
            // Importing the Operator service also initializes the Better Auth
            // Mongo client; close it so the test process can exit.
            await disconnectAuthDB();
        });

        beforeEach(async () => {
            await Promise.all([
                CollectionRequestModel.deleteMany({}),
                OperatorUserModel.deleteMany({}),
                ServiceAreaModel.deleteMany({}),
                WasteCategoryModel.deleteMany({}),
            ]);
        });

        it("returns only the authenticated user's safe profile", async () => {
            const user = await createUser({ role: "customer" });

            const profile = await getUserProfile(user._id.toString());

            assert.equal(profile.id, user._id.toString());
            assert.equal(profile.email, user.email);
            assert.equal(profile.role, "customer");
            assert.equal(profile.isActive, true);
            assert.equal("password" in profile, false);
        });

        it("updates only editable fields on the authenticated user", async () => {
            const first = await createUser({
                image: "https://example.com/avatar.jpg",
            });
            const second = await createUser();

            const updated = await updateUserProfile(first._id.toString(), {
                name: "Updated Name",
                phoneNumber: "01800000000",
            });

            assert.equal(updated.name, "Updated Name");
            assert.equal(updated.phoneNumber, "01800000000");
            assert.equal(updated.email, first.email);
            assert.equal(updated.role, first.role);
            assert.equal(updated.image, first.image);

            const untouched = await OperatorUserModel.findById(
                second._id
            ).lean();

            assert.equal(untouched?.name, second.name);
            assert.equal(untouched?.phoneNumber, second.phoneNumber);
        });

        it("rejects email, role and image through profile updates", () => {
            for (const body of [
                { email: "other@example.com" },
                { role: "admin" },
                { image: "https://evil.example/avatar.jpg" },
                {},
                { name: "A" },
            ]) {
                assert.equal(updateProfileSchema.safeParse(body).success, false);
            }

            assert.equal(
                updateProfileSchema.safeParse({ name: "Valid Name" }).success,
                true
            );
        });

        it("rejects invalid or missing profile users", async () => {
            await assert.rejects(
                getUserProfile("not-an-id"),
                expectAppError(401)
            );

            await assert.rejects(
                updateUserProfile(new Types.ObjectId().toString(), {
                    name: "Valid Name",
                }),
                expectAppError(404)
            );
        });

        it("blocks deleting a category referenced by a request", async () => {
            const category = await createCategory();
            await createRequest({ categoryId: category._id });

            const result = await callDeleteCategory(
                category._id.toString()
            );

            assert.ok(result.nextError instanceof AppError);
            assert.equal(result.nextError.statusCode, 409);
            assert.ok(await WasteCategoryModel.findById(category._id));
        });

        it("deletes an unused category", async () => {
            const category = await createCategory();

            const result = await callDeleteCategory(
                category._id.toString()
            );

            assert.equal(result.captured.json?.statusCode, 200);
            assert.equal(
                await WasteCategoryModel.findById(category._id),
                null
            );
        });

        it("blocks deleting an Operator with assigned or historical requests", async () => {
            const operator = await createUser({ role: "operator" });

            await createRequest({ operatorId: operator._id });

            await assert.rejects(
                deleteOperator(operator._id.toString()),
                expectAppError(409)
            );

            assert.ok(await OperatorUserModel.findById(operator._id));

            await CollectionRequestModel.deleteMany({});

            const historicalOperator = await createUser({
                role: "operator",
            });

            await createRequest({
                operatorId: null,
                assignmentHistory: [
                    {
                        operatorId: historicalOperator._id,
                        operatorSnapshot: {
                            name: historicalOperator.name,
                            email: historicalOperator.email,
                            phoneNumber: historicalOperator.phoneNumber,
                        },
                        assignedBy: new Types.ObjectId(),
                        assignedAt: new Date(),
                        action: "ASSIGNED",
                        previousOperatorId: null,
                        previousOperatorSnapshot: null,
                        note: null,
                    },
                ],
            });

            await assert.rejects(
                deleteOperator(historicalOperator._id.toString()),
                expectAppError(409)
            );

            assert.ok(
                await OperatorUserModel.findById(historicalOperator._id)
            );
        });

        it("deletes an unused Operator", async () => {
            const operator = await createUser({ role: "operator" });

            await deleteOperator(operator._id.toString());

            assert.equal(
                await OperatorUserModel.findById(operator._id),
                null
            );
        });

        it("blocks deleting an area referenced by a request", async () => {
            const area = await createArea();
            await createRequest({ areaId: area._id });

            await assert.rejects(
                deleteServiceArea(area._id.toString()),
                expectAppError(409)
            );

            assert.ok(await ServiceAreaModel.findById(area._id));
        });

        it("deletes an unused area", async () => {
            const area = await createArea();

            await deleteServiceArea(area._id.toString());

            assert.equal(await ServiceAreaModel.findById(area._id), null);
        });

        it("only exposes active categories and areas publicly", async () => {
            const activeCategory = await createCategory();
            const inactiveCategory = await createCategory({
                isActive: false,
                name: `Inactive ${randomBytes(3).toString("hex")}`,
            });

            const categoryResponse = await callPublicCategories();
            const categories = (
                categoryResponse.json?.body as {
                    data: Array<{ _id: string }>;
                }
            ).data;

            assert.ok(
                categories.some(
                    (category) =>
                        category._id.toString() ===
                        activeCategory._id.toString()
                )
            );
            assert.equal(
                categories.some(
                    (category) =>
                        category._id.toString() ===
                        inactiveCategory._id.toString()
                ),
                false
            );

            const activeArea = await createArea();
            const inactiveArea = await createArea({
                isActive: false,
                name: `Inactive ${randomBytes(3).toString("hex")}`,
            });

            const areaResponse = await callPublicAreas();
            const areas = (
                areaResponse.json?.body as {
                    data: Array<{ id: string }>;
                }
            ).data;

            assert.ok(
                areas.some(
                    (area) =>
                        area.id === activeArea._id.toString()
                )
            );
            assert.equal(
                areas.some(
                    (area) =>
                        area.id === inactiveArea._id.toString()
                ),
                false
            );
        });

        it("never assigns an inactive Operator", async () => {
            const { request } = await createRequest();
            const inactiveOperator = await createUser({
                role: "operator",
                isActive: false,
            });

            await assert.rejects(
                approveCollectionRequest(
                    request._id.toString(),
                    new Types.ObjectId().toString(),
                    { operatorId: inactiveOperator._id.toString() }
                ),
                expectAppError(409)
            );

            const stored = await CollectionRequestModel.findById(
                request._id
            ).lean();

            assert.equal(stored?.status, "REQUESTED");
            assert.equal(stored?.operatorId, null);
        });
    }
);
