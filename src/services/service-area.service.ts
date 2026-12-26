import { Types, type QueryFilter } from "mongoose";

import CollectionRequestModel from "../models/collection-request.model.js";
import ServiceAreaModel from "../models/service-area.model.js";
import AppError from "../utils/AppError.js";

import type {
    CreateServiceAreaInput,
    ListServiceAreasQuery,
    PublicServiceArea,
    ServiceArea,
    ServiceAreaListItem,
    ServiceAreaListResult,
    ServiceAreaStats,
    UpdateServiceAreaInput,
} from "../types/service-area.js";

// Escape user input before using it inside a MongoDB regular expression
const escapeRegExp = (value: string): string =>
    value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const isDuplicateKeyError = (error: unknown): boolean =>
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === 11000;

const toServiceAreaListItem = (
    area: ServiceArea
): ServiceAreaListItem => ({
    id: area._id.toString(),
    name: area.name,
    city: area.city,
    description: area.description,
    isActive: area.isActive,
    createdAt: new Date(area.createdAt).toISOString(),
    updatedAt: new Date(area.updatedAt).toISOString(),
});

const toPublicServiceArea = (area: ServiceArea): PublicServiceArea => ({
    id: area._id.toString(),
    name: area.name,
    city: area.city,
    description: area.description,
});

const parseServiceAreaId = (id: string): Types.ObjectId => {
    if (!Types.ObjectId.isValid(id)) {
        throw new AppError("Invalid service area ID.", 400);
    }

    return new Types.ObjectId(id);
};

// Case-insensitive identity of an area within its city
const buildAreaIdentityFilter = (
    name: string,
    city: string,
    excludeId?: Types.ObjectId
): QueryFilter<ServiceArea> => {
    const filter: QueryFilter<ServiceArea> = {
        name: new RegExp(`^${escapeRegExp(name)}$`, "i"),
        city: new RegExp(`^${escapeRegExp(city)}$`, "i"),
    };

    if (excludeId) {
        filter._id = { $ne: excludeId };
    }

    return filter;
};

export const getServiceAreaStats =
    async (): Promise<ServiceAreaStats> => {
        const [total, inactive, cityGroups] = await Promise.all([
            ServiceAreaModel.countDocuments(),
            ServiceAreaModel.countDocuments({ isActive: false }),
            ServiceAreaModel.aggregate<{ _id: string }>([
                {
                    $group: {
                        _id: { $toLower: "$city" },
                    },
                },
            ]),
        ]);

        return {
            total,
            active: total - inactive,
            inactive,
            cities: cityGroups.length,
        };
    };

export const listServiceAreas = async (
    query: ListServiceAreasQuery
): Promise<ServiceAreaListResult> => {
    const filter: QueryFilter<ServiceArea> = {};

    if (query.status === "active") {
        filter.isActive = true;
    } else if (query.status === "inactive") {
        filter.isActive = false;
    }

    if (query.search) {
        const searchPattern = new RegExp(
            escapeRegExp(query.search),
            "i"
        );

        filter.$or = [
            { name: searchPattern },
            { city: searchPattern },
        ];
    }

    const skip = (query.page - 1) * query.limit;
    const sortDirection = query.sortOrder === "asc" ? 1 : -1;

    const [areas, total, stats] = await Promise.all([
        ServiceAreaModel.find(filter)
            .sort({
                [query.sortBy]: sortDirection,
                _id: -1,
            })
            .skip(skip)
            .limit(query.limit)
            .lean<ServiceArea[]>(),

        ServiceAreaModel.countDocuments(filter),

        getServiceAreaStats(),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / query.limit));

    return {
        areas: areas.map(toServiceAreaListItem),
        pagination: {
            page: query.page,
            limit: query.limit,
            total,
            totalPages,
            hasNextPage: query.page < totalPages,
            hasPreviousPage: query.page > 1,
        },
        stats,
    };
};

// Active areas only, used by customer collection request forms
export const getActiveServiceAreas = async (): Promise<
    PublicServiceArea[]
> => {
    const areas = await ServiceAreaModel.find({ isActive: true })
        .select("name city description")
        .sort({ city: 1, name: 1 })
        .lean<ServiceArea[]>();

    return areas.map(toPublicServiceArea);
};

export const getServiceAreaById = async (
    id: string
): Promise<ServiceAreaListItem> => {
    const area = await ServiceAreaModel.findById(
        parseServiceAreaId(id)
    ).lean<ServiceArea>();

    if (!area) {
        throw new AppError("Service area not found.", 404);
    }

    return toServiceAreaListItem(area);
};

export const createServiceArea = async (
    input: CreateServiceAreaInput
): Promise<ServiceAreaListItem> => {
    const existingArea = await ServiceAreaModel.findOne(
        buildAreaIdentityFilter(input.name, input.city)
    ).lean();

    if (existingArea) {
        throw new AppError(
            "A service area with this name already exists in this city.",
            409
        );
    }

    try {
        const area = await ServiceAreaModel.create(input);

        return toServiceAreaListItem(area.toObject());
    } catch (error) {
        if (isDuplicateKeyError(error)) {
            throw new AppError(
                "A service area with this name already exists in this city.",
                409
            );
        }

        throw error;
    }
};

export const updateServiceArea = async (
    id: string,
    input: UpdateServiceAreaInput
): Promise<ServiceAreaListItem> => {
    const areaId = parseServiceAreaId(id);

    if (input.name !== undefined || input.city !== undefined) {
        const currentArea = await ServiceAreaModel.findById(
            areaId
        ).lean<ServiceArea>();

        if (!currentArea) {
            throw new AppError("Service area not found.", 404);
        }

        const duplicateArea = await ServiceAreaModel.findOne(
            buildAreaIdentityFilter(
                input.name ?? currentArea.name,
                input.city ?? currentArea.city,
                areaId
            )
        ).lean();

        if (duplicateArea) {
            throw new AppError(
                "A service area with this name already exists in this city.",
                409
            );
        }
    }

    try {
        const updatedArea = await ServiceAreaModel.findByIdAndUpdate(
            areaId,
            { $set: input },
            { new: true, runValidators: true }
        ).lean<ServiceArea>();

        if (!updatedArea) {
            throw new AppError("Service area not found.", 404);
        }

        return toServiceAreaListItem(updatedArea);
    } catch (error) {
        if (isDuplicateKeyError(error)) {
            throw new AppError(
                "A service area with this name already exists in this city.",
                409
            );
        }

        throw error;
    }
};

export const updateServiceAreaStatus = async (
    id: string,
    isActive: boolean
): Promise<ServiceAreaListItem> => {
    const updatedArea = await ServiceAreaModel.findByIdAndUpdate(
        parseServiceAreaId(id),
        { $set: { isActive } },
        { new: true, runValidators: true }
    ).lean<ServiceArea>();

    if (!updatedArea) {
        throw new AppError("Service area not found.", 404);
    }

    return toServiceAreaListItem(updatedArea);
};

export const deleteServiceArea = async (
    id: string
): Promise<ServiceAreaListItem> => {
    const areaId = parseServiceAreaId(id);

    // Historical requests keep an area snapshot but still reference the id.
    // Deactivate a used area instead of destroying the record.
    const requestCount = await CollectionRequestModel.countDocuments({
        "serviceAreaSnapshot.areaId": areaId,
    });

    if (requestCount > 0) {
        throw new AppError(
            "This service area is used by existing collection requests. Deactivate it instead of deleting it.",
            409
        );
    }

    const deletedArea = await ServiceAreaModel.findByIdAndDelete(
        areaId
    ).lean<ServiceArea>();

    if (!deletedArea) {
        throw new AppError("Service area not found.", 404);
    }

    return toServiceAreaListItem(deletedArea);
};
