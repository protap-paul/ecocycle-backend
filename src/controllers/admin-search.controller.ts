import type { RequestHandler } from "express";

import * as adminSearchService from "../services/admin-search.service.js";

import { adminGlobalSearchQuerySchema } from "../validators/admin-search.validator.js";

// GET /api/admin/search?q=...&limit=5
export const searchAdminResources: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const validationResult = adminGlobalSearchQuerySchema.safeParse(
            req.query
        );

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid search query.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const results = await adminSearchService.searchAdminResources(
            validationResult.data
        );

        res.status(200).json({
            success: true,
            message: "Search results retrieved successfully.",
            data: results,
        });
    } catch (error) {
        next(error);
    }
};
