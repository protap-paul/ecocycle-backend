import mongoose, { Schema, type Model } from "mongoose";

import {
    NOTIFICATION_RECIPIENT_ROLES,
    NOTIFICATION_TYPES,
    type NotificationDocument,
} from "../types/notification.js";

const notificationSchema = new Schema<NotificationDocument>(
    {
        userId: {
            type: Schema.Types.ObjectId,
            required: true,
            ref: "User",
        },

        recipientRole: {
            type: String,
            required: true,
            enum: [...NOTIFICATION_RECIPIENT_ROLES],
        },

        type: {
            type: String,
            required: true,
            enum: [...NOTIFICATION_TYPES],
        },

        title: {
            type: String,
            required: true,
            trim: true,
            maxlength: 120,
        },

        message: {
            type: String,
            required: true,
            trim: true,
            maxlength: 500,
        },

        requestId: {
            type: Schema.Types.ObjectId,
            default: null,
            ref: "CollectionRequest",
        },

        requestNumber: {
            type: String,
            default: null,
            trim: true,
            maxlength: 30,
        },

        dedupeKey: {
            type: String,
            required: true,
            trim: true,
            maxlength: 200,
        },

        isRead: {
            type: Boolean,
            default: false,
        },

        readAt: {
            type: Date,
            default: null,
        },
    },
    {
        timestamps: true,
        versionKey: false,
        collection: "notifications",
    }
);

// Idempotent delivery: a retried insert can never duplicate a notification
notificationSchema.index({ dedupeKey: 1 }, { unique: true });

// Inbox queries per user
notificationSchema.index({ userId: 1, createdAt: -1 });
notificationSchema.index({ userId: 1, isRead: 1, createdAt: -1 });
notificationSchema.index({ requestId: 1 });

const NotificationModel: Model<NotificationDocument> =
    (mongoose.models.Notification as
        | Model<NotificationDocument>
        | undefined) ??
    mongoose.model<NotificationDocument>(
        "Notification",
        notificationSchema
    );

export default NotificationModel;
