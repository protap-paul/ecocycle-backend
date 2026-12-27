import type { Request, Response, NextFunction } from "express";
import { jwtVerify } from "jose";
import { ObjectId, type Filter } from "mongodb";

import { authDatabase } from "../config/auth-database.js";
import { JWKS, jwtIssuer, jwtAudience } from "../config/jwt.js";
import type { UserRole } from "../types/auth.js";

const allowedRoles: UserRole[] = [
    "admin",
    "operator",
    "customer",
];

type UserFilter = Filter<Record<string, unknown>>;

// Better Auth creates ObjectId `_id` values while its MongoDB adapter can
// also read string ids. Accept both so stateless JWTs always resolve the
// authoritative user record.
const userIdFilter = (userId: string): UserFilter => {
    if (ObjectId.isValid(userId)) {
        return {
            $or: [{ _id: userId }, { _id: new ObjectId(userId) }],
        } as unknown as UserFilter;
    }

    return { _id: userId } as unknown as UserFilter;
};

type UserLookupCollection = {
    findOne: (
        filter: UserFilter,
        options?: { projection?: Record<string, 1> }
    ) => Promise<{ role?: unknown; isActive?: unknown } | null>;
};

export const resolveActiveAuthUser = async (
    userId: string,
    expectedRole: UserRole,
    collection: UserLookupCollection = authDatabase.collection("user")
): Promise<boolean> => {
    const user = await collection.findOne(userIdFilter(userId), {
        projection: { role: 1, isActive: 1 },
    });

    return Boolean(
        user && user.isActive !== false && user.role === expectedRole
    );
};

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

        // Enforce account status and role server-side on every protected
        // request. Deactivated users or role changes must not keep working
        // for the lifetime of a 15-minute JWT.
        const isAuthorized = await resolveActiveAuthUser(
            userId,
            role as UserRole
        );

        if (!isAuthorized) {
            res.status(401).json({
                success: false,
                message: "Account is inactive or no longer authorized.",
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
