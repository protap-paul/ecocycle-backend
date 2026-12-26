import mongoose, { Schema, type Model } from "mongoose";
import type { WasteCategory } from "../types/waste-category.js";

const wasteCategorySchema = new Schema<WasteCategory>(
    {
        name: {
            type: String,
            required: [true, "Category name is required"],
            trim: true,
            unique: true,
            minlength: [2, "Category name must be at least 2 characters"],
            maxlength: [50, "Category name cannot exceed 50 characters"],
        },

        description: {
            type: String,
            required: [true, "Category description is required"],
            trim: true,
            maxlength: [500, "Description cannot exceed 500 characters"],
        },

        image: {
            type: String,
            required: [true, "Category image is required"],
            trim: true,
        },

        acceptedWaste: {
            type: [String],
            required: true,
            default: [],
        },

        pricePerKg: {
            type: Number,
            required: [true, "Price per kilogram is required"],
            min: [0, "Price cannot be negative"],
        },

        isActive: {
            type: Boolean,
            default: true,
        },
    },
    {
        timestamps: true,
        versionKey: false,
        collection: "waste_categories",
    }
);

const WasteCategoryModel: Model<WasteCategory> =
    (mongoose.models.WasteCategory as Model<WasteCategory> | undefined) ??
    mongoose.model<WasteCategory>("WasteCategory", wasteCategorySchema);

export default WasteCategoryModel;