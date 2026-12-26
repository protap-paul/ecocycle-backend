import { Router } from "express";

import { listActiveServiceAreas } from "../controllers/service-area.controller.js";

const router = Router();

// Public: active service areas for customer request forms
router.get("/", listActiveServiceAreas);

export default router;
