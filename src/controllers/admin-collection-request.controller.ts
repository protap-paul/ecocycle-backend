import type { Request, RequestHandler } from "express";

import * as collectionRequestService from "../services/collection-request.service.js";

import {
    approveCollectionRequestSchema,
    cancelCollectionRequestSchema,
    listCollectionRequestsQuerySchema,
    reassignCollectionRequestSchema,
    rejectCollectionRequestSchema,
} from "../validators/collection-request.validator.js";

const getRequestId = (req: Request): string => {
    const rawId = req.params.id;

    return Array.isArray(rawId) ? (rawId[0] ?? "") : (rawId ?? "");
};

// GET /api/admin/requests
export const listCollectionRequests: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const validationResult = listCollectionRequestsQuerySchema.safeParse(
            req.query
        );

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid collection request query parameters.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const result =
            await collectionRequestService.listCollectionRequests(
                validationResult.data
            );

        res.status(200).json({
            success: true,
            message: "Collection requests retrieved successfully.",
            data: result.requests,
            pagination: result.pagination,
            stats: result.stats,
        });
    } catch (error) {
        next(error);
    }
};

// GET /api/admin/requests/:id
export const getCollectionRequestById: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const request =
            await collectionRequestService.getCollectionRequestById(
                getRequestId(req)
            );

        res.status(200).json({
            success: true,
            message: "Collection request retrieved successfully.",
            data: request,
        });
    } catch (error) {
        next(error);
    }
};

// POST /api/admin/requests/:id/approve
export const approveCollectionRequest: RequestHandler = async (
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

        const validationResult = approveCollectionRequestSchema.safeParse(
            req.body
        );

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid approval information.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const result =
            await collectionRequestService.approveCollectionRequest(
                getRequestId(req),
                req.user.id,
                validationResult.data
            );

        res.status(200).json({
            success: true,
            message:
                "Collection request approved and operator assigned successfully.",
            data: result.request,
            notificationsCreated: result.notificationsCreated,
        });
    } catch (error) {
        next(error);
    }
};

// POST /api/admin/requests/:id/reassign
export const reassignCollectionRequest: RequestHandler = async (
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

        const validationResult = reassignCollectionRequestSchema.safeParse(
            req.body
        );

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid reassignment information.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const result =
            await collectionRequestService.reassignCollectionRequest(
                getRequestId(req),
                req.user.id,
                validationResult.data
            );

        res.status(200).json({
            success: true,
            message: "Operator reassigned successfully.",
            data: result.request,
            notificationsCreated: result.notificationsCreated,
        });
    } catch (error) {
        next(error);
    }
};

// POST /api/admin/requests/:id/reject
export const rejectCollectionRequest: RequestHandler = async (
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

        const validationResult = rejectCollectionRequestSchema.safeParse(
            req.body
        );

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid rejection information.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const result =
            await collectionRequestService.rejectCollectionRequest(
                getRequestId(req),
                req.user.id,
                validationResult.data
            );

        res.status(200).json({
            success: true,
            message: "Collection request rejected successfully.",
            data: result.request,
            notificationsCreated: result.notificationsCreated,
        });
    } catch (error) {
        next(error);
    }
};

// POST /api/admin/requests/:id/cancel
export const cancelCollectionRequest: RequestHandler = async (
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

        const validationResult = cancelCollectionRequestSchema.safeParse(
            req.body ?? {}
        );

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid cancellation information.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const result =
            await collectionRequestService.cancelAdminCollectionRequest(
                getRequestId(req),
                req.user.id,
                validationResult.data.reason
            );

        res.status(200).json({
            success: true,
            message: "Collection request cancelled successfully.",
            data: result.request,
            notificationsCreated: result.notificationsCreated,
        });
    } catch (error) {
        next(error);
    }
};

// DELETE /api/admin/requests/:id
export const deleteCollectionRequest: RequestHandler = async (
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

        const result =
            await collectionRequestService.deleteCollectionRequest(
                getRequestId(req),
                req.user.id
            );

        res.status(200).json({
            success: true,
            message: "Collection request deleted successfully.",
            data: result,
        });
    } catch (error) {
        next(error);
    }
};
