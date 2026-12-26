import { Router } from "express";

import verifyToken from "../middleware/verifyToken.js";
import requireRole from "../middleware/requireRole.js";

import { listAssignedRequests, getAssignedRequestById, scheduleAssignedRequest, collectAssignedRequest } from "../controllers/operator-request.controller.js";

const router = Router();

// Every Operator request endpoint is authenticated and Operator-only.
// Ownership must additionally be enforced in each controller/service with
// getOperatorRequestScope() + buildOperatorRequestFilter() from
// ../utils/operator-request-scope.js (single-request endpoints) or the
// Operator id from the verified JWT (list endpoints).
router.use(verifyToken, requireRole("operator"));

// GET: Paginated list of requests assigned to the authenticated Operator
router.get("/", listAssignedRequests);

// GET: One assigned request, scoped by both request id and Operator id
router.get("/:id", getAssignedRequestById);

// PATCH: Schedule an APPROVED assigned request (APPROVED -> SCHEDULED)
router.patch("/:id/schedule", scheduleAssignedRequest);

// PATCH: Collect a SCHEDULED assigned request (SCHEDULED -> AWAITING_PAYMENT)
router.patch("/:id/collect", collectAssignedRequest);

export default router;
