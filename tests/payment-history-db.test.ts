import "dotenv/config";

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";

import mongoose, { Types } from "mongoose";

import type { NextFunction, Request, Response } from "express";

import CollectionRequestModel from "../src/models/collection-request.model.js";
import PaymentModel from "../src/models/payment.model.js";

import AppError from "../src/utils/AppError.js";

import {
    getRequestPayments,
    listPayments,
} from "../src/controllers/customer-payment.controller.js";

import {
    getCustomerRequestPayments,
    listCustomerPayments,
} from "../src/services/payment.service.js";

import type {
    PaymentAttemptStatus,
    PaymentDocument,
} from "../src/types/payment.js";

const TEST_DB_NAME = "ecocycle_payment_test";

const MONGODB_URI = process.env.MONGODB_URI;

const shouldRun =
    process.env.RUN_PAYMENT_DB_TESTS === "1" && Boolean(MONGODB_URI);

const buildTransactionId = (): string =>
    `PAY-HIST-${randomBytes(5).toString("hex").toUpperCase()}`;

const createRequest = async () => {
    const customerId = new Types.ObjectId();

    const request = await CollectionRequestModel.create({
        requestNumber: `ECO-TEST-${randomBytes(4)
            .toString("hex")
            .toUpperCase()}`,
        customerId,
        customerSnapshot: {
            name: "Test Customer",
            email: "customer@example.com",
            phoneNumber: "01700000000",
        },
        items: [
            {
                categoryId: new Types.ObjectId(),
                name: "Plastic",
                image: "https://example.com/plastic.jpg",
                pricePerKg: 10,
                acceptedWaste: ["Bottle"],
                estimatedWeight: 5,
                estimatedFee: 50,
                actualWeight: 10,
            },
        ],
        pickupAddress: "12 Test Road, Dhaka",
        serviceAreaSnapshot: {
            areaId: new Types.ObjectId(),
            name: "Test Area",
            city: "Dhaka",
        },
        preferredPickupDate: new Date(),
        preferredPickupTime: "08:00 AM - 10:00 AM",
        description: null,
        wasteImages: [],
        pickupInstructions: null,
        estimatedFee: 50,
        finalFee: 100,
        status: "AWAITING_PAYMENT",
        paymentStatus: "PENDING",
    });

    return { request, customerId };
};

const createPayment = async (input: {
    requestId: Types.ObjectId;
    customerId: Types.ObjectId;
    status?: PaymentAttemptStatus;
    createdAt?: Date;
}) =>
    PaymentModel.create({
        requestId: input.requestId,
        customerId: input.customerId,
        transactionId: buildTransactionId(),
        amount: 100,
        currency: "BDT",
        gateway: "SSLCOMMERZ",
        status: input.status ?? "PENDING",
        gatewaySessionKey: "internal-session-key",
        gatewayUrl:
            "https://sandbox.sslcommerz.com/gwprocess/v4/payment.php",
        expiresAt: new Date(Date.now() + 60_000),
        valId:
            input.status === "VERIFIED" || input.status === "SUCCESS"
                ? "VAL-INTERNAL-1"
                : null,
        gatewayStatus:
            input.status === "VERIFIED" || input.status === "SUCCESS"
                ? "VALID"
                : null,
        bankTransactionId:
            input.status === "VERIFIED" || input.status === "SUCCESS"
                ? "BANK-INTERNAL-1"
                : null,
        verifiedAt:
            input.status === "VERIFIED" || input.status === "SUCCESS"
                ? new Date()
                : null,
        reconciliationReason: "internal reconciliation note",
        ...(input.createdAt ? { createdAt: input.createdAt } : {}),
    });

const expectAppError = (statusCode: number) => (error: unknown) => {
    assert.ok(error instanceof AppError, `Expected AppError, got ${error}`);
    assert.equal(error.statusCode, statusCode);
    return true;
};

const createResponse = () => {
    const captured: {
        json?: { statusCode: number; body: unknown };
    } = {};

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
    } as unknown as Response;

    return { res, captured };
};

describe(
    "customer payment history with MongoDB",
    {
        skip: shouldRun
            ? false
            : "Set RUN_PAYMENT_DB_TESTS=1 with MONGODB_URI to run.",
    },
    () => {
        before(async () => {
            await mongoose.connect(MONGODB_URI as string, {
                dbName: TEST_DB_NAME,
            });

            await mongoose.connection.dropDatabase();
            await PaymentModel.init();
        });

        after(async () => {
            if (mongoose.connection.readyState === 1) {
                await mongoose.connection.dropDatabase();
            }

            await mongoose.disconnect();
        });

        beforeEach(async () => {
            await Promise.all([
                PaymentModel.deleteMany({}),
                CollectionRequestModel.deleteMany({}),
            ]);
        });

        it("lists only the authenticated customer's payments", async () => {
            const first = await createRequest();
            const second = await createRequest();

            await createPayment({
                requestId: first.request._id,
                customerId: first.customerId,
                status: "PENDING",
            });
            await createPayment({
                requestId: first.request._id,
                customerId: first.customerId,
                status: "FAILED",
            });
            await createPayment({
                requestId: second.request._id,
                customerId: second.customerId,
                status: "PENDING",
            });

            const result = await listCustomerPayments(
                first.customerId.toString(),
                { page: 1, limit: 10 }
            );

            assert.equal(result.payments.length, 2);
            assert.equal(result.pagination.total, 2);

            for (const payment of result.payments) {
                assert.equal(
                    payment.requestId,
                    first.request._id.toString()
                );
                assert.equal(
                    payment.requestNumber,
                    first.request.requestNumber
                );
                assert.equal(payment.requestStatus, "AWAITING_PAYMENT");
                assert.equal(payment.requestPaymentStatus, "PENDING");
                assert.equal(payment.currency, "BDT");
                assert.equal(payment.gateway, "SSLCOMMERZ");

                const serialized = JSON.stringify(payment);

                for (const internalField of [
                    "gatewaySessionKey",
                    "gatewayUrl",
                    "valId",
                    "bankTransactionId",
                    "reconciliationReason",
                    "failureReason",
                ]) {
                    assert.equal(
                        serialized.includes(internalField),
                        false,
                        `${internalField} must not be exposed`
                    );
                }
            }
        });

        it("paginates payment history", async () => {
            const { request, customerId } = await createRequest();

            for (let index = 0; index < 3; index += 1) {
                await createPayment({
                    requestId: request._id,
                    customerId,
                    status: "FAILED",
                    createdAt: new Date(Date.now() + index * 1000),
                });
            }

            const firstPage = await listCustomerPayments(
                customerId.toString(),
                { page: 1, limit: 2 }
            );

            assert.equal(firstPage.payments.length, 2);
            assert.equal(firstPage.pagination.total, 3);
            assert.equal(firstPage.pagination.totalPages, 2);
            assert.equal(firstPage.pagination.hasNextPage, true);
            assert.equal(firstPage.pagination.hasPreviousPage, false);

            const secondPage = await listCustomerPayments(
                customerId.toString(),
                { page: 2, limit: 2 }
            );

            assert.equal(secondPage.payments.length, 1);
            assert.equal(secondPage.pagination.hasNextPage, false);
            assert.equal(secondPage.pagination.hasPreviousPage, true);
        });

        it("returns an empty history for a customer with no payments", async () => {
            const result = await listCustomerPayments(
                new Types.ObjectId().toString(),
                { page: 1, limit: 10 }
            );

            assert.deepEqual(result.payments, []);
            assert.equal(result.pagination.total, 0);
            assert.equal(result.pagination.totalPages, 1);
        });

        it("returns one owned request with every payment state", async () => {
            const { request, customerId } = await createRequest();

            for (const status of [
                "SUCCESS",
                "VERIFIED",
                "PENDING",
                "FAILED",
                "CANCELLED",
            ] as const) {
                await createPayment({
                    requestId: request._id,
                    customerId,
                    status,
                });
            }

            const result = await getCustomerRequestPayments(
                customerId.toString(),
                request._id.toString()
            );

            assert.equal(result.request.id, request._id.toString());
            assert.equal(
                result.request.requestNumber,
                request.requestNumber
            );
            assert.equal(result.request.status, "AWAITING_PAYMENT");
            assert.equal(result.request.paymentStatus, "PENDING");
            assert.equal(result.request.finalFee, 100);

            assert.deepEqual(
                result.payments.map((payment) => payment.status).sort(),
                [
                    "CANCELLED",
                    "FAILED",
                    "PENDING",
                    "SUCCESS",
                    "VERIFIED",
                ]
            );
        });

        it("hides another customer's request payments behind 404", async () => {
            const first = await createRequest();
            const second = await createRequest();

            await createPayment({
                requestId: first.request._id,
                customerId: first.customerId,
                status: "PENDING",
            });

            await assert.rejects(
                getCustomerRequestPayments(
                    second.customerId.toString(),
                    first.request._id.toString()
                ),
                expectAppError(404)
            );
        });

        it("rejects an invalid request id", async () => {
            const { customerId } = await createRequest();

            await assert.rejects(
                getCustomerRequestPayments(
                    customerId.toString(),
                    "not-an-object-id"
                ),
                expectAppError(400)
            );
        });

        it("never exposes internal gateway data in stored documents", async () => {
            const { request, customerId } = await createRequest();

            const payment = await createPayment({
                requestId: request._id,
                customerId,
                status: "VERIFIED",
            });

            const stored = await PaymentModel.findById(
                payment._id
            ).lean<PaymentDocument>();

            assert.ok(stored);
            // select:false fields are excluded by default
            assert.equal("gatewaySessionKey" in stored, false);
        });

        it("returns an empty page past the last page", async () => {
            const { request, customerId } = await createRequest();

            for (let index = 0; index < 3; index += 1) {
                await createPayment({
                    requestId: request._id,
                    customerId,
                    status: "FAILED",
                });
            }

            const result = await listCustomerPayments(
                customerId.toString(),
                { page: 5, limit: 2 }
            );

            assert.equal(result.payments.length, 0);
            assert.equal(result.pagination.page, 5);
            assert.equal(result.pagination.totalPages, 2);
            assert.equal(result.pagination.hasNextPage, false);
            assert.equal(result.pagination.hasPreviousPage, true);
        });

        it("requires authentication for the payment history controller", async () => {
            const { res, captured } = createResponse();

            await listPayments(
                { query: {} } as Request,
                res,
                (() => {}) as NextFunction
            );

            assert.equal(captured.json?.statusCode, 401);
        });

        it("rejects an invalid payment history query", async () => {
            const { res, captured } = createResponse();

            await listPayments(
                {
                    user: {
                        id: new Types.ObjectId().toString(),
                        role: "customer",
                    },
                    query: { limit: "500" },
                } as unknown as Request,
                res,
                (() => {}) as NextFunction
            );

            assert.equal(captured.json?.statusCode, 400);
        });

        it("hides another customer's attempts at the controller", async () => {
            const first = await createRequest();
            const second = await createRequest();

            const { res } = createResponse();

            let nextError: unknown;

            await getRequestPayments(
                {
                    user: {
                        id: second.customerId.toString(),
                        role: "customer",
                    },
                    params: {
                        requestId: first.request._id.toString(),
                    },
                } as unknown as Request,
                res,
                ((error?: unknown) => {
                    nextError = error;
                }) as NextFunction
            );

            assert.ok(nextError instanceof AppError);
            assert.equal(nextError.statusCode, 404);
        });

        it("returns owned request payments through the controller", async () => {
            const { request, customerId } = await createRequest();

            await createPayment({
                requestId: request._id,
                customerId,
                status: "PENDING",
            });

            const { res, captured } = createResponse();

            await getRequestPayments(
                {
                    user: {
                        id: customerId.toString(),
                        role: "customer",
                    },
                    params: {
                        requestId: request._id.toString(),
                    },
                } as unknown as Request,
                res,
                (() => {}) as NextFunction
            );

            assert.equal(captured.json?.statusCode, 200);

            const body = captured.json?.body as {
                data: {
                    request: { id: string };
                    payments: unknown[];
                };
            };

            assert.equal(body.data.request.id, request._id.toString());
            assert.equal(body.data.payments.length, 1);
        });
    }
);
