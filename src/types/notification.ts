import type { Types } from "mongoose";

// Recipients that can receive in-app notifications
export const NOTIFICATION_RECIPIENT_ROLES = [
    "customer",
    "operator",
    "admin",
] as const;

export type NotificationRecipientRole =
    (typeof NOTIFICATION_RECIPIENT_ROLES)[number];

// Notification types produced by the collection request workflow
export const NOTIFICATION_TYPES = [
    "REQUEST_SUBMITTED",
    "REQUEST_APPROVED",
    "REQUEST_REJECTED",
    "REQUEST_ASSIGNED",
    "REQUEST_REASSIGNED",
    "REQUEST_UNASSIGNED",
    "REQUEST_SCHEDULED",
    "REQUEST_COLLECTED",
    "REQUEST_CANCELLED",
    "PAYMENT_SUCCESS",
    "RECYCLING_COMPLETED",
] as const;

export type NotificationType =
    (typeof NOTIFICATION_TYPES)[number];

// Persistent notification document
export interface NotificationDocument {
    _id: Types.ObjectId;
    userId: Types.ObjectId;
    recipientRole: NotificationRecipientRole;
    type: NotificationType;
    title: string;
    message: string;
    requestId: Types.ObjectId | null;
    requestNumber: string | null;
    // Idempotency key so retried deliveries never create duplicates
    dedupeKey: string;
    isRead: boolean;
    readAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
}

// Public representation returned by the notification API
export interface NotificationItem {
    id: string;
    type: NotificationType;
    title: string;
    message: string;
    requestId: string | null;
    requestNumber: string | null;
    isRead: boolean;
    readAt: string | null;
    createdAt: string;
}

export interface NotificationPagination {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
}

export interface NotificationListResult {
    notifications: NotificationItem[];
    total: number;
    unreadCount: number;
    pagination: NotificationPagination;
}
