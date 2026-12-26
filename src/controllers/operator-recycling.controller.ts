import type { Request, RequestHandler } from "express";

import * as recyclingCenterService from "../services/recycling-center.service.js";
import * as recyclingService from "../services/recycling.service.js";

import { getOperatorRequestScopeForRequestId } from "../utils/operator-request-scope.js";

import {
    listOperatorRecyclingQuerySchema,
    saveRecyclingRecordSchema,
} from "../validators/recycling.validator.js";

const getRequestId = (req: Request): string => {
    const rawId = req.params.requestId;

    return Array.isArray(rawId) ? (rawId[0] ?? "") : (rawId ?? "");
};

// GET /api/operator/recycling/centers
// Active centers only: the Operator can optionally attach one to a record.
export const listActiveRecyclingCenters: RequestHandler = async (
    _req,
    res,
    next
) => {
    try {
        const centers =
            await recyclingCenterService.getActiveRecyclingCenters();

        res.status(200).json({
            success: true,
            message: "Active recycling centers retrieved successfully.",
            data: centers,
        });
    } catch (error) {
        next(error);
    }
};

// GET /api/operator/recycling
export const listRecyclingQueue: RequestHandler = async (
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
            listOperatorRecyclingQuerySchema.safeParse(req.query);

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid recycling query parameters.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const result =
            await recyclingService.getOperatorRecyclingQueue(
                req.user.id,
                validationResult.data
            );

        res.status(200).json({
            success: true,
            message: "Recycling queue retrieved successfully.",
            data: result.requests,
            pagination: result.pagination,
        });
    } catch (error) {
        next(error);
    }
};

// GET /api/operator/recycling/:requestId
export const getRecyclingDetails: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        // Validates the JWT Operator and the route request id.
        const scope = getOperatorRequestScopeForRequestId(
            req,
            getRequestId(req)
        );

        const result = await recyclingService.getRecyclingDetails(scope);

        res.status(200).json({
            success: true,
            message: "Recycling details retrieved successfully.",
            data: result,
        });
    } catch (error) {
        next(error);
    }
};

// PUT /api/operator/recycling/:requestId
export const saveRecyclingRecord: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const scope = getOperatorRequestScopeForRequestId(
            req,
            getRequestId(req)
        );

        const validationResult = saveRecyclingRecordSchema.safeParse(
            req.body ?? {}
        );

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid recycling record information.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const result = await recyclingService.saveRecyclingRecord(
            scope,
            validationResult.data
        );

        res.status(200).json({
            success: true,
            message: "Recycling record saved successfully.",
            data: result,
        });
    } catch (error) {
        next(error);
    }
};

// PATCH /api/operator/recycling/:requestId/process
export const processRecycling: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const scope = getOperatorRequestScopeForRequestId(
            req,
            getRequestId(req)
        );

        const result = await recyclingService.processRecycling(scope);

        res.status(200).json({
            success: true,
            message:
                result.outcome === "completed"
                    ? "Recycling completed successfully."
                    : "Recycling was already completed.",
            data: result.recycling,
        });
    } catch (error) {
        next(error);
    }
};
