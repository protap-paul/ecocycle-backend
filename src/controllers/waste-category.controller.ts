import type { RequestHandler } from "express";
import WasteCategoryModel from "../models/waste-category.model.js";

export const getActiveWasteCategories: RequestHandler = async (
    _req,
    res,
    next
) => {
    try {
        const categories = await WasteCategoryModel.find({
            isActive: true,
        })
            .select("name description image acceptedWaste pricePerKg")
            .sort({ name: 1 })
            .lean();

        res.status(200).json({
            success: true,
            message: "Waste categories retrieved successfully",
            data: categories,
        });
    } catch (error) {
        next(error);
    }
};