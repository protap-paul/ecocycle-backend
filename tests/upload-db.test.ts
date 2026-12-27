import "dotenv/config";

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";

import mongoose, { Types } from "mongoose";

import type { NextFunction, Request, Response } from "express";

import CollectionRequestModel from "../src/models/collection-request.model.js";
import OperatorUserModel from "../src/models/operator-user.model.js";
import UploadAssetModel from "../src/models/upload-asset.model.js";
import WasteCategoryModel from "../src/models/waste-category.model.js";

import AppError from "../src/utils/AppError.js";

import {
    assertUploadedAsset,
    consumeUploadedAsset,
    recordUploadedAsset,
    uploadCollectionProof,
    uploadProfileImage,
    type ImageUploader,
} from "../src/services/upload.service.js";

import {
    createWasteCategory,
    updateWasteCategory,
} from "../src/controllers/admin-waste-category.controller.js";

import { validateImageBuffer } from "../src/utils/image-file.js";

const TEST_DB_NAME = "ecocycle_payment_test";

const MONGODB_URI = process.env.MONGODB_URI;

const shouldRun =
    process.env.RUN_PAYMENT_DB_TESTS === "1" && Boolean(MONGODB_URI);

const pngBuffer = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from([0x00, 0x00, 0x00, 0x0d]),
]);

const image = validateImageBuffer(pngBuffer, "image/png");

const createUploader = () => {
    const folders: string[] = [];

    const uploader: ImageUploader = async (input) => {
        folders.push(input.folder);

        return {
            url: `https://res.cloudinary.com/test-cloud/${input.folder}/image.png`,
            width: 10,
            height: 10,
            format: "png",
        };
    };

    return { uploader, folders };
};

const createRequest = async () => {
    const operatorId = new Types.ObjectId();

    const request = await CollectionRequestModel.create({
        requestNumber: `ECO-UP-${randomBytes(4)
            .toString("hex")
            .toUpperCase()}`,
        customerId: new Types.ObjectId(),
        customerSnapshot: {
            name: "Upload Customer",
            email: "upload@example.com",
            phoneNumber: "01700000000",
        },
        items: [
            {
                categoryId: new Types.ObjectId(),
                name: "Plastic",
                image: "https://example.com/plastic.jpg",
                pricePerKg: 10,
                acceptedWaste: ["Bottle"],
                estimatedWeight: 1,
                estimatedFee: 10,
                actualWeight: 1,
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
        estimatedFee: 10,
        status: "PAID",
        paymentStatus: "PAID",
        operatorId,
        operatorSnapshot: {
            name: "Upload Operator",
            email: "operator@example.com",
            phoneNumber: "01800000000",
        },
    });

    return { request, operatorId };
};

const createUser = async () =>
    OperatorUserModel.create({
        name: "Upload User",
        email: `user-${randomBytes(4).toString("hex")}@example.com`,
        role: "customer",
        image: null,
    });

const expectAppError = (statusCode: number) => (error: unknown) => {
    assert.ok(error instanceof AppError, `Expected AppError, got ${error}`);
    assert.equal(error.statusCode, statusCode);
    return true;
};

describe(
    "upload ownership with MongoDB",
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
                OperatorUserModel.deleteMany({}),
                UploadAssetModel.deleteMany({}),
                WasteCategoryModel.deleteMany({}),
            ]);
        });

        it("allows only the assigned Operator to upload collection proof", async () => {
            const { request, operatorId } = await createRequest();
            const { uploader, folders } = createUploader();

            await uploadCollectionProof(
                { operatorId, requestId: request._id },
                image,
                uploader
            );

            assert.deepEqual(folders, [
                `ecocycle/collection-proofs/${request._id.toString()}`,
            ]);

            const other = createUploader();

            await assert.rejects(
                uploadCollectionProof(
                    {
                        operatorId: new Types.ObjectId(),
                        requestId: request._id,
                    },
                    image,
                    other.uploader
                ),
                expectAppError(404)
            );

            assert.equal(other.folders.length, 0);
        });

        it("updates only the authenticated user's profile image", async () => {
            const first = await createUser();
            const second = await createUser();
            const { uploader, folders } = createUploader();

            const result = await uploadProfileImage(
                first._id.toString(),
                image,
                uploader
            );

            assert.deepEqual(folders, [
                `ecocycle/profile-images/${first._id.toString()}`,
            ]);

            const asset = await UploadAssetModel.findOne({
                url: result.url,
            }).lean();

            assert.ok(asset);
            assert.equal(
                asset.ownerId.toString(),
                first._id.toString()
            );
            assert.equal(asset.purpose, "PROFILE");

            const updatedFirst = await OperatorUserModel.findById(
                first._id
            ).lean();
            const untouchedSecond = await OperatorUserModel.findById(
                second._id
            ).lean();

            assert.equal(updatedFirst?.image, result.url);
            assert.equal(untouchedSecond?.image, null);
        });

        it("rejects invalid or missing profile users before uploading", async () => {
            const { uploader, folders } = createUploader();

            await assert.rejects(
                uploadProfileImage("not-an-id", image, uploader),
                expectAppError(401)
            );

            await assert.rejects(
                uploadProfileImage(
                    new Types.ObjectId().toString(),
                    image,
                    uploader
                ),
                expectAppError(404)
            );

            assert.equal(folders.length, 0);
        });

        it("rejects cross-user and cross-request asset reuse", async () => {
            const ownerA = new Types.ObjectId();
            const ownerB = new Types.ObjectId();
            const url =
                "https://res.cloudinary.com/test-cloud/image/upload/v1/asset.jpg";

            await recordUploadedAsset({
                url,
                ownerId: ownerA,
                purpose: "WASTE",
            });

            await assert.rejects(
                consumeUploadedAsset({
                    url,
                    ownerId: ownerB,
                    purpose: "WASTE",
                    consumedBy: "request:1",
                }),
                expectAppError(400)
            );

            await consumeUploadedAsset({
                url,
                ownerId: ownerA,
                purpose: "WASTE",
                consumedBy: "request:1",
            });

            // Idempotent retry for the same request.
            await consumeUploadedAsset({
                url,
                ownerId: ownerA,
                purpose: "WASTE",
                consumedBy: "request:1",
            });

            // The same asset cannot be attached to a second request.
            await assert.rejects(
                consumeUploadedAsset({
                    url,
                    ownerId: ownerA,
                    purpose: "WASTE",
                    consumedBy: "request:2",
                }),
                expectAppError(400)
            );
        });

        it("binds collection proof assets to one request", async () => {
            const { request, operatorId } = await createRequest();
            const url =
                "https://res.cloudinary.com/test-cloud/image/upload/v1/proof.jpg";

            await recordUploadedAsset({
                url,
                ownerId: operatorId,
                purpose: "COLLECTION_PROOF",
                requestId: request._id,
            });

            await assert.rejects(
                consumeUploadedAsset({
                    url,
                    ownerId: operatorId,
                    purpose: "COLLECTION_PROOF",
                    requestId: new Types.ObjectId(),
                    consumedBy: "proof:other",
                }),
                expectAppError(400)
            );

            await consumeUploadedAsset({
                url,
                ownerId: operatorId,
                purpose: "COLLECTION_PROOF",
                requestId: request._id,
                consumedBy: "proof:own",
            });
        });

        it("checks category asset ownership", async () => {
            const ownerA = new Types.ObjectId();
            const ownerB = new Types.ObjectId();
            const url =
                "https://res.cloudinary.com/test-cloud/image/upload/v1/cat.jpg";

            await recordUploadedAsset({
                url,
                ownerId: ownerA,
                purpose: "CATEGORY",
            });

            await assertUploadedAsset({
                url,
                ownerId: ownerA,
                purpose: "CATEGORY",
            });

            await assert.rejects(
                assertUploadedAsset({
                    url,
                    ownerId: ownerB,
                    purpose: "CATEGORY",
                }),
                expectAppError(400)
            );
        });

        it("requires Admin-uploaded images for category create and replacement", async () => {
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

            const adminId = new Types.ObjectId();
            const otherAdminId = new Types.ObjectId();

            const imageUrl =
                "https://res.cloudinary.com/test-cloud/image/upload/v1/category.jpg";
            const otherUrl =
                "https://res.cloudinary.com/test-cloud/image/upload/v1/other.jpg";
            const adminUrl =
                "https://res.cloudinary.com/test-cloud/image/upload/v1/admin.jpg";

            const baseBody = {
                name: "Plastic",
                description: "Plastic waste materials",
                image: imageUrl,
                acceptedWaste: ["Bottle"],
                pricePerKg: 10,
                isActive: true,
            };

            const callCreate = async (body: Record<string, unknown>) => {
                const { res, captured } = createResponse();
                let nextError: unknown;

                await createWasteCategory(
                    {
                        user: { id: adminId.toString(), role: "admin" },
                        body,
                    } as unknown as Request,
                    res,
                    ((error?: unknown) => {
                        nextError = error;
                    }) as NextFunction
                );

                return { captured, nextError };
            };

            const callUpdate = async (
                id: string,
                body: Record<string, unknown>
            ) => {
                const { res, captured } = createResponse();
                let nextError: unknown;

                await updateWasteCategory(
                    {
                        user: { id: adminId.toString(), role: "admin" },
                        params: { id },
                        body,
                    } as unknown as Request,
                    res,
                    ((error?: unknown) => {
                        nextError = error;
                    }) as NextFunction
                );

                return { captured, nextError };
            };

            const unregistered = await callCreate(baseBody);

            assert.ok(unregistered.nextError instanceof AppError);
            assert.equal(unregistered.nextError.statusCode, 400);
            assert.equal(await WasteCategoryModel.countDocuments({}), 0);

            await recordUploadedAsset({
                url: imageUrl,
                ownerId: adminId,
                purpose: "CATEGORY",
            });

            const created = await callCreate(baseBody);

            assert.equal(created.captured.json?.statusCode, 201);

            const category = await WasteCategoryModel.findOne({}).lean();

            assert.ok(category);
            assert.equal(category.image, imageUrl);

            const preserved = await callUpdate(category._id.toString(), {
                name: "Updated Plastic",
            });

            assert.equal(preserved.captured.json?.statusCode, 200);
            assert.equal(
                (await WasteCategoryModel.findById(category._id).lean())
                    ?.image,
                imageUrl
            );

            const unregisteredReplacement = await callUpdate(
                category._id.toString(),
                { image: otherUrl }
            );

            assert.ok(unregisteredReplacement.nextError instanceof AppError);
            assert.equal(
                unregisteredReplacement.nextError.statusCode,
                400
            );

            await recordUploadedAsset({
                url: otherUrl,
                ownerId: otherAdminId,
                purpose: "CATEGORY",
            });

            const otherAdminAsset = await callUpdate(
                category._id.toString(),
                { image: otherUrl }
            );

            assert.ok(otherAdminAsset.nextError instanceof AppError);
            assert.equal(otherAdminAsset.nextError.statusCode, 400);

            await recordUploadedAsset({
                url: adminUrl,
                ownerId: adminId,
                purpose: "CATEGORY",
            });

            const replaced = await callUpdate(category._id.toString(), {
                image: adminUrl,
            });

            assert.equal(replaced.captured.json?.statusCode, 200);
            assert.equal(
                (await WasteCategoryModel.findById(category._id).lean())
                    ?.image,
                adminUrl
            );
        });
    }
);
