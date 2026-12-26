import type { Request, RequestHandler } from "express";

import * as notificationService from "../services/notification.service.js";

import { listNotificationsQuerySchema } from "../validators/notification.validator.js";

const requireUserId = (req: Request): string | null =>
    req.user ? req.user.id : null;

const getNotificationId = (req: Request): string => {
    const rawId = req.params.id;

    return Array.isArray(rawId) ? (rawId[0] ?? "") : (rawId ?? "");
};

// GET /api/notifications
export const listMyNotifications: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const userId = requireUserId(req);

        if (!userId) {
            res.status(401).json({
                success: false,
                message: "Authentication is required.",
            });
            return;
        }

        const validationResult = listNotificationsQuerySchema.safeParse(
            req.query
        );

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid notification query parameters.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const result =
            await notificationService.listNotificationsForUser(
                userId,
                validationResult.data
            );

        res.status(200).json({
            success: true,
            message: "Notifications retrieved successfully.",
            data: result.notifications,
            total: result.total,
            unreadCount: result.unreadCount,
            pagination: result.pagination,
        });
    } catch (error) {
        next(error);
    }
};

// GET /api/notifications/unread-count
export const getUnreadNotificationCount: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const userId = requireUserId(req);

        if (!userId) {
            res.status(401).json({
                success: false,
                message: "Authentication is required.",
            });
            return;
        }

        const unreadCount =
            await notificationService.getUnreadNotificationCount(userId);

        res.status(200).json({
            success: true,
            message: "Unread notification count retrieved successfully.",
            data: { unreadCount },
        });
    } catch (error) {
        next(error);
    }
};

// PATCH /api/notifications/read-all
export const markAllNotificationsAsRead: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const userId = requireUserId(req);

        if (!userId) {
            res.status(401).json({
                success: false,
                message: "Authentication is required.",
            });
            return;
        }

        const updatedCount =
            await notificationService.markAllNotificationsAsRead(userId);

        res.status(200).json({
            success: true,
            message: `${updatedCount} notification(s) marked as read.`,
            data: { updatedCount },
        });
    } catch (error) {
        next(error);
    }
};

// PATCH /api/notifications/:id/read
export const markNotificationAsRead: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const userId = requireUserId(req);

        if (!userId) {
            res.status(401).json({
                success: false,
                message: "Authentication is required.",
            });
            return;
        }

        const notification =
            await notificationService.markNotificationAsRead(
                userId,
                getNotificationId(req)
            );

        res.status(200).json({
            success: true,
            message: "Notification marked as read.",
            data: notification,
        });
    } catch (error) {
        next(error);
    }
};
