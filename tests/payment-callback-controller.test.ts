import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { NextFunction, Request, Response } from "express";

import {
    handleCancelCallback,
    handleFailCallback,
    handleIpnCallback,
    handleSuccessCallback,
} from "../src/controllers/payment-callback.controller.js";

const STORE_PASSWORD = "controller_test_secret";
const CLIENT_URL = "https://app.ecocycle.test";

process.env.SSLCOMMERZ_STORE_ID = "controller_test_store";
process.env.SSLCOMMERZ_STORE_PASSWORD = STORE_PASSWORD;
process.env.SSLCOMMERZ_IS_SANDBOX = "true";
process.env.API_PUBLIC_URL = "https://api.ecocycle.test";
process.env.CLIENT_URL = CLIENT_URL;

interface CapturedResponse {
    json?: { statusCode: number; body: unknown };
    redirect?: { statusCode: number; location: string };
}

const createResponse = () => {
    const captured: CapturedResponse = {};
    let statusCode = 200;

    const res = {
        status(code: number) {
            statusCode = code;
            return res;
        },
        json(body: unknown) {
            captured.json = { statusCode, body };
            return res;
        },
        redirect(code: number, location: string) {
            captured.redirect = { statusCode: code, location };
            return res;
        },
    } as unknown as Response;

    return { res, captured };
};

const createRequest = (body: unknown): Request =>
    ({ body }) as Request;

const next: NextFunction = () => {};

const assertInvalidRedirect = (
    captured: CapturedResponse,
    expectedPath = "/dashboard/payments/result"
): void => {
    assert.ok(captured.redirect);
    assert.equal(captured.redirect.statusCode, 303);

    const url = new URL(captured.redirect.location);

    assert.equal(url.origin, CLIENT_URL);
    assert.equal(url.pathname, expectedPath);
    assert.equal(url.searchParams.get("payment"), "invalid");
    assert.equal(url.searchParams.get("requestId"), null);
    assert.ok(!url.toString().includes(STORE_PASSWORD));
};

describe("payment callback controllers", () => {
    it("redirects a success callback with a forged status but no val_id", async () => {
        const { res, captured } = createResponse();

        await handleSuccessCallback(
            createRequest({
                tran_id: "PAY-CONTROLLER-1",
                status: "VALID",
                amount: "100.00",
            }),
            res,
            next
        );

        assertInvalidRedirect(captured);
    });

    it("rejects an invalid IPN payload with 400", async () => {
        const { res, captured } = createResponse();

        await handleIpnCallback(
            createRequest({
                tran_id: "PAY-CONTROLLER-1",
                val_id: { $ne: null },
                status: "VALID",
            }),
            res,
            next
        );

        assert.ok(captured.json);
        assert.equal(captured.json.statusCode, 400);
        assert.equal(
            (captured.json.body as { success: boolean }).success,
            false
        );
    });

    it("rejects an IPN payload without a val_id", async () => {
        const { res, captured } = createResponse();

        await handleIpnCallback(
            createRequest({ tran_id: "PAY-CONTROLLER-1" }),
            res,
            next
        );

        assert.equal(captured.json?.statusCode, 400);
    });

    it("redirects a fail callback without a transaction id", async () => {
        const { res, captured } = createResponse();

        await handleFailCallback(
            createRequest({ status: "FAILED" }),
            res,
            next
        );

        assertInvalidRedirect(captured);
    });

    it("redirects a cancel callback without a transaction id", async () => {
        const { res, captured } = createResponse();

        await handleCancelCallback(
            createRequest({ status: "CANCELLED" }),
            res,
            next
        );

        assertInvalidRedirect(captured);
    });
});
