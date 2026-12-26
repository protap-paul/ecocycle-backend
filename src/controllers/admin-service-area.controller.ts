import type { Request, RequestHandler } from "express";

import * as serviceAreaService from "../services/service-area.service.js";

import {
    createServiceAreaSchema,
    listServiceAreasQuerySchema,
    updateServiceAreaSchema,
    updateServiceAreaStatusSchema,
} from "../validators/service-area.validator.js";

const getServiceAreaId = (req: Request): string => {
    const rawId = req.params.id;

    return Array.isArray(rawId) ? (rawId[0] ?? "") : (rawId ?? "");
};

// GET /api/admin/areas
export const listServiceAreas: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const validationResult = listServiceAreasQuerySchema.safeParse(
            req.query
        );

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid service area query parameters.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const result = await serviceAreaService.listServiceAreas(
            validationResult.data
        );

        res.status(200).json({
            success: true,
            message: "Service areas retrieved successfully.",
            data: result.areas,
            pagination: result.pagination,
            stats: result.stats,
        });
    } catch (error) {
        next(error);
    }
};

// GET /api/admin/areas/:id
export const getServiceAreaById: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const area = await serviceAreaService.getServiceAreaById(
            getServiceAreaId(req)
        );

        res.status(200).json({
            success: true,
            message: "Service area retrieved successfully.",
            data: area,
        });
    } catch (error) {
        next(error);
    }
};

// POST /api/admin/areas
export const createServiceArea: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const validationResult = createServiceAreaSchema.safeParse(
            req.body
        );

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid service area information.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const area = await serviceAreaService.createServiceArea(
            validationResult.data
        );

        res.status(201).json({
            success: true,
            message: "Service area created successfully.",
            data: area,
        });
    } catch (error) {
        next(error);
    }
};

// PATCH /api/admin/areas/:id
export const updateServiceArea: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const validationResult = updateServiceAreaSchema.safeParse(
            req.body
        );

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid service area information.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const area = await serviceAreaService.updateServiceArea(
            getServiceAreaId(req),
            validationResult.data
        );

        res.status(200).json({
            success: true,
            message: "Service area updated successfully.",
            data: area,
        });
    } catch (error) {
        next(error);
    }
};

// PATCH /api/admin/areas/:id/status
export const updateServiceAreaStatus: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const validationResult =
            updateServiceAreaStatusSchema.safeParse(req.body);

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid service area status.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const area = await serviceAreaService.updateServiceAreaStatus(
            getServiceAreaId(req),
            validationResult.data.isActive
        );

        res.status(200).json({
            success: true,
            message: `Service area ${area.isActive ? "activated" : "deactivated"} successfully.`,
            data: area,
        });
    } catch (error) {
        next(error);
    }
};

// DELETE /api/admin/areas/:id
export const deleteServiceArea: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const area = await serviceAreaService.deleteServiceArea(
            getServiceAreaId(req)
        );

        res.status(200).json({
            success: true,
            message: "Service area deleted successfully.",
            data: area,
        });
    } catch (error) {
        next(error);
    }
};
