import { Router } from "express";

import verifyToken from "../middleware/verifyToken.js";
import requireRole from "../middleware/requireRole.js";

import { searchAdminResources } from "../controllers/admin-search.controller.js";

const router = Router();

// Global Admin search is Admin-only
router.use(verifyToken, requireRole("admin"));

// GET: Categorized search across categories, operators, areas and requests
router.get("/", searchAdminResources);

export default router;
