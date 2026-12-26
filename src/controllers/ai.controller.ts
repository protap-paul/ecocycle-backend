import type { RequestHandler } from "express";

import { requestGeminiAssistantReply } from "../services/ai.service.js";

import { aiChatRequestSchema } from "../validators/ai.validator.js";

// POST /api/ai/chat
export const chatWithAssistant: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const validationResult = aiChatRequestSchema.safeParse(
            req.body ?? {}
        );

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid AI chat request.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const reply = await requestGeminiAssistantReply(
            validationResult.data.messages
        );

        res.status(200).json({
            success: true,
            message: "AI assistant replied successfully.",
            data: { reply },
        });
    } catch (error) {
        next(error);
    }
};
