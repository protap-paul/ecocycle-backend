import type { Request, RequestHandler } from "express";

import * as operatorService from "../services/operator.service.js";
import { auth } from "../lib/auth.js";

import { passwordChangeBodySchema } from "../validators/password-change.validator.js";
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
// Verifies the current password through Better Auth before clearing the
// temporary-password flag. The JWT alone must never be enough to bypass the
// enforced password reset on Admin-created Operator accounts.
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

        const parsed = passwordChangeBodySchema.safeParse(req.body);

        if (!parsed.success) {
            res.status(400).json({
                success: false,
                message:
                    "Provide a valid current password and a different new password (8-128 characters).",
            });
            return;
        }

        let changed;

        try {
            changed = await auth.api.changePassword({
                body: {
                    currentPassword: parsed.data.currentPassword,
                    newPassword: parsed.data.newPassword,
                    revokeOtherSessions: true,
                },
                headers: new Headers(
                    Object.entries(req.headers)
                        .filter(
                            (entry): entry is [string, string] =>
                                typeof entry[1] === "string"
                        )
                        .map(([key, value]) => [key, value])
                ),
            });
        } catch {
            res.status(400).json({
                success: false,
                message:
                    "Unable to verify your current password. Please check your credentials and try again.",
            });
            return;
        }

        if (!changed?.user || changed.user.id !== req.user.id) {
            res.status(401).json({
                success: false,
                message: "Password change could not be verified for this account.",
            });
            return;
        }

        await operatorService.markPasswordChanged(req.user.id);

        res.status(200).json({
            success: true,
            message: "Password changed successfully.",
        });
    } catch (error) {
        next(error);
    }
};
