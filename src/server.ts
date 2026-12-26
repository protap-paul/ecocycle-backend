import "dotenv/config";

import type { Server } from "node:http";
import mongoose from "mongoose";

import app from "./app.js";
import connectDB from "./config/database.js";
import {
    connectAuthDB,
    disconnectAuthDB,
} from "./config/auth-database.js";

const PORT = Number(process.env.PORT) || 5000;

let server: Server | undefined;
let isShuttingDown = false;

const startServer = async (): Promise<void> => {
    try {
        // Connect application database
        await connectDB();

        // Connect Better Auth database
        await connectAuthDB();

        // Start HTTP server only after both connections succeed
        server = app.listen(PORT, () => {
            console.log(`EcoCycle API is running on port ${PORT}`);
        });
    } catch (error) {
        console.error("Server startup failed:", error);

        await Promise.allSettled([
            mongoose.disconnect(),
            disconnectAuthDB(),
        ]);

        process.exit(1);
    }
};

const shutdownServer = async (signal: string): Promise<void> => {
    if (isShuttingDown) {
        return;
    }

    isShuttingDown = true;

    console.log(`${signal} received. Shutting down gracefully...`);

    try {
        // Stop accepting new requests and wait for existing requests
        if (server) {
            await new Promise<void>((resolve, reject) => {
                server?.close((error) => {
                    if (error) {
                        reject(error);
                        return;
                    }

                    resolve();
                });
            });
        }

        // Disconnect both database connections
        const results = await Promise.allSettled([
            mongoose.disconnect(),
            disconnectAuthDB(),
        ]);

        const failedConnections = results.filter(
            (result) => result.status === "rejected"
        );

        if (failedConnections.length > 0) {
            for (const result of failedConnections) {
                if (result.status === "rejected") {
                    console.error(
                        "Database disconnection failed:",
                        result.reason
                    );
                }
            }

            process.exitCode = 1;
        } else {
            console.log("All database connections closed successfully");
        }
    } catch (error) {
        console.error("Graceful shutdown failed:", error);
        process.exitCode = 1;
    }
};

process.on("SIGINT", () => {
    void shutdownServer("SIGINT");
});

process.on("SIGTERM", () => {
    void shutdownServer("SIGTERM");
});

void startServer();