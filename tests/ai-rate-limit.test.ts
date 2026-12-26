import assert from "node:assert/strict";
import type { Server } from "node:http";
import { describe, it } from "node:test";

import express, { type Request, type Response } from "express";

import { createInMemoryRateLimiter } from "../src/middleware/rateLimit.js";
import globalErrorHandler from "../src/middleware/globalErrorHandler.js";

import aiRoutes, {
    AI_CHAT_RATE_LIMIT_MAX,
} from "../src/routes/ai.routes.js";

const createContext = (ip: string) => {
    const captured: {
        statusCode: number;
        body: unknown;
        headers: Map<string, string>;
        nextCalled: boolean;
    } = {
        statusCode: 200,
        body: undefined,
        headers: new Map(),
        nextCalled: false,
    };

    const req = { ip, socket: {} } as unknown as Request;

    const res = {
        setHeader(name: string, value: string) {
            captured.headers.set(name, value);
            return res;
        },
        status(code: number) {
            captured.statusCode = code;
            return res;
        },
        json(body: unknown) {
            captured.body = body;
            return res;
        },
    } as unknown as Response;

    const next = () => {
        captured.nextCalled = true;
    };

    return { req, res, next, captured };
};

const callLimiter = (
    limiter: ReturnType<typeof createInMemoryRateLimiter>,
    ip: string
) => {
    const context = createContext(ip);

    limiter(context.req, context.res, context.next);

    return context.captured;
};

describe("in-memory AI rate limiter", () => {
    it("allows requests within the limit", () => {
        const limiter = createInMemoryRateLimiter({
            windowMs: 60_000,
            max: 3,
        });

        for (let index = 0; index < 3; index += 1) {
            const captured = callLimiter(limiter, "203.0.113.1");

            assert.equal(captured.nextCalled, true);
            assert.equal(captured.statusCode, 200);
        }
    });

    it("returns a consistent 429 after the limit", () => {
        const limiter = createInMemoryRateLimiter({
            windowMs: 60_000,
            max: 1,
            message: "Too many AI requests. Please try again later.",
        });

        assert.equal(callLimiter(limiter, "203.0.113.2").nextCalled, true);

        const limited = callLimiter(limiter, "203.0.113.2");

        assert.equal(limited.nextCalled, false);
        assert.equal(limited.statusCode, 429);
        assert.deepEqual(limited.body, {
            success: false,
            message: "Too many AI requests. Please try again later.",
        });
        assert.ok(Number(limited.headers.get("Retry-After")) >= 1);
    });

    it("keeps separate buckets per IP", () => {
        const limiter = createInMemoryRateLimiter({
            windowMs: 60_000,
            max: 1,
        });

        assert.equal(callLimiter(limiter, "203.0.113.3").nextCalled, true);
        assert.equal(callLimiter(limiter, "203.0.113.3").statusCode, 429);

        // Another IP is unaffected.
        assert.equal(callLimiter(limiter, "203.0.113.4").nextCalled, true);
    });

    it("resets after the window", () => {
        let currentTime = 1_000_000;

        const limiter = createInMemoryRateLimiter({
            windowMs: 60_000,
            max: 1,
            now: () => currentTime,
        });

        assert.equal(callLimiter(limiter, "203.0.113.5").nextCalled, true);
        assert.equal(callLimiter(limiter, "203.0.113.5").statusCode, 429);

        currentTime += 60_001;

        assert.equal(callLimiter(limiter, "203.0.113.5").nextCalled, true);
    });
});

describe("AI chat route rate limit over HTTP", () => {
    it("limits the AI route and leaves other routes unaffected", async () => {
        const app = express();

        app.use(express.json());
        app.use("/api/ai", aiRoutes);
        app.get("/api/health", (_req, res) => {
            res.status(200).json({ success: true });
        });
        app.use(globalErrorHandler);

        const server = await new Promise<Server>((resolve) => {
            const instance = app.listen(0, () => resolve(instance));
        });

        const originalApiKey = process.env.GEMINI_API_KEY;

        try {
            const address = server.address();

            assert.ok(address && typeof address === "object");

            const baseUrl = `http://127.0.0.1:${address.port}`;
            const payload = JSON.stringify({
                messages: [{ role: "user", content: "Hello" }],
            });

            // No key configured: requests pass the limiter and fail in the
            // controller with 503 (the limiter is applied first).
            delete process.env.GEMINI_API_KEY;

            for (let index = 0; index < AI_CHAT_RATE_LIMIT_MAX; index += 1) {
                const response = await fetch(`${baseUrl}/api/ai/chat`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: payload,
                });

                assert.notEqual(
                    response.status,
                    429,
                    `request ${index + 1} should be within the limit`
                );
                assert.equal(response.status, 503);
            }

            const limited = await fetch(`${baseUrl}/api/ai/chat`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    // Must be ignored: the app does not trust proxy headers.
                    "X-Forwarded-For": "198.51.100.77",
                },
                body: payload,
            });

            assert.equal(limited.status, 429);
            assert.deepEqual(await limited.json(), {
                success: false,
                message: "Too many AI requests. Please try again later.",
            });
            assert.ok(limited.headers.get("retry-after"));

            // A different route is not rate limited.
            const health = await fetch(`${baseUrl}/api/health`);

            assert.equal(health.status, 200);
            assert.deepEqual(await health.json(), { success: true });
        } finally {
            if (originalApiKey === undefined) {
                delete process.env.GEMINI_API_KEY;
            } else {
                process.env.GEMINI_API_KEY = originalApiKey;
            }

            await new Promise<void>((resolve, reject) => {
                server.close((error) =>
                    error ? reject(error) : resolve()
                );
            });
        }
    });
});
