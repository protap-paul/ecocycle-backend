import { z } from "zod";
import type { Types } from "mongoose";

import {
    createRecyclingCenterSchema,
    listRecyclingCentersQuerySchema,
    updateRecyclingCenterSchema,
} from "../validators/recycling-center.validator.js";

// Persistent recycling center document (collection: recycling_centers).
// Centers are never deleted: deactivating one keeps historical recycling
// records and their center references intact.
export interface RecyclingCenter {
    _id: Types.ObjectId;
    name: string;
    address: string;
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
}

// Admin API representation
export interface RecyclingCenterListItem {
    id: string;
    name: string;
    address: string;
    isActive: boolean;
    createdAt: string;
    updatedAt: string;
}

// Active-only representation used by the Operator recycling form.
export interface ActiveRecyclingCenter {
    id: string;
    name: string;
    address: string;
}

export interface RecyclingCenterStats {
    total: number;
    active: number;
    inactive: number;
}

export interface RecyclingCenterPagination {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
}

export interface RecyclingCenterListResult {
    centers: RecyclingCenterListItem[];
    pagination: RecyclingCenterPagination;
    stats: RecyclingCenterStats;
}

export type CreateRecyclingCenterInput = z.infer<
    typeof createRecyclingCenterSchema
>;

export type UpdateRecyclingCenterInput = z.infer<
    typeof updateRecyclingCenterSchema
>;

export type ListRecyclingCentersQuery = z.infer<
    typeof listRecyclingCentersQuerySchema
>;
