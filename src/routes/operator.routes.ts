import { Router } from "express";

import verifyToken from "../middleware/verifyToken.js";
import requireRole from "../middleware/requireRole.js";

import { getOperatorDashboard } from "../controllers/operator-dashboard.controller.js";

import operatorRequestRoutes from "./operator-request.routes.js";
import operatorRecyclingRoutes from "./operator-recycling.routes.js";

const router = Router();

// Every Operator endpoint is authenticated and Operator-only. Controllers
// derive the Operator id exclusively from req.user.id.
router.use(verifyToken, requireRole("operator"));

// GET: Assigned request summary, status distribution and category weights
router.get("/dashboard", getOperatorDashboard);

// Request-specific Operator endpoints (ownership is enforced per request)
router.use("/requests", operatorRequestRoutes);

// Recycling endpoints (ownership is enforced per request)
router.use("/recycling", operatorRecyclingRoutes);

export default router;
