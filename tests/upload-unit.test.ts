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
    uploadCategoryImage,
    uploadImageToImgBb,
    uploadWasteImage,
    type ImageUploader,
    type RecordUploadedAssetInput,
} from "../src/services/upload.service.js";

const API_KEY = "test-imgbb-api-key";

process.env.IMGBB_API_KEY = API_KEY;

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

const validImgBbResponse = {
    data: {
        id: "2ndCYJK",
        title: "categories",
        url_viewer: "https://ibb.co/2ndCYJK",
        url: "https://i.ibb.co/w04Prt6/categories.jpg",
        display_url: "https://i.ibb.co/98W13PY/categories.jpg",
        width: "640",
        height: "480",
        size: "42",
        time: "1552042565",
        expiration: "0",
        image: {
            filename: "categories.jpg",
            name: "categories",
            mime: "image/jpeg",
            extension: "jpg",
            url: "https://i.ibb.co/w04Prt6/categories.jpg",
        },
        delete_url: "https://ibb.co/2ndCYJK/secret-delete-token",
    },
    success: true,
    status: 200,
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

describe("ImgBB upload", () => {
    const image = validateImageBuffer(jpegBuffer, "image/jpeg");

    it("uploads multipart/form-data to the official endpoint and normalizes the response", async () => {
        const { fetchImpl, calls } = createFetchStub(async () =>
            jsonResponse(validImgBbResponse)
        );

        const result = await uploadImageToImgBb(
            { image, folder: "ecocycle/categories" },
            fetchImpl
        );

        assert.deepEqual(result, {
            url: validImgBbResponse.data.url,
            width: 640,
            height: 480,
            format: "jpg",
        });

        // Never expose the delete URL or API key to callers.
        assert.equal(
            JSON.stringify(result).includes("secret-delete-token"),
            false
        );
        assert.equal(JSON.stringify(result).includes(API_KEY), false);

        const call = calls[0];
        assert.ok(call);
        assert.equal(call.init?.method, "POST");
        assert.equal(
            call.url,
            `https://api.imgbb.com/1/upload?key=${encodeURIComponent(API_KEY)}`
        );

        const form = call.init?.body as FormData;
        const file = form.get("image");

        assert.ok(file instanceof File);
        assert.equal(file.type, "image/jpeg");
        assert.equal(file.name, "categories.jpg");
        assert.equal(
            Buffer.compare(Buffer.from(await file.arrayBuffer()), jpegBuffer),
            0
        );
        assert.equal(form.get("name"), "categories.jpg");
        assert.equal(form.get("key"), null);
    });

    it("rejects untrusted provider URLs", async () => {
        for (const url of [
            "https://evil.example/image.jpg",
            "http://i.ibb.co/w04Prt6/image.jpg",
            "https://ibb.co/2ndCYJK",
            "https://i.ibb.co.evil.example/image.jpg",
        ]) {
            const { fetchImpl } = createFetchStub(async () =>
                jsonResponse({
                    ...validImgBbResponse,
                    data: { ...validImgBbResponse.data, url },
                })
            );

            await assert.rejects(
                uploadImageToImgBb(
                    { image, folder: "ecocycle/categories" },
                    fetchImpl
                ),
                expectAppError(502)
            );
        }
    });

    it("maps provider failures safely without leaking credentials or provider errors", async () => {
        const rateLimited = createFetchStub(async () =>
            jsonResponse({ status: 429, error: { message: "rate limit" } }, 429)
        );

        await assert.rejects(
            uploadImageToImgBb(
                { image, folder: "ecocycle/categories" },
                rateLimited.fetchImpl
            ),
            expectAppError(429)
        );

        const providerError = createFetchStub(async () =>
            jsonResponse(
                { status: 400, error: { code: 100, message: "invalid api key" } },
                400
            )
        );

        await assert.rejects(
            uploadImageToImgBb(
                { image, folder: "ecocycle/categories" },
                providerError.fetchImpl
            ),
            (error: unknown) => {
                assert.ok(error instanceof AppError);
                assert.equal(error.statusCode, 502);
                assert.equal(error.message.includes(API_KEY), false);
                assert.equal(error.message.includes("invalid api key"), false);
                return true;
            }
        );

        const successFalse = createFetchStub(async () =>
            jsonResponse({ success: false, status: 200, error: { message: "bad" } })
        );

        await assert.rejects(
            uploadImageToImgBb(
                { image, folder: "ecocycle/categories" },
                successFalse.fetchImpl
            ),
            expectAppError(502)
        );

        const timeout = createFetchStub(async () => {
            throw new DOMException("timed out", "TimeoutError");
        });

        await assert.rejects(
            uploadImageToImgBb(
                { image, folder: "ecocycle/categories" },
                timeout.fetchImpl
            ),
            expectAppError(504)
        );

        const networkFailure = createFetchStub(async () => {
            throw new Error("ECONNREFUSED");
        });

        await assert.rejects(
            uploadImageToImgBb(
                { image, folder: "ecocycle/categories" },
                networkFailure.fetchImpl
            ),
            expectAppError(502)
        );

        const malformed = createFetchStub(
            async () => new Response("<html>oops</html>", { status: 200 })
        );

        await assert.rejects(
            uploadImageToImgBb(
                { image, folder: "ecocycle/categories" },
                malformed.fetchImpl
            ),
            expectAppError(502)
        );
    });

    it("fails safely when IMGBB_API_KEY is missing or invalid timeout is set", async () => {
        const originalKey = process.env.IMGBB_API_KEY;
        const originalTimeout = process.env.IMGBB_TIMEOUT_MS;
        delete process.env.IMGBB_API_KEY;
        delete process.env.IMGBB_TIMEOUT_MS;

        try {
            const { fetchImpl, calls } = createFetchStub(async () => {
                throw new Error("fetch must not be called");
            });

            await assert.rejects(
                uploadImageToImgBb(
                    { image, folder: "ecocycle/categories" },
                    fetchImpl
                ),
                expectAppError(503)
            );

            assert.equal(calls.length, 0);

            process.env.IMGBB_API_KEY = API_KEY;
            process.env.IMGBB_TIMEOUT_MS = "not-a-number";

            await assert.rejects(
                uploadImageToImgBb(
                    { image, folder: "ecocycle/categories" },
                    fetchImpl
                ),
                expectAppError(503)
            );

            assert.equal(calls.length, 0);
        } finally {
            process.env.IMGBB_API_KEY = originalKey ?? API_KEY;
            if (originalTimeout === undefined) {
                delete process.env.IMGBB_TIMEOUT_MS;
            } else {
                process.env.IMGBB_TIMEOUT_MS = originalTimeout;
            }
        }
    });
});

describe("upload folder scoping", () => {
    const image = validateImageBuffer(pngBuffer, "image/png");

    const noopRecorder = async () => {};

    // Legacy Cloudinary-hosted URL preserved as backward-compatibility fixture.
    const legacyUrl = "https://res.cloudinary.com/test-cloud/x.jpg";

    it("separates category images and records the Admin owner", async () => {
        const adminId = new Types.ObjectId().toString();
        let folder = "";
        let recorded: RecordUploadedAssetInput | null = null;

        const uploader: ImageUploader = async (input) => {
            folder = input.folder;
            return { url: legacyUrl, width: null, height: null, format: null };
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
            return { url: legacyUrl, width: null, height: null, format: null };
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
