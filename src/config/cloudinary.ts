import AppError from "../utils/AppError.js";

export interface CloudinaryConfig {
    cloudName: string;
    apiKey: string;
    apiSecret: string;
}

// Validated on demand so missing credentials never crash unrelated routes.
export const getCloudinaryConfig = (): CloudinaryConfig => {
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
    const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
    const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();

    if (!cloudName || !apiKey || !apiSecret) {
        throw new AppError("Image upload is not configured.", 503);
    }

    if (!/^[a-zA-Z0-9_-]+$/.test(cloudName)) {
        throw new AppError(
            "Image upload is not configured: CLOUDINARY_CLOUD_NAME is invalid.",
            503
        );
    }

    return { cloudName, apiKey, apiSecret };
};

export const getCloudinaryUploadUrl = (cloudName: string): string =>
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(
        cloudName
    )}/image/upload`;
