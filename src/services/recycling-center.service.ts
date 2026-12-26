import { Types, type QueryFilter } from "mongoose";

import RecyclingCenterModel from "../models/recycling-center.model.js";
import AppError from "../utils/AppError.js";

import type {
    ActiveRecyclingCenter,
    CreateRecyclingCenterInput,
    ListRecyclingCentersQuery,
    RecyclingCenter,
    RecyclingCenterListItem,
    RecyclingCenterListResult,
    RecyclingCenterStats,
    UpdateRecyclingCenterInput,
} from "../types/recycling-center.js";

const escapeRegExp = (value: string): string =>
    value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const isDuplicateKeyError = (error: unknown): boolean =>
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === 11000;

const toRecyclingCenterListItem = (
    center: RecyclingCenter
): RecyclingCenterListItem => ({
    id: center._id.toString(),
    name: center.name,
    address: center.address,
    isActive: center.isActive,
    createdAt: new Date(center.createdAt).toISOString(),
    updatedAt: new Date(center.updatedAt).toISOString(),
});

const toActiveRecyclingCenter = (
    center: RecyclingCenter
): ActiveRecyclingCenter => ({
    id: center._id.toString(),
    name: center.name,
    address: center.address,
});

const parseCenterId = (id: string): Types.ObjectId => {
    if (!Types.ObjectId.isValid(id)) {
        throw new AppError("Invalid recycling center ID.", 400);
    }

    return new Types.ObjectId(id);
};

const buildCenterIdentityFilter = (
    name: string,
    excludeId?: Types.ObjectId
): QueryFilter<RecyclingCenter> => {
    const filter: QueryFilter<RecyclingCenter> = {
        name: new RegExp(`^${escapeRegExp(name)}$`, "i"),
    };

    if (excludeId) {
        filter._id = { $ne: excludeId };
    }

    return filter;
};

export const getRecyclingCenterStats =
    async (): Promise<RecyclingCenterStats> => {
        const [total, inactive] = await Promise.all([
            RecyclingCenterModel.countDocuments(),
            RecyclingCenterModel.countDocuments({ isActive: false }),
        ]);

        return {
            total,
            active: total - inactive,
            inactive,
        };
    };

export const listRecyclingCenters = async (
    query: ListRecyclingCentersQuery
): Promise<RecyclingCenterListResult> => {
    const filter: QueryFilter<RecyclingCenter> = {};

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
            { address: searchPattern },
        ];
    }

    const skip = (query.page - 1) * query.limit;
    const sortDirection = query.sortOrder === "asc" ? 1 : -1;

    const [centers, total, stats] = await Promise.all([
        RecyclingCenterModel.find(filter)
            .sort({
                [query.sortBy]: sortDirection,
                _id: -1,
            })
            .skip(skip)
            .limit(query.limit)
            .lean<RecyclingCenter[]>(),

        RecyclingCenterModel.countDocuments(filter),

        getRecyclingCenterStats(),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / query.limit));

    return {
        centers: centers.map(toRecyclingCenterListItem),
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

// Active centers only, used when the Operator records recycling.
export const getActiveRecyclingCenters = async (): Promise<
    ActiveRecyclingCenter[]
> => {
    const centers = await RecyclingCenterModel.find({ isActive: true })
        .select("name address")
        .sort({ name: 1 })
        .lean<RecyclingCenter[]>();

    return centers.map(toActiveRecyclingCenter);
};

export const getRecyclingCenterById = async (
    id: string
): Promise<RecyclingCenterListItem> => {
    const center = await RecyclingCenterModel.findById(
        parseCenterId(id)
    ).lean<RecyclingCenter>();

    if (!center) {
        throw new AppError("Recycling center not found.", 404);
    }

    return toRecyclingCenterListItem(center);
};

export const createRecyclingCenter = async (
    input: CreateRecyclingCenterInput
): Promise<RecyclingCenterListItem> => {
    const existingCenter = await RecyclingCenterModel.findOne(
        buildCenterIdentityFilter(input.name)
    ).lean();

    if (existingCenter) {
        throw new AppError(
            "A recycling center with this name already exists.",
            409
        );
    }

    try {
        const center = await RecyclingCenterModel.create(input);

        return toRecyclingCenterListItem(center.toObject());
    } catch (error) {
        if (isDuplicateKeyError(error)) {
            throw new AppError(
                "A recycling center with this name already exists.",
                409
            );
        }

        throw error;
    }
};

export const updateRecyclingCenter = async (
    id: string,
    input: UpdateRecyclingCenterInput
): Promise<RecyclingCenterListItem> => {
    const centerId = parseCenterId(id);

    if (input.name !== undefined) {
        const duplicateCenter = await RecyclingCenterModel.findOne(
            buildCenterIdentityFilter(input.name, centerId)
        ).lean();

        if (duplicateCenter) {
            throw new AppError(
                "A recycling center with this name already exists.",
                409
            );
        }
    }

    try {
        const updatedCenter =
            await RecyclingCenterModel.findByIdAndUpdate(
                centerId,
                { $set: input },
                { new: true, runValidators: true }
            ).lean<RecyclingCenter>();

        if (!updatedCenter) {
            throw new AppError("Recycling center not found.", 404);
        }

        return toRecyclingCenterListItem(updatedCenter);
    } catch (error) {
        if (isDuplicateKeyError(error)) {
            throw new AppError(
                "A recycling center with this name already exists.",
                409
            );
        }

        throw error;
    }
};

/**
 * Activate or deactivate a center.
 *
 * Centers are intentionally never deleted: recycling records store both the
 * center id and a name snapshot, and deactivation only removes the center
 * from new selections. Historical records stay untouched.
 */
export const updateRecyclingCenterStatus = async (
    id: string,
    isActive: boolean
): Promise<RecyclingCenterListItem> => {
    const updatedCenter = await RecyclingCenterModel.findByIdAndUpdate(
        parseCenterId(id),
        { $set: { isActive } },
        { new: true, runValidators: true }
    ).lean<RecyclingCenter>();

    if (!updatedCenter) {
        throw new AppError("Recycling center not found.", 404);
    }

    return toRecyclingCenterListItem(updatedCenter);
};
