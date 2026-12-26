import { createHash } from "node:crypto";

import { Types, type ClientSession } from "mongoose";

import {
    getCloudinaryConfig,
    getCloudinaryUploadUrl,
} from "../config/cloudinary.js";

import CollectionRequestModel from "../models/collection-request.model.js";
import OperatorUserModel from "../models/operator-user.model.js";
import UploadAssetModel from "../models/upload-asset.model.js";

import AppError from "../utils/AppError.js";

import {
    buildOperatorRequestFilter,
    type OperatorRequestScope,
} from "../utils/operator-request-scope.js";

import { sessionOptions } from "../utils/transaction.js";

import type { UploadPurpose } from "../types/upload.js";
import type { ValidatedImage } from "../utils/image-file.js";

const UPLOAD_TIMEOUT_MS = 20_000;

// Only safe display metadata leaves the backend.
export interface UploadedImage {
    url: string;
    width: number | null;
    height: number | null;
    format: string | null;
}

export type ImageUploader = (input: {
    image: ValidatedImage;
    folder: string;
}) => Promise<UploadedImage>;

export const CATEGORY_IMAGE_FOLDER = "ecocycle/categories";

export const getWasteImageFolder = (customerId: string): string =>
    `ecocycle/waste-images/${customerId}`;

export const getCollectionProofFolder = (requestId: string): string =>
    `ecocycle/collection-proofs/${requestId}`;

export const getProfileImageFolder = (userId: string): string =>
    `ecocycle/profile-images/${userId}`;

const parseOwnerId = (userId: string): Types.ObjectId => {
    if (!Types.ObjectId.isValid(userId)) {
        throw new AppError("Invalid user ID.", 401);
    }

    return new Types.ObjectId(userId);
};

export interface RecordUploadedAssetInput {
    url: string;
    ownerId: Types.ObjectId;
    purpose: UploadPurpose;
    requestId?: Types.ObjectId | null;
}

export type UploadAssetRecorder = (
    input: RecordUploadedAssetInput
) => Promise<void>;

// Every URL that EcoCycle may later accept is registered here with its owner.
export const recordUploadedAsset = async (
    input: RecordUploadedAssetInput
): Promise<void> => {
    await UploadAssetModel.updateOne(
        { url: input.url },
        {
            $setOnInsert: {
                url: input.url,
                ownerId: input.ownerId,
                purpose: input.purpose,
                requestId: input.requestId ?? null,
                consumedBy: null,
                consumedAt: null,
            },
        },
        { upsert: true }
    );
};

export const assertUploadedAsset = async (input: {
    url: string;
    ownerId: Types.ObjectId;
    purpose: UploadPurpose;
}): Promise<void> => {
    const asset = await UploadAssetModel.findOne({
        url: input.url,
        ownerId: input.ownerId,
        purpose: input.purpose,
    }).lean();

    if (!asset) {
        throw new AppError(
            "Upload the image through EcoCycle before using it.",
            400
        );
    }
};

/**
 * Atomically attaches a registered asset to one request/collection.
 * Another owner or another record can never reuse it.
 */
export const consumeUploadedAsset = async (input: {
    url: string;
    ownerId: Types.ObjectId;
    purpose: UploadPurpose;
    consumedBy: string;
    requestId?: Types.ObjectId | null;
    session?: ClientSession | null;
}): Promise<void> => {
    const session = input.session ?? null;

    const asset = await UploadAssetModel.findOne(
        {
            url: input.url,
            ownerId: input.ownerId,
            purpose: input.purpose,
            ...(input.requestId ? { requestId: input.requestId } : {}),
        },
        null,
        sessionOptions(session)
    ).lean();

    if (!asset) {
        throw new AppError(
            "Upload the image through EcoCycle before using it.",
            400
        );
    }

    if (asset.consumedBy && asset.consumedBy !== input.consumedBy) {
        throw new AppError(
            "This image has already been used for another record.",
            400
        );
    }

    const consumed = await UploadAssetModel.findOneAndUpdate(
        {
            _id: asset._id,
            $or: [
                { consumedBy: null },
                { consumedBy: input.consumedBy },
            ],
        },
        {
            $set: {
                consumedBy: input.consumedBy,
                consumedAt: new Date(),
            },
        },
        { new: true, ...sessionOptions(session) }
    ).lean();

    if (!consumed) {
        throw new AppError(
            "This image has already been used for another record.",
            400
        );
    }
};

// Cloudinary signs every non-file parameter, sorted alphabetically, with the
// API secret appended. The secret never leaves this process.
export const buildCloudinarySignature = (
    params: Record<string, string>,
    apiSecret: string
): string =>
    createHash("sha1")
        .update(
            `${Object.keys(params)
                .sort()
                .map((key) => `${key}=${params[key]}`)
                .join("&")}${apiSecret}`
        )
        .digest("hex");

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

const isTimeoutError = (error: unknown): boolean =>
    error instanceof DOMException &&
    (error.name === "TimeoutError" || error.name === "AbortError");

export const uploadImageToCloudinary = async (
    input: { image: ValidatedImage; folder: string },
    fetchImpl: typeof fetch = fetch
): Promise<UploadedImage> => {
    const config = getCloudinaryConfig();

    const timestamp = String(Math.floor(Date.now() / 1000));

    const signature = buildCloudinarySignature(
        { folder: input.folder, timestamp },
        config.apiSecret
    );

    const formData = new FormData();

    formData.append(
        "file",
        `data:${input.image.mimeType};base64,${input.image.buffer.toString(
            "base64"
        )}`
    );
    formData.append("api_key", config.apiKey);
    formData.append("timestamp", timestamp);
    formData.append("folder", input.folder);
    formData.append("signature", signature);

    let response: Response;

    try {
        response = await fetchImpl(
            getCloudinaryUploadUrl(config.cloudName),
            {
                method: "POST",
                body: formData,
                signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
            }
        );
    } catch (error) {
        if (isTimeoutError(error)) {
            throw new AppError(
                "Image upload timed out. Please try again.",
                504
            );
        }

        throw new AppError(
            "Unable to reach the image service. Please try again.",
            502
        );
    }

    if (response.status === 429) {
        throw new AppError(
            "Image upload is busy right now. Please try again in a moment.",
            429
        );
    }

    if (!response.ok) {
        throw new AppError(
            "Image upload failed. Please try again.",
            502
        );
    }

    let payload: unknown;

    try {
        payload = await response.json();
    } catch {
        throw new AppError(
            "The image service returned an invalid response.",
            502
        );
    }

    if (!isRecord(payload) || typeof payload.secure_url !== "string") {
        throw new AppError(
            "The image service returned an invalid response.",
            502
        );
    }

    let url: URL;

    try {
        url = new URL(payload.secure_url);
    } catch {
        throw new AppError(
            "The image service returned an invalid URL.",
            502
        );
    }

    // Never trust an arbitrary URL returned by an external service.
    if (
        url.protocol !== "https:" ||
        url.hostname !== "res.cloudinary.com" ||
        !url.pathname.startsWith(`/${config.cloudName}/`)
    ) {
        throw new AppError(
            "The image service returned an invalid URL.",
            502
        );
    }

    return {
        url: url.toString(),
        width:
            typeof payload.width === "number" ? payload.width : null,
        height:
            typeof payload.height === "number" ? payload.height : null,
        format:
            typeof payload.format === "string"
                ? payload.format
                : null,
    };
};

export const uploadCategoryImage = async (
    adminId: string,
    image: ValidatedImage,
    uploader: ImageUploader = uploadImageToCloudinary,
    recorder: UploadAssetRecorder = recordUploadedAsset
): Promise<UploadedImage> => {
    const ownerId = parseOwnerId(adminId);

    const uploaded = await uploader({
        image,
        folder: CATEGORY_IMAGE_FOLDER,
    });

    await recorder({ url: uploaded.url, ownerId, purpose: "CATEGORY" });

    return uploaded;
};

export const uploadWasteImage = async (
    customerId: string,
    image: ValidatedImage,
    uploader: ImageUploader = uploadImageToCloudinary,
    recorder: UploadAssetRecorder = recordUploadedAsset
): Promise<UploadedImage> => {
    const ownerId = parseOwnerId(customerId);

    const uploaded = await uploader({
        image,
        folder: getWasteImageFolder(customerId),
    });

    await recorder({ url: uploaded.url, ownerId, purpose: "WASTE" });

    return uploaded;
};

// Ownership is checked before the image is sent anywhere.
export const uploadCollectionProof = async (
    scope: OperatorRequestScope,
    image: ValidatedImage,
    uploader: ImageUploader = uploadImageToCloudinary,
    recorder: UploadAssetRecorder = recordUploadedAsset
): Promise<UploadedImage> => {
    const request = await CollectionRequestModel.findOne(
        buildOperatorRequestFilter(scope),
        { _id: 1 }
    ).lean();

    if (!request) {
        throw new AppError("Collection request not found.", 404);
    }

    const uploaded = await uploader({
        image,
        folder: getCollectionProofFolder(scope.requestId.toString()),
    });

    await recorder({
        url: uploaded.url,
        ownerId: scope.operatorId,
        purpose: "COLLECTION_PROOF",
        requestId: scope.requestId,
    });

    return uploaded;
};

// The user id always comes from the verified JWT; another user's profile can
// never be targeted.
export const uploadProfileImage = async (
    userId: string,
    image: ValidatedImage,
    uploader: ImageUploader = uploadImageToCloudinary,
    recorder: UploadAssetRecorder = recordUploadedAsset
): Promise<UploadedImage> => {
    const userObjectId = parseOwnerId(userId);

    const user = await OperatorUserModel.findOne(
        { _id: userObjectId },
        { _id: 1 }
    ).lean();

    if (!user) {
        throw new AppError("User not found.", 404);
    }

    const uploaded = await uploader({
        image,
        folder: getProfileImageFolder(userId),
    });

    // Only the authenticated user's own document is updated, and only the
    // image field changes.
    await OperatorUserModel.updateOne(
        { _id: userObjectId },
        { $set: { image: uploaded.url } }
    );

    await recorder({
        url: uploaded.url,
        ownerId: userObjectId,
        purpose: "PROFILE",
    });

    return uploaded;
};
