import { Router } from "express";

import verifyToken from "../middleware/verifyToken.js";
import { markPasswordChanged } from "../controllers/operator.controller.js";

import {
    getMyProfile,
    updateMyProfile,
} from "../controllers/profile.controller.js";

const router = Router();

// GET/PATCH: The authenticated user's own profile
router.get("/profile", verifyToken, getMyProfile);
router.patch("/profile", verifyToken, updateMyProfile);

// POST: Record that the authenticated user changed their password
router.post("/password-changed", verifyToken, markPasswordChanged);

export default router;
