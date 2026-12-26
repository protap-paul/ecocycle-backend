import AppError from "../utils/AppError.js";

export interface AiConfig {
    apiKey: string;
    model: string;
    timeoutMs: number;
}

const DEFAULT_MODEL = "gemini-2.0-flash";
const DEFAULT_TIMEOUT_MS = 20_000;
const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 60_000;

// Validated on demand so a missing AI key never crashes unrelated routes.
export const getAiConfig = (): AiConfig => {
    const apiKey = process.env.GEMINI_API_KEY?.trim();

    if (!apiKey) {
        throw new AppError("AI assistant is not configured.", 503);
    }

    const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL;

    if (!/^[a-zA-Z0-9._-]+$/.test(model)) {
        throw new AppError(
            "AI assistant is not configured: GEMINI_MODEL is invalid.",
            503
        );
    }

    const rawTimeout = process.env.GEMINI_TIMEOUT_MS?.trim();

    let timeoutMs = DEFAULT_TIMEOUT_MS;

    if (rawTimeout) {
        const parsed = Number(rawTimeout);

        if (
            !Number.isInteger(parsed) ||
            parsed < MIN_TIMEOUT_MS ||
            parsed > MAX_TIMEOUT_MS
        ) {
            throw new AppError(
                "AI assistant is not configured: GEMINI_TIMEOUT_MS must be an integer between 1000 and 60000.",
                503
            );
        }

        timeoutMs = parsed;
    }

    return { apiKey, model, timeoutMs };
};

// The API key is sent in the x-goog-api-key header, never in the URL.
export const getGeminiGenerateContentUrl = (model: string): string =>
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
    )}:generateContent`;
