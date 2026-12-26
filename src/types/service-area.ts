import { z } from "zod";
import type { Types } from "mongoose";

import {
    createServiceAreaSchema,
    updateServiceAreaSchema,
    listServiceAreasQuerySchema,
} from "../validators/service-area.validator.js";

export interface ServiceArea {
    _id: Types.ObjectId;
    name: string;
    city: string;
    description: string;
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
}

// Admin API representation
export interface ServiceAreaListItem {
    id: string;
    name: string;
    city: string;
    description: string;
    isActive: boolean;
    createdAt: string;
    updatedAt: string;
}

// Public representation for customer request forms
export interface PublicServiceArea {
    id: string;
    name: string;
    city: string;
    description: string;
}

export interface ServiceAreaStats {
    total: number;
    active: number;
    inactive: number;
    cities: number;
}

export interface ServiceAreaPagination {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
}

export interface ServiceAreaListResult {
    areas: ServiceAreaListItem[];
    pagination: ServiceAreaPagination;
    stats: ServiceAreaStats;
}

export type CreateServiceAreaInput = z.infer<
    typeof createServiceAreaSchema
>;

export type UpdateServiceAreaInput = z.infer<
    typeof updateServiceAreaSchema
>;

export type ListServiceAreasQuery = z.infer<
    typeof listServiceAreasQuerySchema
>;
