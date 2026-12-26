import type { Request, RequestHandler } from "express";

import * as collectionRequestService from "../services/collection-request.service.js";

import {
    createCollectionRequestSchema,
    listCustomerCollectionRequestsQuerySchema,
} from "../validators/collection-request.validator.js";

const getRequestId = (req: Request): string => {
    const rawId = req.params.id;

    return Array.isArray(rawId) ? (rawId[0] ?? "") : (rawId ?? "");
};

// GET /api/requests
export const listCollectionRequests: RequestHandler = async (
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

        const validationResult =
            listCustomerCollectionRequestsQuerySchema.safeParse(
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
            await collectionRequestService.listCustomerCollectionRequests(
                req.user.id,
                validationResult.data
            );

        res.status(200).json({
            success: true,
            message: "Collection requests retrieved successfully.",
            data: result.requests,
            pagination: result.pagination,
        });
    } catch (error) {
        next(error);
    }
};

// GET /api/requests/:id
export const getCollectionRequestById: RequestHandler = async (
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

        const request =
            await collectionRequestService.getCustomerCollectionRequestById(
                req.user.id,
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

// PATCH /api/requests/:id/cancel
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

        const result =
            await collectionRequestService.cancelCustomerCollectionRequest(
                req.user.id,
                getRequestId(req)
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

// POST /api/requests
export const createCollectionRequest: RequestHandler = async (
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

        const validationResult = createCollectionRequestSchema.safeParse(
            req.body
        );

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid collection request information.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const result =
            await collectionRequestService.createCollectionRequest(
                req.user.id,
                validationResult.data
            );

        res.status(201).json({
            success: true,
            message: "Collection request created successfully.",
            data: result.request,
            notificationsCreated: result.notificationsCreated,
        });
    } catch (error) {
        next(error);
    }
};
