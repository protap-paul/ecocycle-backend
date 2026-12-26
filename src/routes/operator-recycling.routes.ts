import { Router } from "express";

import verifyToken from "../middleware/verifyToken.js";
import requireRole from "../middleware/requireRole.js";

import {
    getRecyclingDetails,
    listActiveRecyclingCenters,
    listRecyclingQueue,
    processRecycling,
    saveRecyclingRecord,
} from "../controllers/operator-recycling.controller.js";

const router = Router();

// Every recycling endpoint is authenticated and Operator-only. Ownership is
// additionally enforced per request with the Operator id from the JWT.
router.use(verifyToken, requireRole("operator"));

// GET: Recycling queue (ready, pending, processed)
router.get("/", listRecyclingQueue);

// GET: Active recycling centers for the optional center selector.
// Must stay before "/:requestId" so "centers" is not read as a request id.
router.get("/centers", listActiveRecyclingCenters);

// GET: One assigned request with its saved recycling record
router.get("/:requestId", getRecyclingDetails);

// PUT: Create or update a PENDING recycling record
router.put("/:requestId", saveRecyclingRecord);

// PATCH: Mark processed and complete the request atomically
router.patch("/:requestId/process", processRecycling);

export default router;
