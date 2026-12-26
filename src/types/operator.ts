import { z } from "zod";
import type { Types } from "mongoose";

import {
    createOperatorSchema,
    updateOperatorSchema,
    listOperatorsQuerySchema,
} from "../validators/operator.validator.js";

// Better Auth user document as stored in the "user" collection.
// Better Auth owns this collection through its official MongoDB adapter;
// the Mongoose model is a typed management projection over it.
export interface OperatorUserDocument {
    _id: Types.ObjectId;
    name: string;
    email: string;
    phoneNumber?: string | null;
    role: string;
    isActive?: boolean;
    mustChangePassword?: boolean;
    emailVerified?: boolean;
    image?: string | null;
    createdAt: Date;
    updatedAt: Date;
}

// Public representation returned by the Admin Operator API
export interface OperatorListItem {
    id: string;
    name: string;
    email: string;
    phoneNumber: string;
    isActive: boolean;
    mustChangePassword: boolean;
    createdAt: string;
    updatedAt: string;
}

export interface OperatorDetails extends OperatorListItem {
    role: "operator";
    emailVerified: boolean;
    image: string | null;
}

// Lightweight active operator representation used by assignment selectors
export interface ActiveOperatorListItem {
    id: string;
    name: string;
    email: string;
    phoneNumber: string;
}

export interface OperatorPagination {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
}

export interface OperatorStats {
    total: number;
    active: number;
    inactive: number;
}

export interface OperatorListResult {
    operators: OperatorListItem[];
    pagination: OperatorPagination;
    stats: OperatorStats;
}

export type CreateOperatorInput = z.infer<
    typeof createOperatorSchema
>;

export type UpdateOperatorInput = z.infer<
    typeof updateOperatorSchema
>;

export type ListOperatorsQuery = z.infer<
    typeof listOperatorsQuerySchema
>;
