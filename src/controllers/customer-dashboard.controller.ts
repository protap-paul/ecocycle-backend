import type { RequestHandler } from "express";

import { getCustomerDashboardData } from "../services/customer-dashboard.service.js";

// GET /api/requests/dashboard
export const getCustomerDashboard: RequestHandler = async (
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

        const data = await getCustomerDashboardData(req.user.id);

        res.status(200).json({
            success: true,
            message: "Customer dashboard retrieved successfully.",
            data,
        });
    } catch (error) {
        next(error);
    }
};
