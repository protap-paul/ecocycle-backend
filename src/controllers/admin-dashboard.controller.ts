import type { RequestHandler } from "express";

import * as dashboardService from "../services/dashboard.service.js";

import { dashboardChartsQuerySchema } from "../validators/dashboard.validator.js";

// GET /api/admin/dashboard/summary
export const getDashboardSummary: RequestHandler = async (
    _req,
    res,
    next
) => {
    try {
        const summary = await dashboardService.getAdminDashboardSummary();

        res.status(200).json({
            success: true,
            message: "Dashboard summary retrieved successfully.",
            data: summary,
        });
    } catch (error) {
        next(error);
    }
};

// GET /api/admin/dashboard/charts?months=12
export const getDashboardCharts: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const validationResult = dashboardChartsQuerySchema.safeParse(
            req.query
        );

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid dashboard chart query parameters.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const charts = await dashboardService.getAdminDashboardCharts(
            validationResult.data.months
        );

        res.status(200).json({
            success: true,
            message: "Dashboard chart data retrieved successfully.",
            data: charts,
        });
    } catch (error) {
        next(error);
    }
};
