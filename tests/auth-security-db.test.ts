import "dotenv/config";

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { NextFunction, Request, Response } from "express";

import mongoose, { Types } from "mongoose";

import { disconnectAuthDB } from "../src/config/auth-database.js";
import { markPasswordChanged } from "../src/controllers/operator.controller.js";
import { resolveActiveAuthUser } from "../src/middleware/verifyToken.js";
import OperatorUserModel from "../src/models/operator-user.model.js";

const TEST_DB_NAME = "ecocycle_payment_test";
const MONGODB_URI = process.env.MONGODB_URI;
const shouldRun =
    process.env.RUN_PAYMENT_DB_TESTS === "1" && Boolean(MONGODB_URI);

const makeResponse = () => {
    let statusCode = 200;
    let body: unknown = null;

    const res = {
        status(code: number) {
            statusCode = code;
            return this;
        },
        json(payload: unknown) {
            body = payload;
            return this;
        },
    };

    return {
        res: res as unknown as Response,
        getStatus: () => statusCode,
        getBody: () => body as { success: boolean; message: string } | null,
    };
};

describe(
    "authentication hardening with MongoDB",
    { skip: !shouldRun && "Set RUN_PAYMENT_DB_TESTS=1 with MONGODB_URI to run." },
    () => {
        before(async () => {
            await mongoose.connect(MONGODB_URI!, {
                dbName: TEST_DB_NAME,
            });
        });

        after(async () => {
            await mongoose.connection.close();
            await disconnectAuthDB();
        });

        it("revokes JWT authorization immediately when an account is deactivated", async () => {
            const userId = new Types.ObjectId();
            const email = `active-${randomBytes(4).toString("hex")}@example.com`;

            await OperatorUserModel.create({
                _id: userId,
                name: "Active Operator",
                email,
                role: "operator",
                isActive: true,
                mustChangePassword: true,
                createdAt: new Date(),
                updatedAt: new Date(),
            });

            try {
                const users = mongoose.connection.collection("user");

                assert.equal(
                    await resolveActiveAuthUser(
                        userId.toString(),
                        "operator",
                        users
                    ),
                    true
                );

                assert.equal(
                    await resolveActiveAuthUser(
                        userId.toString(),
                        "customer",
                        users
                    ),
                    false
                );

                await OperatorUserModel.updateOne(
                    { _id: userId },
                    { $set: { isActive: false } }
                );

                assert.equal(
                    await resolveActiveAuthUser(
                        userId.toString(),
                        "operator",
                        users
                    ),
                    false
                );
            } finally {
                await OperatorUserModel.deleteOne({ _id: userId });
            }
        });

        it("rejects password-changed requests without verified credentials", async () => {
            const userId = new Types.ObjectId().toString();
            const harness = makeResponse();
            const req = {
                user: { id: userId, role: "operator" as const },
                headers: {},
                body: {},
            } as unknown as Request;

            await markPasswordChanged(
                req,
                harness.res,
                (() => {}) as NextFunction
            );

            assert.equal(harness.getStatus(), 400);
            assert.equal(harness.getBody()?.success, false);

            const stillRequired = await OperatorUserModel.findById(userId);
            assert.equal(stillRequired, null);
        });
    }
);
