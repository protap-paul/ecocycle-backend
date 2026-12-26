import { Types } from "mongoose";

import type { Request } from "express";

import AppError from "./AppError.js";

// The only values a future Operator request query may be scoped by.
export interface OperatorRequestScope {
    operatorId: Types.ObjectId;
    requestId: Types.ObjectId;
}

export interface OperatorRequestFilter {
    _id: Types.ObjectId;
    operatorId: Types.ObjectId;
}

const getRouteRequestId = (req: Request): string => {
    const rawId = req.params.id;

    return Array.isArray(rawId) ? (rawId[0] ?? "") : (rawId ?? "");
};

/**
 * Builds the ownership scope for an Operator request operation from an
 * explicit request id. The Operator id comes exclusively from the verified
 * JWT (`req.user.id`), never from the body, query string or params.
 */
export const getOperatorRequestScopeForRequestId = (
    req: Request,
    requestId: string
): OperatorRequestScope => {
    if (!req.user) {
        throw new AppError("Authentication is required.", 401);
    }

    if (req.user.role !== "operator") {
        throw new AppError(
            "You do not have permission to access this resource.",
            403
        );
    }

    if (!Types.ObjectId.isValid(req.user.id)) {
        throw new AppError("Invalid operator ID.", 401);
    }

    if (!Types.ObjectId.isValid(requestId)) {
        throw new AppError("Invalid collection request ID.", 400);
    }

    return {
        operatorId: new Types.ObjectId(req.user.id),
        requestId: new Types.ObjectId(requestId),
    };
};

export const getOperatorRequestScope = (
    req: Request
): OperatorRequestScope =>
    getOperatorRequestScopeForRequestId(req, getRouteRequestId(req));

// Both ids together guarantee another Operator's request is never exposed.
export const buildOperatorRequestFilter = (
    scope: OperatorRequestScope
): OperatorRequestFilter => ({
    _id: scope.requestId,
    operatorId: scope.operatorId,
});
