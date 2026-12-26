import type { Request, RequestHandler } from "express";

export interface InMemoryRateLimitOptions {
    windowMs: number;
    max: number;
    message?: string;
    // Defaults to Express's req.ip. No client-supplied header is trusted
    // unless the app explicitly enables a trusted proxy.
    keyGenerator?: (req: Request) => string;
    // Injectable clock for deterministic tests.
    now?: () => number;
}

interface RateLimitBucket {
    count: number;
    resetAt: number;
}

/**
 * Small in-memory fixed-window rate limiter.
 *
 * Process-local by design: it protects a single backend instance without
 * Redis or another external service. Expired buckets are swept lazily so the
 * map cannot grow without bound.
 */
export const createInMemoryRateLimiter = (
    options: InMemoryRateLimitOptions
): RequestHandler => {
    const {
        windowMs,
        max,
        message = "Too many requests. Please try again later.",
        keyGenerator = (req) =>
            req.ip ?? req.socket.remoteAddress ?? "unknown",
        now = Date.now,
    } = options;

    const buckets = new Map<string, RateLimitBucket>();

    let lastSweepAt = now();

    const sweepExpiredBuckets = (currentTime: number): void => {
        if (currentTime - lastSweepAt < windowMs) {
            return;
        }

        for (const [key, bucket] of buckets) {
            if (bucket.resetAt <= currentTime) {
                buckets.delete(key);
            }
        }

        lastSweepAt = currentTime;
    };

    return (req, res, next) => {
        const currentTime = now();

        sweepExpiredBuckets(currentTime);

        const key = keyGenerator(req);
        const existing = buckets.get(key);

        const bucket =
            !existing || existing.resetAt <= currentTime
                ? { count: 0, resetAt: currentTime + windowMs }
                : existing;

        bucket.count += 1;
        buckets.set(key, bucket);

        if (bucket.count > max) {
            // Standard retry hint only; no limiter counters or keys leak.
            res.setHeader(
                "Retry-After",
                String(
                    Math.max(
                        1,
                        Math.ceil(
                            (bucket.resetAt - currentTime) / 1000
                        )
                    )
                )
            );

            res.status(429).json({
                success: false,
                message,
            });
            return;
        }

        next();
    };
};
