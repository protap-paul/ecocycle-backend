import { Router } from "express";

import { chatWithAssistant } from "../controllers/ai.controller.js";
import { createInMemoryRateLimiter } from "../middleware/rateLimit.js";

// 20 AI messages per minute per IP: enough for an active chat, low enough to
// bound automated abuse and unexpected Gemini usage.
export const AI_CHAT_RATE_LIMIT_WINDOW_MS = 60_000;
export const AI_CHAT_RATE_LIMIT_MAX = 20;

const aiChatRateLimiter = createInMemoryRateLimiter({
    windowMs: AI_CHAT_RATE_LIMIT_WINDOW_MS,
    max: AI_CHAT_RATE_LIMIT_MAX,
    message: "Too many AI requests. Please try again later.",
});

const router = Router();

// Public informational assistant. It has no database access, no tools and no
// knowledge of private EcoCycle records; strict validation bounds every
// request. No Customer JWT is required so logged-out visitors can use it.
// The dedicated limiter applies to this route only.
router.post("/chat", aiChatRateLimiter, chatWithAssistant);

export default router;
