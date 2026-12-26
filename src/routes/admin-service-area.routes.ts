import { Router } from "express";

import verifyToken from "../middleware/verifyToken.js";
import requireRole from "../middleware/requireRole.js";

import {
    createServiceArea,
    deleteServiceArea,
    getServiceAreaById,
    listServiceAreas,
    updateServiceArea,
    updateServiceAreaStatus,
} from "../controllers/admin-service-area.controller.js";

const router = Router();

// All service area management routes require an authenticated Admin
router.use(verifyToken, requireRole("admin"));

// GET: Paginated, searchable, filterable service area list
router.get("/", listServiceAreas);

// GET: Single service area details
router.get("/:id", getServiceAreaById);

// POST: Create a service area
router.post("/", createServiceArea);

// PATCH: Update service area information
router.patch("/:id", updateServiceArea);

// PATCH: Activate or deactivate a service area
router.patch("/:id/status", updateServiceAreaStatus);

// DELETE: Permanently delete an unused service area
router.delete("/:id", deleteServiceArea);

export default router;
