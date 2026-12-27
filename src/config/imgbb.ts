import AppError from "../utils/AppError.js";

export interface ImgBbConfig {
    apiKey: string;
    timeoutMs: number;
}

const IMGBB_UPLOAD_URL = "https://api.imgbb.com/1/upload";
const DEFAULT_TIMEOUT_MS = 20_000;
const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 60_000;

// Validated on demand so a missing API key never crashes unrelated routes.
export const getImgBbConfig = (): ImgBbConfig => {
    const apiKey = process.env.IMGBB_API_KEY?.trim();

    if (!apiKey) {
        throw new AppError("Image upload is not configured.", 503);
    }

    const rawTimeout = process.env.IMGBB_TIMEOUT_MS?.trim();

    let timeoutMs = DEFAULT_TIMEOUT_MS;

    if (rawTimeout) {
        const parsed = Number(rawTimeout);

        if (
            !Number.isInteger(parsed) ||
            parsed < MIN_TIMEOUT_MS ||
            parsed > MAX_TIMEOUT_MS
        ) {
            throw new AppError(
                "Image upload is not configured: IMGBB_TIMEOUT_MS must be an integer between 1000 and 60000.",
                503
            );
        }

        timeoutMs = parsed;
    }

    return { apiKey, timeoutMs };
};

// The API key travels only in this backend URL; it is never sent to the browser.
export const getImgBbUploadUrl = (apiKey: string): string =>
    `${IMGBB_UPLOAD_URL}?key=${encodeURIComponent(apiKey)}`;

// Only ImgBB's documented direct image hosts are accepted from API responses.
export const IMGBB_IMAGE_HOSTS = new Set(["i.ibb.co", "s.ibb.co"]);
