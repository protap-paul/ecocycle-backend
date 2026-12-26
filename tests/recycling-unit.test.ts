import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { Types } from "mongoose";

import AppError from "../src/utils/AppError.js";

import { buildValidatedRecyclingItems } from "../src/services/recycling.service.js";

import {
    listOperatorRecyclingQuerySchema,
    saveRecyclingRecordSchema,
} from "../src/validators/recycling.validator.js";

import type { CollectionRequest } from "../src/types/collection-request.js";

const categoryA = {
    categoryId: new Types.ObjectId(),
    name: "Plastic",
    actualWeight: 10,
};

const categoryB = {
    categoryId: new Types.ObjectId(),
    name: "Paper",
    actualWeight: 0,
};

const buildRequest = (
    items = [categoryA, categoryB]
): CollectionRequest =>
    ({
        items: items.map((item) => ({
            ...item,
            image: "https://example.com/item.jpg",
            pricePerKg: 10,
            acceptedWaste: [],
            estimatedWeight: 1,
            estimatedFee: 10,
            description: null,
            wasteImage: null,
        })),
    }) as unknown as CollectionRequest;

const expectAppError = (statusCode: number) => (error: unknown) => {
    assert.ok(error instanceof AppError, `Expected AppError, got ${error}`);
    assert.equal(error.statusCode, statusCode);
    return true;
};

describe("saveRecyclingRecordSchema", () => {
    const validItem = {
        categoryId: new Types.ObjectId().toString(),
        recyclableWeight: 6,
        nonRecyclableWeight: 4,
    };

    it("accepts valid items, zero weights and notes", () => {
        const result = saveRecyclingRecordSchema.safeParse({
            items: [
                validItem,
                {
                    categoryId: new Types.ObjectId().toString(),
                    recyclableWeight: 0,
                    nonRecyclableWeight: 0,
                },
            ],
            notes: "Sorted at the depot.",
        });

        assert.equal(result.success, true);
    });

    it("rejects every client-supplied server field", () => {
        for (const field of [
            "actualWeight",
            "requestId",
            "customerId",
            "operatorId",
            "processingStatus",
            "processedAt",
            "processedBy",
            "recycledWeight",
            "nonRecycledWeight",
            "totalActualWeight",
            "paymentStatus",
            "status",
            "amount",
        ]) {
            assert.equal(
                saveRecyclingRecordSchema.safeParse({
                    items: [validItem],
                    [field]: "injected",
                }).success,
                false,
                `${field} must be rejected`
            );
        }

        assert.equal(
            saveRecyclingRecordSchema.safeParse({
                items: [{ ...validItem, actualWeight: 10 }],
            }).success,
            false
        );
    });

    it("rejects negative, non-finite and over-precise weights", () => {
        for (const weight of [-1, Number.NaN, Infinity, 1.005]) {
            assert.equal(
                saveRecyclingRecordSchema.safeParse({
                    items: [
                        {
                            ...validItem,
                            recyclableWeight: weight,
                        },
                    ],
                }).success,
                false,
                `${weight} must be rejected`
            );
        }
    });

    it("rejects duplicate categories in one submission", () => {
        assert.equal(
            saveRecyclingRecordSchema.safeParse({
                items: [validItem, validItem],
            }).success,
            false
        );
    });

    it("rejects overly long notes", () => {
        assert.equal(
            saveRecyclingRecordSchema.safeParse({
                items: [validItem],
                notes: "x".repeat(1001),
            }).success,
            false
        );
    });
});

describe("listOperatorRecyclingQuerySchema", () => {
    it("applies safe defaults", () => {
        const result = listOperatorRecyclingQuerySchema.parse({});

        assert.equal(result.stage, "all");
        assert.equal(result.page, 1);
        assert.equal(result.limit, 10);
    });

    it("rejects unknown stages and oversized pages", () => {
        assert.equal(
            listOperatorRecyclingQuerySchema.safeParse({
                stage: "paid",
            }).success,
            false
        );
        assert.equal(
            listOperatorRecyclingQuerySchema.safeParse({
                limit: 51,
            }).success,
            false
        );
        assert.equal(
            listOperatorRecyclingQuerySchema.safeParse({
                page: 0,
            }).success,
            false
        );
    });
});

describe("buildValidatedRecyclingItems", () => {
    const request = buildRequest();

    it("builds server-side snapshots and totals", () => {
        const result = buildValidatedRecyclingItems(request, [
            {
                categoryId: categoryA.categoryId.toString(),
                recyclableWeight: 6,
                nonRecyclableWeight: 4,
            },
            {
                categoryId: categoryB.categoryId.toString(),
                recyclableWeight: 0,
                nonRecyclableWeight: 0,
            },
        ]);

        assert.equal(result.items.length, 2);
        assert.equal(result.items[0]?.name, "Plastic");
        assert.equal(result.items[0]?.actualWeight, 10);
        assert.equal(result.items[0]?.recyclableWeight, 6);
        assert.equal(result.items[0]?.nonRecyclableWeight, 4);
        assert.equal(result.items[0]?.processingStatus, "PENDING");
        assert.equal(result.recycledWeight, 6);
        assert.equal(result.nonRecycledWeight, 4);
        assert.equal(result.totalActualWeight, 10);
    });

    it("supports zero-weight categories", () => {
        const result = buildValidatedRecyclingItems(request, [
            {
                categoryId: categoryA.categoryId.toString(),
                recyclableWeight: 10,
                nonRecyclableWeight: 0,
            },
            {
                categoryId: categoryB.categoryId.toString(),
                recyclableWeight: 0,
                nonRecyclableWeight: 0,
            },
        ]);

        assert.equal(result.items[1]?.actualWeight, 0);
    });

    it("rejects missing, duplicate, unknown and mismatched categories", () => {
        const valid = {
            categoryId: categoryA.categoryId.toString(),
            recyclableWeight: 10,
            nonRecyclableWeight: 0,
        };

        assert.throws(
            () => buildValidatedRecyclingItems(request, [valid]),
            expectAppError(400)
        );

        assert.throws(
            () =>
                buildValidatedRecyclingItems(request, [
                    valid,
                    valid,
                ]),
            expectAppError(400)
        );

        assert.throws(
            () =>
                buildValidatedRecyclingItems(request, [
                    valid,
                    {
                        categoryId: new Types.ObjectId().toString(),
                        recyclableWeight: 0,
                        nonRecyclableWeight: 0,
                    },
                ]),
            expectAppError(400)
        );

        assert.throws(
            () =>
                buildValidatedRecyclingItems(request, [
                    {
                        ...valid,
                        nonRecyclableWeight: 1,
                    },
                    {
                        categoryId: categoryB.categoryId.toString(),
                        recyclableWeight: 0,
                        nonRecyclableWeight: 0,
                    },
                ]),
            expectAppError(400)
        );
    });

    it("rejects a request whose collection weights are missing", () => {
        const incompleteRequest = buildRequest([
            { ...categoryA, actualWeight: null },
            categoryB,
        ]);

        assert.throws(
            () =>
                buildValidatedRecyclingItems(incompleteRequest, [
                    {
                        categoryId: categoryA.categoryId.toString(),
                        recyclableWeight: 0,
                        nonRecyclableWeight: 0,
                    },
                    {
                        categoryId: categoryB.categoryId.toString(),
                        recyclableWeight: 0,
                        nonRecyclableWeight: 0,
                    },
                ]),
            expectAppError(409)
        );
    });
});
