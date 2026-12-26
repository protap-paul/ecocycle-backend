import type { Request, Response, NextFunction } from "express";
import { jwtVerify } from "jose";

import { JWKS, jwtIssuer, jwtAudience } from "../config/jwt.js";
import type { UserRole } from "../types/auth.js";

const allowedRoles: UserRole[] = [
    "admin",
    "operator",
    "customer",
];

const verifyToken = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const authorization = req.headers.authorization;

        if (!authorization?.startsWith("Bearer ")) {
            res.status(401).json({
                success: false,
                message: "Authentication token is required.",
            });
            return;
        }

        const token = authorization.slice(7).trim();

        if (!token) {
            res.status(401).json({
                success: false,
                message: "Authentication token is required.",
            });
            return;
        }

        const { payload } = await jwtVerify(token, JWKS, {
            issuer: jwtIssuer,
            audience: jwtAudience,
            algorithms: ["EdDSA"],
        });

        const userId = payload.id;
        const role = payload.role;

        if (
            typeof userId !== "string" ||
            typeof role !== "string" ||
            !allowedRoles.includes(role as UserRole)
        ) {
            res.status(401).json({
                success: false,
                message: "Invalid authentication token.",
            });
            return;
        }

        req.user = {
            id: userId,
            role: role as UserRole,
        };

        next();
    } catch {
        res.status(401).json({
            success: false,
            message: "Invalid or expired authentication token.",
        });
    }
};

export default verifyToken;