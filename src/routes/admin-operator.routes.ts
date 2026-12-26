import { Router } from "express";

import verifyToken from "../middleware/verifyToken.js";
import requireRole from "../middleware/requireRole.js";

import {
    createOperator,
    deleteOperator,
    getActiveOperators,
    getOperatorById,
    getOperatorStats,
    listOperators,
    updateOperator,
    updateOperatorStatus,
} from "../controllers/operator.controller.js";

const router = Router();

// All operator management routes require an authenticated Admin
router.use(verifyToken, requireRole("admin"));

// GET: Paginated, searchable, filterable operator list
router.get("/", listOperators);

// GET: Operator statistics (must be declared before /:id)
router.get("/stats", getOperatorStats);

// GET: Active operators for assignment selectors (before /:id)
router.get("/active", getActiveOperators);

// GET: Single operator details
router.get("/:id", getOperatorById);

// POST: Create an Operator account
router.post("/", createOperator);

// PATCH: Update operator name / phone number
router.patch("/:id", updateOperator);

// PATCH: Activate or deactivate an operator
router.patch("/:id/status", updateOperatorStatus);

// DELETE: Permanently delete an unused operator
router.delete("/:id", deleteOperator);

export default router;
