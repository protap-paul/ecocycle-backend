import AppError from "../utils/AppError.js";

export interface PaymentConfig {
    storeId: string;
    storePassword: string;
    isSandbox: boolean;
    // Public backend origin used by the gateway for its callbacks.
    apiPublicUrl: string;
    // Frontend origin, reused for redirects after a payment result.
    clientUrl: string;
}

const SANDBOX_GATEWAY_HOST = "sandbox.sslcommerz.com";
const LIVE_GATEWAY_HOST = "securepay.sslcommerz.com";

const CREATE_SESSION_PATH = "/gwprocess/v4/api.php";
const VALIDATION_PATH = "/validator/api/validationserverAPI.php";

const readRequired = (name: string): string => {
    const value = process.env[name]?.trim();

    if (!value) {
        throw new AppError(
            `Payment service is not configured: ${name} is missing.`,
            503
        );
    }

    return value;
};

const readBoolean = (name: string, fallback: boolean): boolean => {
    const rawValue = process.env[name]?.trim();

    if (!rawValue) {
        return fallback;
    }

    const normalized = rawValue.toLowerCase();

    if (["true", "1", "yes"].includes(normalized)) {
        return true;
    }

    if (["false", "0", "no"].includes(normalized)) {
        return false;
    }

    throw new AppError(
        `Payment service is not configured: ${name} must be true or false.`,
        503
    );
};

const readHttpUrl = (name: string, fallback?: string): string => {
    const rawValue = process.env[name]?.trim() || fallback;

    if (!rawValue) {
        throw new AppError(
            `Payment service is not configured: ${name} is missing.`,
            503
        );
    }

    let url: URL;

    try {
        url = new URL(rawValue);
    } catch {
        throw new AppError(
            `Payment service is not configured: ${name} must be a valid URL.`,
            503
        );
    }

    if (url.protocol !== "http:" && url.protocol !== "https:") {
        throw new AppError(
            `Payment service is not configured: ${name} must be an HTTP(S) URL.`,
            503
        );
    }

    // Callback URLs are concatenated with fixed paths, so only the origin
    // is kept (no trailing slash, query string or fragment).
    return url.origin;
};

// No caching: configuration is read on demand so a missing value fails the
// payment request safely instead of crashing unrelated application startup.
export const getPaymentConfig = (): PaymentConfig => ({
    storeId: readRequired("SSLCOMMERZ_STORE_ID"),
    storePassword: readRequired("SSLCOMMERZ_STORE_PASSWORD"),
    isSandbox: readBoolean("SSLCOMMERZ_IS_SANDBOX", true),
    apiPublicUrl: readHttpUrl("API_PUBLIC_URL"),
    clientUrl: readHttpUrl("CLIENT_URL", "http://localhost:3000"),
});

export const getSslCommerzGatewayHost = (isSandbox: boolean): string =>
    isSandbox ? SANDBOX_GATEWAY_HOST : LIVE_GATEWAY_HOST;

export const getSslCommerzCreateSessionUrl = (
    isSandbox: boolean
): string =>
    `https://${getSslCommerzGatewayHost(isSandbox)}${CREATE_SESSION_PATH}`;

export const getSslCommerzValidationUrl = (
    isSandbox: boolean
): string =>
    `https://${getSslCommerzGatewayHost(isSandbox)}${VALIDATION_PATH}`;

export const getPaymentCallbackUrls = (): {
    successUrl: string;
    failUrl: string;
    cancelUrl: string;
    ipnUrl: string;
} => {
    const { apiPublicUrl } = getPaymentConfig();

    return {
        successUrl: `${apiPublicUrl}/api/payments/callback/success`,
        failUrl: `${apiPublicUrl}/api/payments/callback/fail`,
        cancelUrl: `${apiPublicUrl}/api/payments/callback/cancel`,
        ipnUrl: `${apiPublicUrl}/api/payments/callback/ipn`,
    };
};
