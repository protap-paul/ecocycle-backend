import { Router } from "express";

import verifyToken from "../middleware/verifyToken.js";
import requireRole from "../middleware/requireRole.js";

import {
    getAllWasteCategories,
    getWasteCategoryById,
    createWasteCategory,
    updateWasteCategory,
    updateWasteCategoryStatus,
    deleteWasteCategory,
} from "../controllers/admin-waste-category.controller.js";

const router = Router();

// All routes require Admin authentication
router.use(verifyToken, requireRole("admin"));

// GET: Retrieve all categories (Active + Inactive)
router.get("/", getAllWasteCategories);

// GET: Retrieve a single category by ID
router.get("/:id", getWasteCategoryById);

// POST: Create a new category
router.post("/", createWasteCategory);

// PATCH: Update an existing category
router.patch("/:id", updateWasteCategory);

// PATCH: Activate or deactivate a category
router.patch("/:id/status", updateWasteCategoryStatus);

// DELETE: Permanently delete an unused category
router.delete("/:id", deleteWasteCategory);

export default router;