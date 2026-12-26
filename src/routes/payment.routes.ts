import { Router } from "express";

import verifyToken from "../middleware/verifyToken.js";
import requireRole from "../middleware/requireRole.js";

import {
    getRequestPayments,
    initiatePayment,
    listPayments,
} from "../controllers/customer-payment.controller.js";

const router = Router();

// Customer-scoped payment routes only. The customer identity always comes
// from the verified JWT, never from the body, query string or params.
router.use(verifyToken, requireRole("customer"));

// POST: Create (or reuse) a hosted SSLCommerz session for an owned request
router.post("/requests/:requestId", initiatePayment);

// GET: Authoritative payment state for one owned request
router.get("/requests/:requestId", getRequestPayments);

// GET: Paginated payment history for the authenticated customer
router.get("/", listPayments);

export default router;
