import type { RequestHandler } from "express";

import { getOperatorDashboardData } from "../services/operator-dashboard.service.js";

// GET /api/operator/dashboard
export const getOperatorDashboard: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        if (!req.user) {
            res.status(401).json({
                success: false,
                message: "Authentication is required.",
            });
            return;
        }

        const data = await getOperatorDashboardData(req.user.id);

        res.status(200).json({
            success: true,
            message: "Operator dashboard retrieved successfully.",
            data,
        });
    } catch (error) {
        next(error);
    }
};
