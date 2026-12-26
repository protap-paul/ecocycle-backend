import AppError from "./AppError.js";

export const SUPPORTED_IMAGE_MIME_TYPES = [
    "image/jpeg",
    "image/png",
    "image/webp",
] as const;

export type SupportedImageMimeType =
    (typeof SUPPORTED_IMAGE_MIME_TYPES)[number];

// 4 MB is enough for a compressed proof/photo and keeps memory bounded.
export const MAX_IMAGE_UPLOAD_BYTES = 4 * 1024 * 1024;

export interface ValidatedImage {
    buffer: Buffer;
    mimeType: SupportedImageMimeType;
    extension: "jpg" | "png" | "webp";
}

const PNG_SIGNATURE = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

// The actual content decides the type; the declared header is only a claim.
export const detectImageMimeType = (
    buffer: Buffer
): SupportedImageMimeType | null => {
    if (
        buffer.length >= 3 &&
        buffer[0] === 0xff &&
        buffer[1] === 0xd8 &&
        buffer[2] === 0xff
    ) {
        return "image/jpeg";
    }

    if (
        buffer.length >= 8 &&
        buffer.subarray(0, 8).equals(PNG_SIGNATURE)
    ) {
        return "image/png";
    }

    if (
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
        buffer.subarray(8, 12).toString("ascii") === "WEBP"
    ) {
        return "image/webp";
    }

    return null;
};

export const validateImageBuffer = (
    buffer: unknown,
    declaredMimeType?: string
): ValidatedImage => {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        throw new AppError("Upload a valid image file.", 400);
    }

    if (buffer.length > MAX_IMAGE_UPLOAD_BYTES) {
        throw new AppError("Image must be 4 MB or smaller.", 413);
    }

    const mimeType = detectImageMimeType(buffer);

    if (!mimeType) {
        throw new AppError(
            "Only JPEG, PNG or WebP images are supported.",
            400
        );
    }

    const normalizedDeclared = declaredMimeType
        ?.split(";")[0]
        ?.trim()
        .toLowerCase();

    if (normalizedDeclared && normalizedDeclared !== mimeType) {
        throw new AppError(
            "The uploaded file does not match its declared image type.",
            400
        );
    }

    return {
        buffer,
        mimeType,
        extension:
            mimeType === "image/jpeg"
                ? "jpg"
                : mimeType === "image/png"
                  ? "png"
                  : "webp",
    };
};
