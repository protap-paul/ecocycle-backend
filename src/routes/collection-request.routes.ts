import { Router } from "express";

import verifyToken from "../middleware/verifyToken.js";
import requireRole from "../middleware/requireRole.js";

import {
    cancelCollectionRequest,
    createCollectionRequest,
    getCollectionRequestById,
    listCollectionRequests,
} from "../controllers/customer-collection-request.controller.js";
import { getCustomerDashboard } from "../controllers/customer-dashboard.controller.js";

const router = Router();

// Customer-scoped routes only. Customers can never supply a customer id,
// role, price, status, payment status or operator assignment.
router.use(verifyToken, requireRole("customer"));

// GET: The authenticated customer's own dashboard statistics
router.get("/dashboard", getCustomerDashboard);

// GET: Paginated list of the authenticated customer's own requests
router.get("/", listCollectionRequests);

// GET: One owned request with details and timeline
router.get("/:id", getCollectionRequestById);

// PATCH: Cancel an owned request before collection starts
router.patch("/:id/cancel", cancelCollectionRequest);

// POST: Submit a new collection request
router.post("/", createCollectionRequest);

export default router;
