import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { Types } from "mongoose";

import AppError from "../src/utils/AppError.js";

import {
    MAX_IMAGE_UPLOAD_BYTES,
    detectImageMimeType,
    validateImageBuffer,
} from "../src/utils/image-file.js";

import {
    buildCloudinarySignature,
    uploadCategoryImage,
    uploadImageToCloudinary,
    uploadWasteImage,
    type ImageUploader,
    type RecordUploadedAssetInput,
} from "../src/services/upload.service.js";

const CLOUD_NAME = "test-cloud";
const API_KEY = "test-key";
const API_SECRET = "test-secret";

process.env.CLOUDINARY_CLOUD_NAME = CLOUD_NAME;
process.env.CLOUDINARY_API_KEY = API_KEY;
process.env.CLOUDINARY_API_SECRET = API_SECRET;

const jpegBuffer = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
]);

const pngBuffer = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from([0x00, 0x00, 0x00, 0x0d]),
]);

const webpBuffer = Buffer.concat([
    Buffer.from("RIFF"),
    Buffer.from([0x24, 0x00, 0x00, 0x00]),
    Buffer.from("WEBP"),
    Buffer.from([0x56, 0x50, 0x38, 0x20]),
]);

const jsonResponse = (payload: unknown, status = 200): Response =>
    new Response(JSON.stringify(payload), {
        status,
        headers: { "Content-Type": "application/json" },
    });

type FetchCall = { url: string; init: RequestInit | undefined };

const createFetchStub = (
    impl: (url: string, init: RequestInit | undefined) => Promise<Response>
) => {
    const calls: FetchCall[] = [];

    const fetchImpl = (async (
        input: string | URL | Request,
        init?: RequestInit
    ) => {
        const url =
            typeof input === "string"
                ? input
                : input instanceof URL
                  ? input.toString()
                  : input.url;

        calls.push({ url, init });

        return impl(url, init);
    }) as typeof fetch;

    return { fetchImpl, calls };
};

const expectAppError = (statusCode: number) => (error: unknown) => {
    assert.ok(error instanceof AppError, `Expected AppError, got ${error}`);
    assert.equal(error.statusCode, statusCode);
    return true;
};

const validCloudinaryResponse = {
    secure_url: `https://res.cloudinary.com/${CLOUD_NAME}/image/upload/v1/sample.jpg`,
    width: 640,
    height: 480,
    format: "jpg",
    public_id: "ecocycle/categories/sample",
};

describe("image file validation", () => {
    it("detects JPEG, PNG and WebP from content", () => {
        assert.equal(detectImageMimeType(jpegBuffer), "image/jpeg");
        assert.equal(detectImageMimeType(pngBuffer), "image/png");
        assert.equal(detectImageMimeType(webpBuffer), "image/webp");
    });

    it("rejects unknown, empty and mismatched content", () => {
        assert.equal(
            detectImageMimeType(Buffer.from("not an image")),
            null
        );

        assert.throws(
            () => validateImageBuffer(Buffer.alloc(0), "image/png"),
            expectAppError(400)
        );

        assert.throws(
            () => validateImageBuffer("string", "image/png"),
            expectAppError(400)
        );

        assert.throws(
            () => validateImageBuffer(pngBuffer, "image/jpeg"),
            expectAppError(400)
        );

        assert.throws(
            () =>
                validateImageBuffer(
                    Buffer.from("GIF89a"),
                    "image/gif"
                ),
            expectAppError(400)
        );
    });

    it("rejects oversized images", () => {
        const oversized = Buffer.alloc(MAX_IMAGE_UPLOAD_BYTES + 1);
        oversized[0] = 0xff;
        oversized[1] = 0xd8;
        oversized[2] = 0xff;

        assert.throws(
            () => validateImageBuffer(oversized, "image/jpeg"),
            expectAppError(413)
        );
    });

    it("returns the detected type and extension", () => {
        const image = validateImageBuffer(pngBuffer, "image/png");

        assert.equal(image.mimeType, "image/png");
        assert.equal(image.extension, "png");
    });
});

describe("Cloudinary upload", () => {
    const image = validateImageBuffer(jpegBuffer, "image/jpeg");

    it("builds a deterministic, order-independent signature", () => {
        const first = buildCloudinarySignature(
            { folder: "ecocycle/categories", timestamp: "123" },
            API_SECRET
        );
        const second = buildCloudinarySignature(
            { timestamp: "123", folder: "ecocycle/categories" },
            API_SECRET
        );

        assert.equal(first, second);
        assert.match(first, /^[0-9a-f]{40}$/);
        assert.notEqual(
            first,
            buildCloudinarySignature(
                { folder: "ecocycle/categories", timestamp: "123" },
                "other-secret"
            )
        );
    });

    it("signs and sends the upload without exposing the secret", async () => {
        const { fetchImpl, calls } = createFetchStub(async () =>
            jsonResponse(validCloudinaryResponse)
        );

        const result = await uploadImageToCloudinary(
            { image, folder: "ecocycle/categories" },
            fetchImpl
        );

        assert.deepEqual(result, {
            url: validCloudinaryResponse.secure_url,
            width: 640,
            height: 480,
            format: "jpg",
        });

        assert.equal(
            JSON.stringify(result).includes(API_SECRET),
            false
        );

        const call = calls[0];
        assert.ok(call);
        assert.equal(
            call.url,
            `https://api.cloudinary.com/v1_1/${CLOUD_NAME}/image/upload`
        );

        const form = call.init?.body as FormData;
        const timestamp = String(form.get("timestamp"));

        assert.equal(form.get("api_key"), API_KEY);
        assert.equal(form.get("folder"), "ecocycle/categories");
        assert.equal(
            form.get("signature"),
            buildCloudinarySignature(
                { folder: "ecocycle/categories", timestamp },
                API_SECRET
            )
        );
        assert.equal(
            String(form.get("file")).startsWith(
                "data:image/jpeg;base64,"
            ),
            true
        );
    });

    it("rejects untrusted provider URLs", async () => {
        for (const secureUrl of [
            "https://evil.example/image.jpg",
            "http://res.cloudinary.com/test-cloud/image.jpg",
            "https://res.cloudinary.com/another-cloud/image.jpg",
        ]) {
            const { fetchImpl } = createFetchStub(async () =>
                jsonResponse({ ...validCloudinaryResponse, secure_url: secureUrl })
            );

            await assert.rejects(
                uploadImageToCloudinary(
                    { image, folder: "ecocycle/categories" },
                    fetchImpl
                ),
                expectAppError(502)
            );
        }
    });

    it("maps provider failures safely", async () => {
        const rateLimited = createFetchStub(async () =>
            jsonResponse({}, 429)
        );

        await assert.rejects(
            uploadImageToCloudinary(
                { image, folder: "ecocycle/categories" },
                rateLimited.fetchImpl
            ),
            expectAppError(429)
        );

        const providerError = createFetchStub(async () =>
            jsonResponse({ error: { message: "invalid credentials" } }, 401)
        );

        await assert.rejects(
            uploadImageToCloudinary(
                { image, folder: "ecocycle/categories" },
                providerError.fetchImpl
            ),
            (error: unknown) => {
                assert.ok(error instanceof AppError);
                assert.equal(error.statusCode, 502);
                assert.equal(error.message.includes(API_SECRET), false);
                assert.equal(
                    error.message.includes("invalid credentials"),
                    false
                );
                return true;
            }
        );

        const timeout = createFetchStub(async () => {
            throw new DOMException("timed out", "TimeoutError");
        });

        await assert.rejects(
            uploadImageToCloudinary(
                { image, folder: "ecocycle/categories" },
                timeout.fetchImpl
            ),
            expectAppError(504)
        );

        const malformed = createFetchStub(
            async () => new Response("<html>oops</html>", { status: 200 })
        );

        await assert.rejects(
            uploadImageToCloudinary(
                { image, folder: "ecocycle/categories" },
                malformed.fetchImpl
            ),
            expectAppError(502)
        );
    });

    it("fails safely when Cloudinary is not configured", async () => {
        const original = process.env.CLOUDINARY_API_KEY;
        delete process.env.CLOUDINARY_API_KEY;

        try {
            const { fetchImpl, calls } = createFetchStub(async () => {
                throw new Error("fetch must not be called");
            });

            await assert.rejects(
                uploadImageToCloudinary(
                    { image, folder: "ecocycle/categories" },
                    fetchImpl
                ),
                expectAppError(503)
            );

            assert.equal(calls.length, 0);
        } finally {
            process.env.CLOUDINARY_API_KEY = original ?? API_KEY;
        }
    });
});

describe("upload folder scoping", () => {
    const image = validateImageBuffer(pngBuffer, "image/png");

    const noopRecorder = async () => {};

    it("separates category images and records the Admin owner", async () => {
        const adminId = new Types.ObjectId().toString();
        let folder = "";
        let recorded: RecordUploadedAssetInput | null = null;

        const uploader: ImageUploader = async (input) => {
            folder = input.folder;
            return { url: "https://res.cloudinary.com/test-cloud/x.jpg", width: null, height: null, format: null };
        };

        await uploadCategoryImage(adminId, image, uploader, async (input) => {
            recorded = input;
        });

        assert.equal(folder, "ecocycle/categories");
        assert.equal(recorded?.ownerId.toString(), adminId);
        assert.equal(recorded?.purpose, "CATEGORY");
    });

    it("scopes customer waste images to the JWT customer", async () => {
        const customerId = new Types.ObjectId().toString();
        let folder = "";
        let recorded: RecordUploadedAssetInput | null = null;

        const uploader: ImageUploader = async (input) => {
            folder = input.folder;
            return { url: "https://res.cloudinary.com/test-cloud/x.jpg", width: null, height: null, format: null };
        };

        await uploadWasteImage(customerId, image, uploader, async (input) => {
            recorded = input;
        });

        assert.equal(folder, `ecocycle/waste-images/${customerId}`);
        assert.equal(recorded?.ownerId.toString(), customerId);
        assert.equal(recorded?.purpose, "WASTE");

        await assert.rejects(
            uploadWasteImage("not-an-id", image, uploader, noopRecorder),
            expectAppError(401)
        );
    });
});
