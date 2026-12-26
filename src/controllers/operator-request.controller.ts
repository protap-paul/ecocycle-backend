import type { RequestHandler } from "express";

import * as collectionRequestService from "../services/collection-request.service.js";

import { getOperatorRequestScope } from "../utils/operator-request-scope.js";

import { collectCollectionRequestSchema, listOperatorAssignedRequestsQuerySchema, scheduleCollectionRequestSchema } from "../validators/collection-request.validator.js";

// GET /api/operator/requests
export const listAssignedRequests: RequestHandler = async (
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
            listOperatorAssignedRequestsQuerySchema.safeParse(
                req.query
            );

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message:
                    "Invalid operator request query parameters.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const result =
            await collectionRequestService.listOperatorAssignedRequests(
                // Ownership always comes from the verified JWT.
                req.user.id,
                validationResult.data
            );

        res.status(200).json({
            success: true,
            message: "Assigned collection requests retrieved successfully.",
            data: result.requests,
            pagination: result.pagination,
        });
    } catch (error) {
        next(error);
    }
};

// GET /api/operator/requests/:id
export const getAssignedRequestById: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        // Validates req.user.id (JWT) and the route request id, and rejects
        // non-Operator roles.
        const scope = getOperatorRequestScope(req);

        const request =
            await collectionRequestService.getOperatorAssignedRequestById(
                scope
            );

        res.status(200).json({
            success: true,
            message:
                "Assigned collection request retrieved successfully.",
            data: request,
        });
    } catch (error) {
        next(error);
    }
};

// PATCH /api/operator/requests/:id/schedule
export const scheduleAssignedRequest: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        // Validates req.user.id (JWT) and the route request id, and rejects
        // non-Operator roles.
        const scope = getOperatorRequestScope(req);

        const validationResult =
            scheduleCollectionRequestSchema.safeParse(req.body);

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid scheduling information.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const request =
            await collectionRequestService.scheduleOperatorCollectionRequest(
                scope,
                validationResult.data
            );

        res.status(200).json({
            success: true,
            message: "Pickup scheduled successfully.",
            data: request,
        });
    } catch (error) {
        next(error);
    }
};

// PATCH /api/operator/requests/:id/collect
export const collectAssignedRequest: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        // Validates req.user.id (JWT) and the route request id, and rejects
        // non-Operator roles.
        const scope = getOperatorRequestScope(req);

        const validationResult =
            collectCollectionRequestSchema.safeParse(req.body);

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid collection information.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const request =
            await collectionRequestService.collectOperatorCollectionRequest(
                scope,
                validationResult.data
            );

        res.status(200).json({
            success: true,
            message:
                "Waste collected successfully. The request is now awaiting payment.",
            data: request,
        });
    } catch (error) {
        next(error);
    }
};
