import mongoose, { Schema, type Model } from "mongoose";

import type { RecyclingCenter } from "../types/recycling-center.js";

const recyclingCenterSchema = new Schema<RecyclingCenter>(
    {
        name: {
            type: String,
            required: [true, "Center name is required"],
            trim: true,
            minlength: [2, "Center name must be at least 2 characters"],
            maxlength: [120, "Center name cannot exceed 120 characters"],
        },

        address: {
            type: String,
            required: [true, "Center address is required"],
            trim: true,
            minlength: [5, "Center address must be at least 5 characters"],
            maxlength: [300, "Center address cannot exceed 300 characters"],
        },

        isActive: {
            type: Boolean,
            default: true,
        },
    },
    {
        timestamps: true,
        versionKey: false,
        collection: "recycling_centers",
    }
);

// One center name, case-insensitive
recyclingCenterSchema.index(
    { name: 1 },
    {
        unique: true,
        collation: { locale: "en", strength: 2 },
    }
);

// Admin list filters, sorting and active-only Operator selection
recyclingCenterSchema.index({ isActive: 1, name: 1 });

const RecyclingCenterModel: Model<RecyclingCenter> =
    (mongoose.models.RecyclingCenter as
        | Model<RecyclingCenter>
        | undefined) ??
    mongoose.model<RecyclingCenter>(
        "RecyclingCenter",
        recyclingCenterSchema
    );

export default RecyclingCenterModel;
