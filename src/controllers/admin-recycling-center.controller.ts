import type { Request, RequestHandler } from "express";

import * as recyclingCenterService from "../services/recycling-center.service.js";

import {
    createRecyclingCenterSchema,
    listRecyclingCentersQuerySchema,
    updateRecyclingCenterSchema,
    updateRecyclingCenterStatusSchema,
} from "../validators/recycling-center.validator.js";

const getRecyclingCenterId = (req: Request): string => {
    const rawId = req.params.id;

    return Array.isArray(rawId) ? (rawId[0] ?? "") : (rawId ?? "");
};

// GET /api/admin/recycling-centers
export const listRecyclingCenters: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const validationResult =
            listRecyclingCentersQuerySchema.safeParse(req.query);

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid recycling center query parameters.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const result =
            await recyclingCenterService.listRecyclingCenters(
                validationResult.data
            );

        res.status(200).json({
            success: true,
            message: "Recycling centers retrieved successfully.",
            data: result.centers,
            pagination: result.pagination,
            stats: result.stats,
        });
    } catch (error) {
        next(error);
    }
};

// GET /api/admin/recycling-centers/:id
export const getRecyclingCenterById: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const center =
            await recyclingCenterService.getRecyclingCenterById(
                getRecyclingCenterId(req)
            );

        res.status(200).json({
            success: true,
            message: "Recycling center retrieved successfully.",
            data: center,
        });
    } catch (error) {
        next(error);
    }
};

// POST /api/admin/recycling-centers
export const createRecyclingCenter: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const validationResult =
            createRecyclingCenterSchema.safeParse(req.body);

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid recycling center information.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const center =
            await recyclingCenterService.createRecyclingCenter(
                validationResult.data
            );

        res.status(201).json({
            success: true,
            message: "Recycling center created successfully.",
            data: center,
        });
    } catch (error) {
        next(error);
    }
};

// PATCH /api/admin/recycling-centers/:id
export const updateRecyclingCenter: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const validationResult =
            updateRecyclingCenterSchema.safeParse(req.body);

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid recycling center information.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const center =
            await recyclingCenterService.updateRecyclingCenter(
                getRecyclingCenterId(req),
                validationResult.data
            );

        res.status(200).json({
            success: true,
            message: "Recycling center updated successfully.",
            data: center,
        });
    } catch (error) {
        next(error);
    }
};

// PATCH /api/admin/recycling-centers/:id/status
export const updateRecyclingCenterStatus: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const validationResult =
            updateRecyclingCenterStatusSchema.safeParse(req.body);

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid recycling center status.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const center =
            await recyclingCenterService.updateRecyclingCenterStatus(
                getRecyclingCenterId(req),
                validationResult.data.isActive
            );

        res.status(200).json({
            success: true,
            message: `Recycling center ${center.isActive ? "activated" : "deactivated"} successfully.`,
            data: center,
        });
    } catch (error) {
        next(error);
    }
};
