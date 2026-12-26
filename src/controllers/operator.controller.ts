import type { Request, RequestHandler } from "express";

import * as operatorService from "../services/operator.service.js";

import {
    createOperatorSchema,
    listOperatorsQuerySchema,
    updateOperatorSchema,
    updateOperatorStatusSchema,
} from "../validators/operator.validator.js";

const getOperatorId = (req: Request): string => {
    const rawId = req.params.id;

    return Array.isArray(rawId) ? (rawId[0] ?? "") : (rawId ?? "");
};

// GET /api/admin/operators
export const listOperators: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const validationResult = listOperatorsQuerySchema.safeParse(
            req.query
        );

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid operator query parameters.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const result = await operatorService.listOperators(
            validationResult.data
        );

        res.status(200).json({
            success: true,
            message: "Operators retrieved successfully.",
            data: result.operators,
            pagination: result.pagination,
            stats: result.stats,
        });
    } catch (error) {
        next(error);
    }
};

// GET /api/admin/operators/stats
export const getOperatorStats: RequestHandler = async (
    _req,
    res,
    next
) => {
    try {
        const stats = await operatorService.getOperatorStats();

        res.status(200).json({
            success: true,
            message: "Operator statistics retrieved successfully.",
            data: stats,
        });
    } catch (error) {
        next(error);
    }
};

// GET /api/admin/operators/active
export const getActiveOperators: RequestHandler = async (
    _req,
    res,
    next
) => {
    try {
        const operators = await operatorService.getActiveOperators();

        res.status(200).json({
            success: true,
            message: "Active operators retrieved successfully.",
            data: operators,
        });
    } catch (error) {
        next(error);
    }
};

// GET /api/admin/operators/:id
export const getOperatorById: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const operator = await operatorService.getOperatorById(
            getOperatorId(req)
        );

        res.status(200).json({
            success: true,
            message: "Operator retrieved successfully.",
            data: operator,
        });
    } catch (error) {
        next(error);
    }
};

// POST /api/admin/operators
export const createOperator: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const validationResult = createOperatorSchema.safeParse(
            req.body
        );

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid operator information.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const operator = await operatorService.createOperator(
            validationResult.data
        );

        res.status(201).json({
            success: true,
            message:
                "Operator account created successfully. The Operator must change the temporary password after signing in.",
            data: operator,
        });
    } catch (error) {
        next(error);
    }
};

// PATCH /api/admin/operators/:id
export const updateOperator: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const validationResult = updateOperatorSchema.safeParse(
            req.body
        );

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid operator information.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const operator = await operatorService.updateOperator(
            getOperatorId(req),
            validationResult.data
        );

        res.status(200).json({
            success: true,
            message: "Operator updated successfully.",
            data: operator,
        });
    } catch (error) {
        next(error);
    }
};

// PATCH /api/admin/operators/:id/status
export const updateOperatorStatus: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const validationResult = updateOperatorStatusSchema.safeParse(
            req.body
        );

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid operator status.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const operator = await operatorService.updateOperatorStatus(
            getOperatorId(req),
            validationResult.data.isActive
        );

        res.status(200).json({
            success: true,
            message: `Operator ${operator.isActive ? "activated" : "deactivated"} successfully.`,
            data: operator,
        });
    } catch (error) {
        next(error);
    }
};

// DELETE /api/admin/operators/:id
export const deleteOperator: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const operator = await operatorService.deleteOperator(
            getOperatorId(req)
        );

        res.status(200).json({
            success: true,
            message: "Operator deleted successfully.",
            data: operator,
        });
    } catch (error) {
        next(error);
    }
};

// POST /api/me/password-changed
export const markPasswordChanged: RequestHandler = async (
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

        await operatorService.markPasswordChanged(req.user.id);

        res.status(200).json({
            success: true,
            message: "Password change recorded successfully.",
        });
    } catch (error) {
        next(error);
    }
};
