import mongoose, { type ClientSession } from "mongoose";

// MongoDB transactions require a replica set / mongos. Local standalone
// instances used for development do not support them, so the workflow still
// works there by falling back to the same guarded, idempotent operations
// without a session.
const isTransactionUnsupported = (error: unknown): boolean => {
    if (typeof error !== "object" || error === null) {
        return false;
    }

    const code =
        "code" in error ? (error as { code?: unknown }).code : undefined;

    if (code === 20) {
        return true;
    }

    const message =
        "message" in error &&
        typeof (error as { message?: unknown }).message === "string"
            ? (error as { message: string }).message
            : "";

    return (
        /transaction numbers are only allowed/i.test(message) ||
        /transactions are not supported/i.test(message) ||
        /Transaction support is not available/i.test(message)
    );
};

/**
 * Runs `work` inside a MongoDB transaction when supported.
 *
 * The callback receives the active session (or `null` in fallback mode) and
 * must pass it to every database operation. `withTransaction` retries
 * transient transaction errors automatically.
 */
export const runInTransaction = async <T>(
    work: (session: ClientSession | null) => Promise<T>
): Promise<T> => {
    const session = await mongoose.startSession();

    try {
        let result: T | undefined;

        try {
            await session.withTransaction(async () => {
                result = await work(session);
            });

            return result as T;
        } catch (error) {
            if (!isTransactionUnsupported(error)) {
                throw error;
            }
        }

        // Standalone MongoDB fallback: rerun without a session.
        return await work(null);
    } finally {
        await session.endSession();
    }
};

// Convenience helper for spreading a session into Mongoose query options
export const sessionOptions = (
    session: ClientSession | null
): { session?: ClientSession } =>
    session ? { session } : {};
