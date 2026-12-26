import { Router } from "express";

import {
    handleCancelCallback,
    handleFailCallback,
    handleIpnCallback,
    handleSuccessCallback,
} from "../controllers/payment-callback.controller.js";

const router = Router();

// Public SSLCommerz callbacks: no Customer JWT is attached. Every handler
// validates (or safely refuses to change) payment state server-side.
router.post("/success", handleSuccessCallback);
router.post("/fail", handleFailCallback);
router.post("/cancel", handleCancelCallback);
router.post("/ipn", handleIpnCallback);

export default router;
