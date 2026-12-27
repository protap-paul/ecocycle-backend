import "dotenv/config";

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";

import mongoose, { Types } from "mongoose";

import { disconnectAuthDB } from "../src/config/auth-database.js";
import CollectionRequestModel from "../src/models/collection-request.model.js";
import NotificationModel from "../src/models/notification.model.js";
import OperatorUserModel from "../src/models/operator-user.model.js";
import {
    cancelAdminCollectionRequest,
} from "../src/services/collection-request.service.js";
import AppError from "../src/utils/AppError.js";

const TEST_DB_NAME = "ecocycle_payment_test";
const MONGODB_URI = process.env.MONGODB_URI;
const shouldRun =
    process.env.RUN_PAYMENT_DB_TESTS === "1" && Boolean(MONGODB_URI);

const createRequest = async (status: string) => {
    const customerId = new Types.ObjectId();
    const operatorId = new Types.ObjectId();

    return CollectionRequestModel.create({
        requestNumber: `ECO-CAN-${randomBytes(4)
            .toString("hex")
            .toUpperCase()}`,
        customerId,
        customerSnapshot: {
            name: "Cancel Customer",
            email: "cancel@example.com",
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
        status,
        paymentStatus: "UNPAID",
        operatorId,
        timeline: [
            {
                status,
                message: "Seeded status",
                actorRole: "admin",
                actorId: new Types.ObjectId().toString(),
                createdAt: new Date(),
            },
        ],
    });
};

describe(
    "admin pre-collection cancellation",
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

        it("cancels a SCHEDULED request, records the reason and notifies customer/operator", async () => {
            const request = await createRequest("SCHEDULED");
            const adminId = new Types.ObjectId().toString();

            try {
                const result = await cancelAdminCollectionRequest(
                    adminId,
                    request._id.toString(),
                    "Pickup area temporarily unreachable"
                );

                assert.equal(result.request.status, "CANCELLED");

                const timelineEntry = result.request.timeline.find(
                    (entry) => entry.status === "CANCELLED"
                );

                assert.ok(timelineEntry);
                assert.equal(timelineEntry.actorRole, "admin");
                assert.match(
                    timelineEntry.message,
                    /Pickup area temporarily unreachable/
                );

                const notifications = await NotificationModel.find({
                    requestId: request._id,
                    type: "REQUEST_CANCELLED",
                }).lean();

                assert.ok(
                    notifications.some((n) =>
                        n.userId.equals(request.customerId)
                    )
                );
                assert.ok(
                    notifications.some((n) => n.userId.equals(request.operatorId))
                );
            } finally {
                await CollectionRequestModel.deleteOne({ _id: request._id });
                await NotificationModel.deleteMany({
                    requestId: request._id,
                });
            }
        });

        it("blocks cancellation after collection has started", async () => {
            const request = await createRequest("AWAITING_PAYMENT");

            try {
                await assert.rejects(
                    cancelAdminCollectionRequest(
                        new Types.ObjectId().toString(),
                        request._id.toString()
                    ),
                    (error: unknown) =>
                        error instanceof AppError &&
                        error.statusCode === 409
                );
            } finally {
                await CollectionRequestModel.deleteOne({ _id: request._id });
            }
        });
    }
);
