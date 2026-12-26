import { Router } from "express";

import verifyToken from "../middleware/verifyToken.js";
import requireRole from "../middleware/requireRole.js";

import {
    getDashboardCharts,
    getDashboardSummary,
} from "../controllers/admin-dashboard.controller.js";

const router = Router();

// Dashboard statistics are Admin-only
router.use(verifyToken, requireRole("admin"));

// GET: Nine summary cards
router.get("/summary", getDashboardSummary);

// GET: Five chart datasets (optional ?months=1..24, default 12)
router.get("/charts", getDashboardCharts);

export default router;
