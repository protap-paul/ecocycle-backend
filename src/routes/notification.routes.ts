import { Router } from "express";

import verifyToken from "../middleware/verifyToken.js";

import {
    getUnreadNotificationCount,
    listMyNotifications,
    markAllNotificationsAsRead,
    markNotificationAsRead,
} from "../controllers/notification.controller.js";

const router = Router();

// Every notification route is scoped to the authenticated user
router.use(verifyToken);

// GET: The current user's notifications (paginated, filterable)
router.get("/", listMyNotifications);

// GET: Unread badge count for the current user
router.get("/unread-count", getUnreadNotificationCount);

// PATCH: Mark every notification as read (must be before /:id/read)
router.patch("/read-all", markAllNotificationsAsRead);

// PATCH: Mark one owned notification as read
router.patch("/:id/read", markNotificationAsRead);

export default router;
