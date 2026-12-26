import type { Request, RequestHandler } from "express";
import { Types } from "mongoose";

import CollectionRequestModel from "../models/collection-request.model.js";
import RecyclingRecordModel from "../models/recycling-record.model.js";
import WasteCategoryModel from "../models/waste-category.model.js";
import { assertUploadedAsset } from "../services/upload.service.js";
import AppError from "../utils/AppError.js";

import {
    createWasteCategorySchema,
    updateWasteCategorySchema,
} from "../validators/waste-category.validator.js";

// Extract and validate a MongoDB ObjectId from route parameters
const getValidCategoryId = (req: Request): string | null => {
    const rawId = req.params.id;
    const id = Array.isArray(rawId) ? rawId[0] : rawId;

    if (typeof id !== "string" || !/^[a-f\d]{24}$/i.test(id)) {
        return null;
    }

    return id;
};

// Get all waste categories (Active + Inactive)
export const getAllWasteCategories: RequestHandler = async (
    _req,
    res,
    next
) => {
    try {
        const categories = await WasteCategoryModel.find()
            .sort({ createdAt: -1 })
            .lean();

        res.status(200).json({
            success: true,
            message: "Waste categories retrieved successfully.",
            data: categories,
        });
    } catch (error) {
        next(error);
    }
};

// Create a new waste category
export const createWasteCategory: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const validationResult =
            createWasteCategorySchema.safeParse(req.body);

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid waste category information.",
                errors: validationResult.error.issues,
            });
            return;
        }

        if (!req.user) {
            res.status(401).json({
                success: false,
                message: "Authentication is required.",
            });
            return;
        }

        // Category images must come from an Admin upload in this deployment.
        await assertUploadedAsset({
            url: validationResult.data.image,
            ownerId: new Types.ObjectId(req.user.id),
            purpose: "CATEGORY",
        });

        const category = await WasteCategoryModel.create(
            validationResult.data
        );

        res.status(201).json({
            success: true,
            message: "Waste category created successfully.",
            data: category,
        });
    } catch (error) {
        next(error);
    }
};

// Update an existing waste category
export const updateWasteCategory: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const rawId = req.params.id;
        const id = Array.isArray(rawId) ? rawId[0] : rawId;

        if (typeof id !== "string" || !/^[a-f\d]{24}$/i.test(id)) {
            res.status(400).json({
                success: false,
                message: "Invalid waste category ID.",
            });
            return;
        }

        const validationResult =
            updateWasteCategorySchema.safeParse(req.body);

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid waste category information.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const existingCategory = await WasteCategoryModel.findById(
            id
        ).lean();

        if (!existingCategory) {
            res.status(404).json({
                success: false,
                message: "Waste category not found.",
            });
            return;
        }

        // An unchanged image is preserved as-is; a replacement must be an
        // upload owned by this Admin.
        if (
            validationResult.data.image !== undefined &&
            validationResult.data.image !== existingCategory.image
        ) {
            if (!req.user) {
                res.status(401).json({
                    success: false,
                    message: "Authentication is required.",
                });
                return;
            }

            await assertUploadedAsset({
                url: validationResult.data.image,
                ownerId: new Types.ObjectId(req.user.id),
                purpose: "CATEGORY",
            });
        }

        const updatedCategory =
            await WasteCategoryModel.findByIdAndUpdate(
                id,
                {
                    $set: validationResult.data,
                },
                {
                    new: true,
                    runValidators: true,
                }
            );

        res.status(200).json({
            success: true,
            message: "Waste category updated successfully.",
            data: updatedCategory,
        });
    } catch (error) {
        next(error);
    }
};

// Update waste category active status
export const updateWasteCategoryStatus: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const rawId = req.params.id;
        const id = Array.isArray(rawId) ? rawId[0] : rawId;

        if (typeof id !== "string" || !/^[a-f\d]{24}$/i.test(id)) {
            res.status(400).json({
                success: false,
                message: "Invalid waste category ID.",
            });
            return;
        }

        const { isActive } = req.body;

        if (typeof isActive !== "boolean") {
            res.status(400).json({
                success: false,
                message: "isActive must be a boolean value.",
            });
            return;
        }

        const updatedCategory =
            await WasteCategoryModel.findByIdAndUpdate(
                id,
                { $set: { isActive } },
                {
                    new: true,
                    runValidators: true,
                }
            );

        if (!updatedCategory) {
            res.status(404).json({
                success: false,
                message: "Waste category not found.",
            });
            return;
        }

        res.status(200).json({
            success: true,
            message: `Waste category ${isActive ? "activated" : "deactivated"} successfully.`,
            data: updatedCategory,
        });
    } catch (error) {
        next(error);
    }
};

// Get a single waste category by ID
export const getWasteCategoryById: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const id = getValidCategoryId(req);

        if (!id) {
            res.status(400).json({
                success: false,
                message: "Invalid waste category ID.",
            });
            return;
        }

        const category = await WasteCategoryModel.findById(id).lean();

        if (!category) {
            res.status(404).json({
                success: false,
                message: "Waste category not found.",
            });
            return;
        }

        res.status(200).json({
            success: true,
            message: "Waste category retrieved successfully.",
            data: category,
        });
    } catch (error) {
        next(error);
    }
};

// Permanently delete a waste category that has never been used
export const deleteWasteCategory: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const id = getValidCategoryId(req);

        if (!id) {
            res.status(400).json({
                success: false,
                message: "Invalid waste category ID.",
            });
            return;
        }

        const categoryObjectId = new Types.ObjectId(id);

        // Historical request and recycling records reference the category.
        // They must stay intact, so a used category is deactivated instead.
        const [requestCount, recyclingCount] = await Promise.all([
            CollectionRequestModel.countDocuments({
                "items.categoryId": categoryObjectId,
            }),
            RecyclingRecordModel.countDocuments({
                "items.categoryId": categoryObjectId,
            }),
        ]);

        if (requestCount > 0 || recyclingCount > 0) {
            throw new AppError(
                "This waste category is used by existing collection or recycling records. Deactivate it instead of deleting it.",
                409
            );
        }

        const deletedCategory =
            await WasteCategoryModel.findByIdAndDelete(id);

        if (!deletedCategory) {
            res.status(404).json({
                success: false,
                message: "Waste category not found.",
            });
            return;
        }

        res.status(200).json({
            success: true,
            message: "Waste category deleted successfully.",
            data: deletedCategory,
        });
    } catch (error) {
        next(error);
    }
};