import {
    getPaymentCallbackUrls,
    getPaymentConfig,
    getSslCommerzCreateSessionUrl,
    getSslCommerzGatewayHost,
    getSslCommerzValidationUrl,
} from "../config/payment.js";

import {
    VERIFIED_GATEWAY_STATUSES,
    type VerifiedGatewayStatus,
} from "../types/payment.js";

// The gateway is an external dependency: never let a request hang forever.
const SESSION_REQUEST_TIMEOUT_MS = 15_000;
const VALIDATION_REQUEST_TIMEOUT_MS = 15_000;

export type SslCommerzErrorCode =
    | "TIMEOUT"
    | "NETWORK"
    | "HTTP"
    | "MALFORMED_RESPONSE"
    | "REJECTED"
    | "VALIDATION_REJECTED"
    | "INVALID_GATEWAY_URL";

export class SslCommerzError extends Error {
    constructor(
        message: string,
        public readonly code: SslCommerzErrorCode
    ) {
        super(message);
        this.name = "SslCommerzError";
    }
}

export interface SslCommerzCustomer {
    name: string;
    email: string;
    phoneNumber: string;
    address: string;
    city: string;
}

export interface CreateSslCommerzSessionInput {
    paymentId: string;
    transactionId: string;
    amount: number;
    requestNumber: string;
    customer: SslCommerzCustomer;
}

export interface SslCommerzSession {
    gatewayUrl: string;
    sessionKey: string | null;
}

const clamp = (value: string, maxLength: number): string =>
    value.trim().slice(0, maxLength);

/**
 * Only HTTPS URLs on the expected SSLCommerz host are accepted. This prevents
 * a malformed or tampered gateway response from sending the customer to an
 * arbitrary site.
 */
export const validateGatewayPageUrl = (
    value: unknown,
    isSandbox: boolean
): string | null => {
    if (typeof value !== "string" || !value.trim()) {
        return null;
    }

    let url: URL;

    try {
        url = new URL(value.trim());
    } catch {
        return null;
    }

    const expectedHost = getSslCommerzGatewayHost(isSandbox);

    const isExpectedHost =
        url.hostname === expectedHost ||
        url.hostname.endsWith(`.${expectedHost}`);

    if (url.protocol !== "https:" || !isExpectedHost) {
        return null;
    }

    return url.toString();
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

// Validates the gateway response shape. Gateway-supplied messages are never
// forwarded because they may contain internal or sensitive details.
export const parseSslCommerzSessionResponse = (
    payload: unknown,
    isSandbox: boolean
): SslCommerzSession => {
    if (!isRecord(payload)) {
        throw new SslCommerzError(
            "SSLCommerz returned a malformed response.",
            "MALFORMED_RESPONSE"
        );
    }

    if (payload.status !== "SUCCESS") {
        throw new SslCommerzError(
            "SSLCommerz rejected the payment session request.",
            "REJECTED"
        );
    }

    const gatewayUrl = validateGatewayPageUrl(
        payload.GatewayPageURL,
        isSandbox
    );

    if (!gatewayUrl) {
        throw new SslCommerzError(
            "SSLCommerz returned an invalid gateway URL.",
            "INVALID_GATEWAY_URL"
        );
    }

    return {
        gatewayUrl,
        sessionKey:
            typeof payload.sessionkey === "string" && payload.sessionkey
                ? payload.sessionkey
                : null,
    };
};

const buildSessionForm = (
    storeId: string,
    storePassword: string,
    input: CreateSslCommerzSessionInput
): URLSearchParams => {
    const callbacks = getPaymentCallbackUrls();
    const { customer } = input;

    return new URLSearchParams({
        store_id: storeId,
        store_passwd: storePassword,

        total_amount: input.amount.toFixed(2),
        currency: "BDT",
        tran_id: input.transactionId,

        success_url: callbacks.successUrl,
        fail_url: callbacks.failUrl,
        cancel_url: callbacks.cancelUrl,
        ipn_url: callbacks.ipnUrl,

        cus_name: clamp(customer.name, 100),
        cus_email: clamp(customer.email, 100),
        cus_phone: clamp(customer.phoneNumber, 20),
        cus_add1: clamp(customer.address, 200),
        cus_city: clamp(customer.city, 100),
        cus_country: "Bangladesh",

        shipping_method: "NO",
        product_name: clamp(
            `EcoCycle collection ${input.requestNumber}`,
            100
        ),
        product_category: "Waste Collection",
        product_profile: "general",
    });
};

const isTimeoutError = (error: unknown): boolean =>
    error instanceof DOMException &&
    (error.name === "TimeoutError" || error.name === "AbortError");

export const createSslCommerzSession = async (
    input: CreateSslCommerzSessionInput
): Promise<SslCommerzSession> => {
    const config = getPaymentConfig();
    const form = buildSessionForm(
        config.storeId,
        config.storePassword,
        input
    );

    let response: Response;

    try {
        response = await fetch(
            getSslCommerzCreateSessionUrl(config.isSandbox),
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/x-www-form-urlencoded",
                },
                body: form.toString(),
                signal: AbortSignal.timeout(SESSION_REQUEST_TIMEOUT_MS),
            }
        );
    } catch (error) {
        if (isTimeoutError(error)) {
            throw new SslCommerzError(
                "SSLCommerz did not respond in time.",
                "TIMEOUT"
            );
        }

        throw new SslCommerzError(
            "Unable to reach SSLCommerz.",
            "NETWORK"
        );
    }

    if (!response.ok) {
        throw new SslCommerzError(
            `SSLCommerz session request failed with HTTP ${response.status}.`,
            "HTTP"
        );
    }

    let payload: unknown;

    try {
        payload = await response.json();
    } catch {
        throw new SslCommerzError(
            "SSLCommerz returned a malformed response.",
            "MALFORMED_RESPONSE"
        );
    }

    return parseSslCommerzSessionResponse(payload, config.isSandbox);
};

export interface SslCommerzValidationResult {
    status: VerifiedGatewayStatus;
    valId: string | null;
    transactionId: string;
    amount: number;
    currency: string;
    bankTransactionId: string | null;
    storeId: string | null;
}

const readStringField = (
    value: unknown,
    maxLength = 200
): string | null => {
    if (typeof value !== "string") {
        return null;
    }

    const trimmed = value.trim();

    return trimmed ? trimmed.slice(0, maxLength) : null;
};

const readAmountField = (value: unknown): number | null => {
    if (typeof value === "number") {
        return Number.isFinite(value) ? value : null;
    }

    if (typeof value === "string" && value.trim()) {
        const parsed = Number(value);

        return Number.isFinite(parsed) ? parsed : null;
    }

    return null;
};

/**
 * Validates the shape of the official SSLCommerz validation API response.
 * The posted callback status is never used; only this response decides
 * whether a transaction is verified.
 */
export const parseSslCommerzValidationResponse = (
    payload: unknown
): SslCommerzValidationResult => {
    if (!isRecord(payload)) {
        throw new SslCommerzError(
            "SSLCommerz returned a malformed validation response.",
            "MALFORMED_RESPONSE"
        );
    }

    const rawStatus = readStringField(payload.status, 40);
    const status = rawStatus?.toUpperCase();

    if (
        !status ||
        !VERIFIED_GATEWAY_STATUSES.includes(
            status as VerifiedGatewayStatus
        )
    ) {
        throw new SslCommerzError(
            "SSLCommerz did not validate this transaction.",
            "VALIDATION_REJECTED"
        );
    }

    const transactionId = readStringField(payload.tran_id, 64);
    const amount = readAmountField(payload.amount);
    const currency =
        readStringField(payload.currency, 10)?.toUpperCase() ?? null;

    if (
        !transactionId ||
        amount === null ||
        amount < 0 ||
        !currency
    ) {
        throw new SslCommerzError(
            "SSLCommerz returned a malformed validation response.",
            "MALFORMED_RESPONSE"
        );
    }

    return {
        status: status as VerifiedGatewayStatus,
        valId: readStringField(payload.val_id, 100),
        transactionId,
        amount,
        currency,
        bankTransactionId: readStringField(
            payload.bank_tran_id,
            100
        ),
        storeId: readStringField(payload.store_id, 100),
    };
};

// Server-to-server validation API call. Credentials travel only to
// SSLCommerz and are never logged.
export const validateSslCommerzTransaction = async (
    valId: string
): Promise<SslCommerzValidationResult> => {
    const trimmedValId = valId.trim();

    if (!trimmedValId) {
        throw new SslCommerzError(
            "A validation id is required.",
            "MALFORMED_RESPONSE"
        );
    }

    const config = getPaymentConfig();

    const query = new URLSearchParams({
        val_id: trimmedValId,
        store_id: config.storeId,
        store_passwd: config.storePassword,
        format: "json",
    });

    let response: Response;

    try {
        response = await fetch(
            `${getSslCommerzValidationUrl(
                config.isSandbox
            )}?${query.toString()}`,
            {
                method: "GET",
                signal: AbortSignal.timeout(
                    VALIDATION_REQUEST_TIMEOUT_MS
                ),
            }
        );
    } catch (error) {
        if (isTimeoutError(error)) {
            throw new SslCommerzError(
                "SSLCommerz did not respond in time.",
                "TIMEOUT"
            );
        }

        throw new SslCommerzError(
            "Unable to reach SSLCommerz.",
            "NETWORK"
        );
    }

    if (!response.ok) {
        throw new SslCommerzError(
            `SSLCommerz validation request failed with HTTP ${response.status}.`,
            "HTTP"
        );
    }

    let payload: unknown;

    try {
        payload = await response.json();
    } catch {
        throw new SslCommerzError(
            "SSLCommerz returned a malformed validation response.",
            "MALFORMED_RESPONSE"
        );
    }

    const result = parseSslCommerzValidationResponse(payload);

    // Defense in depth: never accept a response for another store or val_id.
    if (result.storeId && result.storeId !== config.storeId) {
        throw new SslCommerzError(
            "SSLCommerz validation response did not match this store.",
            "VALIDATION_REJECTED"
        );
    }

    if (result.valId && result.valId !== trimmedValId) {
        throw new SslCommerzError(
            "SSLCommerz validation response did not match the submitted validation id.",
            "VALIDATION_REJECTED"
        );
    }

    return result;
};
