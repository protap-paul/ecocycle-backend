import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";

import { Types } from "mongoose";

import AppError from "../src/utils/AppError.js";
import { getPaymentConfig } from "../src/config/payment.js";

import {
    createSslCommerzSession,
    parseSslCommerzSessionResponse,
    parseSslCommerzValidationResponse,
    SslCommerzError,
    validateGatewayPageUrl,
    validateSslCommerzTransaction,
    type CreateSslCommerzSessionInput,
} from "../src/services/sslcommerz.service.js";

import {
    assertRequestPayable,
    generatePaymentTransactionId,
    isPaymentAttemptExpired,
} from "../src/services/payment.service.js";

import {
    buildPaymentResultRedirectUrl,
    getCallbackOutcomeHint,
} from "../src/services/payment-callback.service.js";

import {
    paymentInitiationBodySchema,
    terminalPaymentCallbackSchema,
    verifiedPaymentCallbackSchema,
} from "../src/validators/payment.validator.js";

import { amountsMatch, roundCurrency } from "../src/utils/currency.js";

import type { CollectionRequest } from "../src/types/collection-request.js";

const STORE_ID = "eco_test_store";
const STORE_PASSWORD = "eco_test_secret_password";
const API_PUBLIC_URL = "https://api.ecocycle.test";
const CLIENT_URL = "https://app.ecocycle.test";

const SANDBOX_GATEWAY_URL =
    "https://sandbox.sslcommerz.com/gwprocess/v4/payment.php?token=abc";
const LIVE_GATEWAY_URL =
    "https://securepay.sslcommerz.com/gwprocess/v4/payment.php?token=abc";

// Configuration is read lazily, so setting the environment here (before any
// test calls the gateway) is enough.
process.env.SSLCOMMERZ_STORE_ID = STORE_ID;
process.env.SSLCOMMERZ_STORE_PASSWORD = STORE_PASSWORD;
process.env.SSLCOMMERZ_IS_SANDBOX = "true";
process.env.API_PUBLIC_URL = API_PUBLIC_URL;
process.env.CLIENT_URL = CLIENT_URL;

const sessionInput: CreateSslCommerzSessionInput = {
    paymentId: "507f1f77bcf86cd799439011",
    transactionId: "PAY-TEST-ABC123",
    amount: 123.45,
    requestNumber: "ECO-20261223-ABCD1234",
    customer: {
        name: "Test Customer",
        email: "customer@example.com",
        phoneNumber: "01700000000",
        address: "12 Test Road, Dhaka",
        city: "Dhaka",
    },
};

type FetchCall = {
    input: string;
    init: RequestInit | undefined;
};

const stubFetch = (
    t: TestContext,
    implementation: (
        input: string,
        init: RequestInit | undefined
    ) => Promise<Response>
): FetchCall[] => {
    const calls: FetchCall[] = [];
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (
        input: string | URL | Request,
        init?: RequestInit
    ) => {
        const url =
            typeof input === "string"
                ? input
                : input instanceof URL
                  ? input.toString()
                  : input.url;

        calls.push({ input: url, init });

        return implementation(url, init);
    }) as typeof fetch;

    t.after(() => {
        globalThis.fetch = originalFetch;
    });

    return calls;
};

const jsonResponse = (payload: unknown, status = 200): Response =>
    new Response(JSON.stringify(payload), {
        status,
        headers: { "Content-Type": "application/json" },
    });

const buildRequest = (
    overrides: Partial<CollectionRequest> = {}
): CollectionRequest =>
    ({
        _id: new Types.ObjectId(),
        status: "AWAITING_PAYMENT",
        paymentStatus: "UNPAID",
        finalFee: 100,
        ...overrides,
    }) as CollectionRequest;

describe("paymentInitiationBodySchema", () => {
    it("accepts an empty body", () => {
        assert.equal(paymentInitiationBodySchema.safeParse({}).success, true);
    });

    for (const field of [
        "amount",
        "currency",
        "customerId",
        "paymentStatus",
        "status",
        "transactionId",
        "requestId",
    ]) {
        it(`rejects a client-supplied ${field}`, () => {
            const result = paymentInitiationBodySchema.safeParse({
                [field]: "injected",
            });

            assert.equal(result.success, false);
        });
    }

    it("rejects a non-object body", () => {
        assert.equal(
            paymentInitiationBodySchema.safeParse("amount=100").success,
            false
        );
    });
});

describe("assertRequestPayable", () => {
    it("accepts an awaiting-payment request with a positive final fee", () => {
        assert.doesNotThrow(() => assertRequestPayable(buildRequest()));
    });

    it("rejects a request that is not awaiting payment", () => {
        assert.throws(
            () => assertRequestPayable(buildRequest({ status: "SCHEDULED" })),
            (error: unknown) =>
                error instanceof AppError && error.statusCode === 409
        );
    });

    it("rejects an already paid request", () => {
        assert.throws(
            () =>
                assertRequestPayable(
                    buildRequest({ paymentStatus: "PAID" })
                ),
            (error: unknown) =>
                error instanceof AppError && error.statusCode === 409
        );
    });

    it("rejects a request without a final fee", () => {
        assert.throws(
            () => assertRequestPayable(buildRequest({ finalFee: null })),
            (error: unknown) =>
                error instanceof AppError && error.statusCode === 409
        );
    });

    it("rejects a zero-fee request", () => {
        assert.throws(
            () => assertRequestPayable(buildRequest({ finalFee: 0 })),
            (error: unknown) =>
                error instanceof AppError && error.statusCode === 409
        );
    });
});

describe("payment attempt helpers", () => {
    it("detects expired attempts", () => {
        const now = new Date("2026-01-01T00:00:00.000Z");

        assert.equal(
            isPaymentAttemptExpired(
                new Date("2026-01-01T00:15:00.000Z"),
                now
            ),
            false
        );
        assert.equal(
            isPaymentAttemptExpired(
                new Date("2025-12-31T23:59:00.000Z"),
                now
            ),
            true
        );
        assert.equal(isPaymentAttemptExpired(now, now), true);
    });

    it("generates unique, gateway-safe transaction ids", () => {
        const ids = new Set(
            Array.from({ length: 50 }, () =>
                generatePaymentTransactionId()
            )
        );

        assert.equal(ids.size, 50);

        for (const id of ids) {
            assert.match(id, /^PAY-[0-9A-Z]+-[0-9A-F]{12}$/);
            assert.ok(id.length <= 64);
        }
    });
});

describe("validateGatewayPageUrl", () => {
    it("accepts a sandbox URL in sandbox mode", () => {
        assert.equal(
            validateGatewayPageUrl(SANDBOX_GATEWAY_URL, true),
            SANDBOX_GATEWAY_URL
        );
    });

    it("accepts a live URL in live mode", () => {
        assert.equal(
            validateGatewayPageUrl(LIVE_GATEWAY_URL, false),
            LIVE_GATEWAY_URL
        );
    });

    it("rejects the live host in sandbox mode", () => {
        assert.equal(validateGatewayPageUrl(LIVE_GATEWAY_URL, true), null);
    });

    it("rejects the sandbox host in live mode", () => {
        assert.equal(
            validateGatewayPageUrl(SANDBOX_GATEWAY_URL, false),
            null
        );
    });

    it("rejects non-HTTPS, foreign and lookalike hosts", () => {
        for (const value of [
            "http://sandbox.sslcommerz.com/pay",
            "https://evil.example/pay",
            "https://sandbox.sslcommerz.com.evil.example/pay",
            "not-a-url",
            null,
            42,
        ]) {
            assert.equal(validateGatewayPageUrl(value, true), null);
        }
    });
});

describe("parseSslCommerzSessionResponse", () => {
    it("returns the gateway URL and session key", () => {
        const result = parseSslCommerzSessionResponse(
            {
                status: "SUCCESS",
                GatewayPageURL: SANDBOX_GATEWAY_URL,
                sessionkey: "session-abc",
            },
            true
        );

        assert.equal(result.gatewayUrl, SANDBOX_GATEWAY_URL);
        assert.equal(result.sessionKey, "session-abc");
    });

    it("treats a missing session key as null", () => {
        const result = parseSslCommerzSessionResponse(
            { status: "SUCCESS", GatewayPageURL: SANDBOX_GATEWAY_URL },
            true
        );

        assert.equal(result.sessionKey, null);
    });

    it("rejects a non-object payload", () => {
        for (const payload of ["SUCCESS", null, [], 1]) {
            assert.throws(
                () => parseSslCommerzSessionResponse(payload, true),
                (error: unknown) =>
                    error instanceof SslCommerzError &&
                    error.code === "MALFORMED_RESPONSE"
            );
        }
    });

    it("rejects a gateway failure status", () => {
        assert.throws(
            () =>
                parseSslCommerzSessionResponse(
                    { status: "FAILED", failedreason: "Bad request" },
                    true
                ),
            (error: unknown) =>
                error instanceof SslCommerzError &&
                error.code === "REJECTED"
        );
    });

    it("rejects an invalid gateway URL host", () => {
        assert.throws(
            () =>
                parseSslCommerzSessionResponse(
                    {
                        status: "SUCCESS",
                        GatewayPageURL: "https://evil.example/pay",
                    },
                    true
                ),
            (error: unknown) =>
                error instanceof SslCommerzError &&
                error.code === "INVALID_GATEWAY_URL"
        );
    });
});

describe("createSslCommerzSession", () => {
    it("sends the official session form and returns a validated URL", async (t) => {
        const calls = stubFetch(t, async () =>
            jsonResponse({
                status: "SUCCESS",
                GatewayPageURL: SANDBOX_GATEWAY_URL,
                sessionkey: "session-1",
            })
        );

        const result = await createSslCommerzSession(sessionInput);

        assert.equal(result.gatewayUrl, SANDBOX_GATEWAY_URL);
        assert.equal(result.sessionKey, "session-1");
        assert.equal(calls.length, 1);

        const call = calls[0];
        assert.ok(call);
        assert.equal(
            call.input,
            "https://sandbox.sslcommerz.com/gwprocess/v4/api.php"
        );
        assert.equal(call.init?.method, "POST");

        const headers = new Headers(call.init?.headers);
        assert.equal(
            headers.get("Content-Type"),
            "application/x-www-form-urlencoded"
        );

        const body = new URLSearchParams(String(call.init?.body));

        assert.equal(body.get("store_id"), STORE_ID);
        assert.equal(body.get("store_passwd"), STORE_PASSWORD);
        assert.equal(body.get("total_amount"), "123.45");
        assert.equal(body.get("currency"), "BDT");
        assert.equal(body.get("tran_id"), sessionInput.transactionId);
        assert.equal(
            body.get("success_url"),
            `${API_PUBLIC_URL}/api/payments/callback/success`
        );
        assert.equal(
            body.get("fail_url"),
            `${API_PUBLIC_URL}/api/payments/callback/fail`
        );
        assert.equal(
            body.get("cancel_url"),
            `${API_PUBLIC_URL}/api/payments/callback/cancel`
        );
        assert.equal(
            body.get("ipn_url"),
            `${API_PUBLIC_URL}/api/payments/callback/ipn`
        );
        assert.equal(
            body.get("cus_name"),
            sessionInput.customer.name
        );
        assert.equal(
            body.get("cus_email"),
            sessionInput.customer.email
        );
        assert.equal(
            body.get("cus_phone"),
            sessionInput.customer.phoneNumber
        );
        assert.equal(
            body.get("cus_add1"),
            sessionInput.customer.address
        );
        assert.equal(body.get("cus_city"), sessionInput.customer.city);
        assert.equal(body.get("product_profile"), "general");
        assert.equal(body.get("shipping_method"), "NO");
    });

    it("uses the live host when sandbox mode is disabled", async (t) => {
        process.env.SSLCOMMERZ_IS_SANDBOX = "false";

        try {
            const calls = stubFetch(t, async () =>
                jsonResponse({
                    status: "SUCCESS",
                    GatewayPageURL: LIVE_GATEWAY_URL,
                })
            );

            const result = await createSslCommerzSession(sessionInput);

            assert.equal(result.gatewayUrl, LIVE_GATEWAY_URL);
            assert.equal(
                calls[0]?.input,
                "https://securepay.sslcommerz.com/gwprocess/v4/api.php"
            );
        } finally {
            process.env.SSLCOMMERZ_IS_SANDBOX = "true";
        }
    });

    it("handles a rejected gateway response without leaking credentials", async (t) => {
        stubFetch(t, async () =>
            jsonResponse({ status: "FAILED", failedreason: "Invalid store" })
        );

        await assert.rejects(
            createSslCommerzSession(sessionInput),
            (error: unknown) => {
                assert.ok(error instanceof SslCommerzError);
                assert.equal(error.code, "REJECTED");
                assert.ok(!error.message.includes(STORE_PASSWORD));
                return true;
            }
        );
    });

    it("handles malformed JSON", async (t) => {
        stubFetch(
            t,
            async () => new Response("<html>oops</html>", { status: 200 })
        );

        await assert.rejects(
            createSslCommerzSession(sessionInput),
            (error: unknown) =>
                error instanceof SslCommerzError &&
                error.code === "MALFORMED_RESPONSE"
        );
    });

    it("handles a gateway HTTP error", async (t) => {
        stubFetch(t, async () => jsonResponse({}, 500));

        await assert.rejects(
            createSslCommerzSession(sessionInput),
            (error: unknown) =>
                error instanceof SslCommerzError && error.code === "HTTP"
        );
    });

    it("handles a gateway timeout", async (t) => {
        stubFetch(t, async () => {
            throw new DOMException(
                "The operation was aborted due to timeout",
                "TimeoutError"
            );
        });

        await assert.rejects(
            createSslCommerzSession(sessionInput),
            (error: unknown) =>
                error instanceof SslCommerzError && error.code === "TIMEOUT"
        );
    });

    it("handles a network failure", async (t) => {
        stubFetch(t, async () => {
            throw new TypeError("fetch failed");
        });

        await assert.rejects(
            createSslCommerzSession(sessionInput),
            (error: unknown) =>
                error instanceof SslCommerzError && error.code === "NETWORK"
        );
    });

    it("rejects a GatewayPageURL on an unexpected host", async (t) => {
        stubFetch(t, async () =>
            jsonResponse({
                status: "SUCCESS",
                GatewayPageURL: "https://evil.example/pay",
            })
        );

        await assert.rejects(
            createSslCommerzSession(sessionInput),
            (error: unknown) =>
                error instanceof SslCommerzError &&
                error.code === "INVALID_GATEWAY_URL"
        );
    });
});

describe("payment configuration", () => {
    it("fails safely when a required value is missing", () => {
        const original = process.env.SSLCOMMERZ_STORE_ID;
        delete process.env.SSLCOMMERZ_STORE_ID;

        try {
            assert.throws(
                () => getPaymentConfig(),
                (error: unknown) =>
                    error instanceof AppError &&
                    error.statusCode === 503 &&
                    error.message.includes("SSLCOMMERZ_STORE_ID")
            );
        } finally {
            if (original === undefined) {
                delete process.env.SSLCOMMERZ_STORE_ID;
            } else {
                process.env.SSLCOMMERZ_STORE_ID = original;
            }
        }
    });

    it("rejects an invalid sandbox flag", () => {
        const original = process.env.SSLCOMMERZ_IS_SANDBOX;
        process.env.SSLCOMMERZ_IS_SANDBOX = "maybe";

        try {
            assert.throws(
                () => getPaymentConfig(),
                /SSLCOMMERZ_IS_SANDBOX/
            );
        } finally {
            if (original === undefined) {
                delete process.env.SSLCOMMERZ_IS_SANDBOX;
            } else {
                process.env.SSLCOMMERZ_IS_SANDBOX = original;
            }
        }
    });
});

describe("currency helpers", () => {
    it("matches amounts in integer paisa", () => {
        assert.equal(amountsMatch(100, 100), true);
        assert.equal(amountsMatch(0.1 + 0.2, 0.3), true);
        assert.equal(amountsMatch(100, 100.01), false);
        assert.equal(amountsMatch(Number.NaN, 100), false);
    });

    it("rounds currency without floating point noise", () => {
        assert.equal(roundCurrency(0.1 + 0.2), 0.3);
        assert.equal(roundCurrency(10.006), 10.01);
    });
});

describe("parseSslCommerzValidationResponse", () => {
    const validationPayload = {
        status: "VALID",
        tran_id: "PAY-TEST-ABC123",
        amount: "123.45",
        currency: "BDT",
        val_id: "VAL-TEST-1",
        bank_tran_id: "BANK-TEST-1",
        store_id: STORE_ID,
    };

    it("accepts VALID and VALIDATED responses", () => {
        const valid = parseSslCommerzValidationResponse(
            validationPayload
        );

        assert.equal(valid.status, "VALID");
        assert.equal(valid.transactionId, "PAY-TEST-ABC123");
        assert.equal(valid.amount, 123.45);
        assert.equal(valid.currency, "BDT");
        assert.equal(valid.valId, "VAL-TEST-1");
        assert.equal(valid.bankTransactionId, "BANK-TEST-1");
        assert.equal(valid.storeId, STORE_ID);

        const validated = parseSslCommerzValidationResponse({
            ...validationPayload,
            status: "VALIDATED",
        });

        assert.equal(validated.status, "VALIDATED");
    });

    it("rejects a non-object payload", () => {
        for (const payload of ["VALID", null, [], 1]) {
            assert.throws(
                () => parseSslCommerzValidationResponse(payload),
                (error: unknown) =>
                    error instanceof SslCommerzError &&
                    error.code === "MALFORMED_RESPONSE"
            );
        }
    });

    it("rejects a non-success gateway status", () => {
        for (const status of [
            "INVALID_TRANSACTION",
            "FAILED",
            "CANCELLED",
            "EXPIRED",
        ]) {
            assert.throws(
                () =>
                    parseSslCommerzValidationResponse({
                        ...validationPayload,
                        status,
                    }),
                (error: unknown) =>
                    error instanceof SslCommerzError &&
                    error.code === "VALIDATION_REJECTED"
            );
        }
    });

    it("rejects missing transaction, amount or currency", () => {
        for (const field of ["tran_id", "amount", "currency"]) {
            const payload: Record<string, unknown> = {
                ...validationPayload,
            };

            delete payload[field];

            assert.throws(
                () => parseSslCommerzValidationResponse(payload),
                (error: unknown) =>
                    error instanceof SslCommerzError &&
                    error.code === "MALFORMED_RESPONSE"
            );
        }
    });
});

describe("validateSslCommerzTransaction", () => {
    const validationPayload = {
        status: "VALID",
        tran_id: "PAY-TEST-ABC123",
        amount: "123.45",
        currency: "BDT",
        val_id: "VAL-TEST-1",
        bank_tran_id: "BANK-TEST-1",
        store_id: STORE_ID,
    };

    it("calls the official validation API with server credentials", async (t) => {
        const calls = stubFetch(t, async () =>
            jsonResponse(validationPayload)
        );

        const result = await validateSslCommerzTransaction("VAL-TEST-1");

        assert.equal(result.transactionId, "PAY-TEST-ABC123");

        const call = calls[0];
        assert.ok(call);

        const url = new URL(call.input);

        assert.equal(url.origin, "https://sandbox.sslcommerz.com");
        assert.equal(
            url.pathname,
            "/validator/api/validationserverAPI.php"
        );
        assert.equal(url.searchParams.get("val_id"), "VAL-TEST-1");
        assert.equal(url.searchParams.get("store_id"), STORE_ID);
        assert.equal(
            url.searchParams.get("store_passwd"),
            STORE_PASSWORD
        );
        assert.equal(url.searchParams.get("format"), "json");
        assert.equal(call.init?.method, "GET");
    });

    it("rejects a validation response for another store", async (t) => {
        stubFetch(t, async () =>
            jsonResponse({
                ...validationPayload,
                store_id: "another-store",
            })
        );

        await assert.rejects(
            validateSslCommerzTransaction("VAL-TEST-1"),
            (error: unknown) =>
                error instanceof SslCommerzError &&
                error.code === "VALIDATION_REJECTED"
        );
    });

    it("rejects a validation response for another val_id", async (t) => {
        stubFetch(t, async () =>
            jsonResponse({
                ...validationPayload,
                val_id: "VAL-OTHER",
            })
        );

        await assert.rejects(
            validateSslCommerzTransaction("VAL-TEST-1"),
            (error: unknown) =>
                error instanceof SslCommerzError &&
                error.code === "VALIDATION_REJECTED"
        );
    });

    it("handles a validation timeout", async (t) => {
        stubFetch(t, async () => {
            throw new DOMException(
                "The operation was aborted due to timeout",
                "TimeoutError"
            );
        });

        await assert.rejects(
            validateSslCommerzTransaction("VAL-TEST-1"),
            (error: unknown) =>
                error instanceof SslCommerzError &&
                error.code === "TIMEOUT"
        );
    });

    it("handles a malformed validation response", async (t) => {
        stubFetch(
            t,
            async () => new Response("<html>oops</html>", { status: 200 })
        );

        await assert.rejects(
            validateSslCommerzTransaction("VAL-TEST-1"),
            (error: unknown) =>
                error instanceof SslCommerzError &&
                error.code === "MALFORMED_RESPONSE"
        );
    });

    it("handles a validation HTTP error", async (t) => {
        stubFetch(t, async () => jsonResponse({}, 500));

        await assert.rejects(
            validateSslCommerzTransaction("VAL-TEST-1"),
            (error: unknown) =>
                error instanceof SslCommerzError && error.code === "HTTP"
        );
    });
});

describe("payment callback schemas", () => {
    it("requires plain string val_id and tran_id", () => {
        assert.equal(
            verifiedPaymentCallbackSchema.safeParse({
                val_id: "VAL-1",
                tran_id: "PAY-1",
                status: "VALID",
            }).success,
            true
        );

        for (const payload of [
            { tran_id: "PAY-1" },
            { val_id: "VAL-1" },
            { val_id: ["VAL-1"], tran_id: "PAY-1" },
            { val_id: { $ne: null }, tran_id: "PAY-1" },
            { val_id: "VAL-1", tran_id: "T".repeat(65) },
        ]) {
            assert.equal(
                verifiedPaymentCallbackSchema.safeParse(payload).success,
                false
            );
        }
    });

    it("only needs tran_id for fail/cancel callbacks", () => {
        assert.equal(
            terminalPaymentCallbackSchema.safeParse({
                tran_id: "PAY-1",
                status: "FAILED",
            }).success,
            true
        );
        assert.equal(
            terminalPaymentCallbackSchema.safeParse({}).success,
            false
        );
    });
});

describe("payment result redirect", () => {
    it("carries only a hint and the request id", () => {
        const requestId = "507f1f77bcf86cd799439011";

        const url = new URL(
            buildPaymentResultRedirectUrl({
                outcome: "verified",
                requestId,
            })
        );

        assert.equal(url.origin, CLIENT_URL);
        assert.equal(url.pathname, "/dashboard/payments/result");
        assert.equal(url.searchParams.get("payment"), "verified");
        assert.equal(url.searchParams.get("requestId"), requestId);
        assert.ok(!url.toString().includes(STORE_PASSWORD));
        assert.ok(!url.toString().toLowerCase().includes("val_id"));
    });

    it("omits the request id when it is unknown", () => {
        const url = new URL(
            buildPaymentResultRedirectUrl({ outcome: "invalid" })
        );

        assert.equal(url.searchParams.get("requestId"), null);
    });

    it("maps callback outcomes to non-authoritative hints", () => {
        assert.equal(getCallbackOutcomeHint("verified"), "verified");
        assert.equal(
            getCallbackOutcomeHint("already-verified"),
            "verified"
        );
        assert.equal(
            getCallbackOutcomeHint("already-succeeded"),
            "paid"
        );
        assert.equal(getCallbackOutcomeHint("confirmed"), "paid");
        assert.equal(
            getCallbackOutcomeHint("already-confirmed"),
            "paid"
        );
        assert.equal(getCallbackOutcomeHint("duplicate"), "duplicate");
        assert.equal(getCallbackOutcomeHint("failed"), "failed");
        assert.equal(getCallbackOutcomeHint("cancelled"), "cancelled");
        assert.equal(getCallbackOutcomeHint("ignored"), "pending");
    });
});
