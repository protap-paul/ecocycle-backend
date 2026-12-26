import { Router } from "express";

import verifyToken from "../middleware/verifyToken.js";
import requireRole from "../middleware/requireRole.js";

import {
    createRecyclingCenter,
    getRecyclingCenterById,
    listRecyclingCenters,
    updateRecyclingCenter,
    updateRecyclingCenterStatus,
} from "../controllers/admin-recycling-center.controller.js";

const router = Router();

// All recycling center management routes require an authenticated Admin.
router.use(verifyToken, requireRole("admin"));

// GET: Paginated, searchable, filterable recycling center list
router.get("/", listRecyclingCenters);

// GET: Single recycling center details
router.get("/:id", getRecyclingCenterById);

// POST: Create a recycling center
router.post("/", createRecyclingCenter);

// PATCH: Update recycling center information
router.patch("/:id", updateRecyclingCenter);

// PATCH: Activate or deactivate a recycling center
router.patch("/:id/status", updateRecyclingCenterStatus);

// No DELETE route: centers are preserved because recycling records keep
// historical center references. Deactivate a center instead.

export default router;
