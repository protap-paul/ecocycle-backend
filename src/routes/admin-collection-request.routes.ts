import { Router } from "express";

import verifyToken from "../middleware/verifyToken.js";
import requireRole from "../middleware/requireRole.js";

import {
    approveCollectionRequest,
    cancelCollectionRequest,
    deleteCollectionRequest,
    getCollectionRequestById,
    listCollectionRequests,
    reassignCollectionRequest,
    rejectCollectionRequest,
} from "../controllers/admin-collection-request.controller.js";

const router = Router();

// All collection request routes require an authenticated Admin
router.use(verifyToken, requireRole("admin"));

// GET: Paginated, searchable, filterable request list
router.get("/", listCollectionRequests);

// GET: Single request details
router.get("/:id", getCollectionRequestById);

// POST: Approve a REQUESTED request and assign an active Operator
router.post("/:id/approve", approveCollectionRequest);

// POST: Reassign the Operator before collection starts
router.post("/:id/reassign", reassignCollectionRequest);

// POST: Reject a request before collection starts
router.post("/:id/reject", rejectCollectionRequest);

// POST: Admin cancellation before collection starts
router.post("/:id/cancel", cancelCollectionRequest);

// DELETE: Remove a request only when no collection/payment/audit records exist
router.delete("/:id", deleteCollectionRequest);

export default router;
