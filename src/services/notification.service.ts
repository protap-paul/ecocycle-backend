import { Types, type ClientSession } from "mongoose";

import NotificationModel from "../models/notification.model.js";
import OperatorUserModel from "../models/operator-user.model.js";
import AppError from "../utils/AppError.js";
import { sessionOptions } from "../utils/transaction.js";

import type { ListNotificationsQuery } from "../validators/notification.validator.js";

import type {
    NotificationDocument,
    NotificationItem,
    NotificationListResult,
    NotificationRecipientRole,
    NotificationType,
} from "../types/notification.js";

const MAX_DELIVERY_ATTEMPTS = 3;
const RETRY_BASE_DELAY_MS = 100;

const delay = (milliseconds: number): Promise<void> =>
    new Promise((resolve) => {
        setTimeout(resolve, milliseconds);
    });

export interface CreateNotificationInput {
    userId: Types.ObjectId;
    recipientRole: NotificationRecipientRole;
    type: NotificationType;
    title: string;
    message: string;
    requestId: Types.ObjectId | null;
    requestNumber: string | null;
    dedupeKey: string;
}

// Every Admin receives a copy, except the Admin performing the action.
export const getAdminRecipients = async (
    excludedAdminId: Types.ObjectId | null,
    session: ClientSession | null
): Promise<Types.ObjectId[]> => {
    const admins = await OperatorUserModel.find(
        { role: "admin" },
        { _id: 1 },
        sessionOptions(session)
    ).lean<Array<{ _id: Types.ObjectId }>>();

    return admins
        .map((admin) => admin._id)
        .filter(
            (adminId) =>
                !excludedAdminId || !adminId.equals(excludedAdminId)
        );
};

// Deterministic key that makes notification delivery idempotent
export const buildNotificationDedupeKey = (
    requestId: Types.ObjectId,
    type: NotificationType,
    userId: Types.ObjectId,
    eventTimestamp: Date
): string =>
    `${requestId.toString()}:${type}:${userId.toString()}:${eventTimestamp.getTime()}`;

const toNotificationItem = (
    notification: NotificationDocument
): NotificationItem => ({
    id: notification._id.toString(),
    type: notification.type,
    title: notification.title,
    message: notification.message,
    requestId: notification.requestId
        ? notification.requestId.toString()
        : null,
    requestNumber: notification.requestNumber ?? null,
    isRead: notification.isRead === true,
    readAt: notification.readAt
        ? new Date(notification.readAt).toISOString()
        : null,
    createdAt: new Date(notification.createdAt).toISOString(),
});

/**
 * Persists notifications.
 *
 * - Inside a transaction (`session` provided) the inserts join the same
 *   transaction as the main workflow update: notifications can never exist
 *   without the successful operation, and the operation cannot succeed
 *   without its notifications.
 * - Outside a transaction the delivery is retried with exponential backoff.
 *   Upserts on the unique `dedupeKey` make every retry idempotent, so a
 *   partially applied batch is safely completed instead of duplicated.
 */
export const createNotifications = async (
    inputs: CreateNotificationInput[],
    session: ClientSession | null = null
): Promise<number> => {
    if (inputs.length === 0) {
        return 0;
    }

    const operations = inputs.map((input) => ({
        updateOne: {
            filter: { dedupeKey: input.dedupeKey },
            update: {
                $setOnInsert: {
                    userId: input.userId,
                    recipientRole: input.recipientRole,
                    type: input.type,
                    title: input.title,
                    message: input.message,
                    requestId: input.requestId,
                    requestNumber: input.requestNumber,
                    dedupeKey: input.dedupeKey,
                    isRead: false,
                    readAt: null,
                },
            },
            upsert: true,
        },
    }));

    if (session) {
        await NotificationModel.bulkWrite(operations, {
            ordered: true,
            session,
        });

        return inputs.length;
    }

    let lastError: unknown;

    for (let attempt = 1; attempt <= MAX_DELIVERY_ATTEMPTS; attempt += 1) {
        try {
            await NotificationModel.bulkWrite(operations, {
                ordered: false,
            });

            return inputs.length;
        } catch (error) {
            lastError = error;

            if (attempt < MAX_DELIVERY_ATTEMPTS) {
                await delay(RETRY_BASE_DELAY_MS * 2 ** (attempt - 1));
            }
        }
    }

    console.error(
        "Notification delivery failed after retries:",
        lastError
    );

    return 0;
};

const parseUserId = (userId: string): Types.ObjectId => {
    if (!Types.ObjectId.isValid(userId)) {
        throw new AppError("Invalid user ID.", 400);
    }

    return new Types.ObjectId(userId);
};

export const listNotificationsForUser = async (
    userId: string,
    query: ListNotificationsQuery
): Promise<NotificationListResult> => {
    const userObjectId = parseUserId(userId);

    const filter: {
        userId: Types.ObjectId;
        isRead?: boolean;
    } = { userId: userObjectId };

    const readFilter =
        query.status === "unread"
            ? false
            : query.status === "read"
              ? true
              : query.unreadOnly
                ? false
                : undefined;

    if (readFilter !== undefined) {
        filter.isRead = readFilter;
    }

    const skip = (query.page - 1) * query.limit;

    const [notifications, total, unreadCount] = await Promise.all([
        NotificationModel.find(filter)
            .sort({ createdAt: -1, _id: -1 })
            .skip(skip)
            .limit(query.limit)
            .lean<NotificationDocument[]>(),

        NotificationModel.countDocuments(filter),

        NotificationModel.countDocuments({
            userId: userObjectId,
            isRead: false,
        }),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / query.limit));

    return {
        notifications: notifications.map(toNotificationItem),
        total,
        unreadCount,
        pagination: {
            page: query.page,
            limit: query.limit,
            total,
            totalPages,
            hasNextPage: query.page < totalPages,
            hasPreviousPage: query.page > 1,
        },
    };
};

export const getUnreadNotificationCount = async (
    userId: string
): Promise<number> => {
    const userObjectId = parseUserId(userId);

    return NotificationModel.countDocuments({
        userId: userObjectId,
        isRead: false,
    });
};

export const markNotificationAsRead = async (
    userId: string,
    notificationId: string
): Promise<NotificationItem> => {
    const userObjectId = parseUserId(userId);

    if (!Types.ObjectId.isValid(notificationId)) {
        throw new AppError("Invalid notification ID.", 400);
    }

    const notification = await NotificationModel.findOneAndUpdate(
        {
            _id: new Types.ObjectId(notificationId),
            userId: userObjectId,
        },
        {
            $set: {
                isRead: true,
                readAt: new Date(),
            },
        },
        { new: true }
    ).lean<NotificationDocument>();

    if (!notification) {
        throw new AppError("Notification not found.", 404);
    }

    return toNotificationItem(notification);
};

export const markAllNotificationsAsRead = async (
    userId: string
): Promise<number> => {
    const userObjectId = parseUserId(userId);

    const result = await NotificationModel.updateMany(
        { userId: userObjectId, isRead: false },
        {
            $set: {
                isRead: true,
                readAt: new Date(),
            },
        }
    );

    return result.modifiedCount;
};
