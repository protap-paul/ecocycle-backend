import mongoose, { Schema, type Model } from "mongoose";

import type { ServiceArea } from "../types/service-area.js";

const serviceAreaSchema = new Schema<ServiceArea>(
    {
        name: {
            type: String,
            required: [true, "Area name is required"],
            trim: true,
            minlength: [2, "Area name must be at least 2 characters"],
            maxlength: [100, "Area name cannot exceed 100 characters"],
        },

        city: {
            type: String,
            required: [true, "City or district is required"],
            trim: true,
            minlength: [
                2,
                "City or district must be at least 2 characters",
            ],
            maxlength: [
                100,
                "City or district cannot exceed 100 characters",
            ],
        },

        description: {
            type: String,
            required: [true, "Area description is required"],
            trim: true,
            minlength: [
                10,
                "Description must be at least 10 characters",
            ],
            maxlength: [500, "Description cannot exceed 500 characters"],
        },

        isActive: {
            type: Boolean,
            default: true,
        },
    },
    {
        timestamps: true,
        versionKey: false,
        collection: "service_areas",
    }
);

// One area name per city, case-insensitive
serviceAreaSchema.index(
    { name: 1, city: 1 },
    {
        unique: true,
        collation: { locale: "en", strength: 2 },
    }
);

// Admin list filters and sorting
serviceAreaSchema.index({ isActive: 1, city: 1, name: 1 });
serviceAreaSchema.index({ city: 1 });

const ServiceAreaModel: Model<ServiceArea> =
    (mongoose.models.ServiceArea as Model<ServiceArea> | undefined) ??
    mongoose.model<ServiceArea>("ServiceArea", serviceAreaSchema);

export default ServiceAreaModel;
