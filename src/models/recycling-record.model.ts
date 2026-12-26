import mongoose, { Schema, type Model } from "mongoose";

import {
    RECYCLING_PROCESSING_STATUSES,
    type RecyclingRecord,
} from "../types/recycling.js";

const recyclingRecordItemSchema = new Schema(
    {
        categoryId: {
            type: Schema.Types.ObjectId,
            required: true,
            ref: "WasteCategory",
        },

        // Immutable snapshot from the collection request item.
        name: {
            type: String,
            required: true,
            trim: true,
            maxlength: 50,
        },

        actualWeight: {
            type: Number,
            required: true,
            min: 0,
        },

        recyclableWeight: {
            type: Number,
            required: true,
            min: 0,
        },

        nonRecyclableWeight: {
            type: Number,
            required: true,
            min: 0,
        },

        processingStatus: {
            type: String,
            required: true,
            enum: [...RECYCLING_PROCESSING_STATUSES],
            default: "PENDING",
        },

        processedAt: {
            type: Date,
            default: null,
        },

        processedBy: {
            type: Schema.Types.ObjectId,
            default: null,
            ref: "User",
        },
    },
    { _id: false }
);

const recyclingRecordSchema = new Schema<RecyclingRecord>(
    {
        requestId: {
            type: Schema.Types.ObjectId,
            required: true,
            ref: "CollectionRequest",
        },

        customerId: {
            type: Schema.Types.ObjectId,
            required: true,
            ref: "User",
        },

        operatorId: {
            type: Schema.Types.ObjectId,
            required: true,
            ref: "User",
        },

        items: {
            type: [recyclingRecordItemSchema],
            required: true,
            validate: {
                validator: (items: unknown[]) => items.length > 0,
                message:
                    "At least one recycled waste category is required",
            },
        },

        processingStatus: {
            type: String,
            required: true,
            enum: [...RECYCLING_PROCESSING_STATUSES],
            default: "PENDING",
        },

        recycledWeight: {
            type: Number,
            required: true,
            min: 0,
        },

        nonRecycledWeight: {
            type: Number,
            required: true,
            min: 0,
        },

        totalActualWeight: {
            type: Number,
            required: true,
            min: 0,
        },

        // Optional center selected by the Operator. The id is a historical
        // reference and the name is an immutable snapshot, so deactivating or
        // renaming a center never changes old records.
        recyclingCenterId: {
            type: Schema.Types.ObjectId,
            default: null,
            ref: "RecyclingCenter",
        },

        recyclingCenterName: {
            type: String,
            default: null,
            trim: true,
            maxlength: 120,
        },

        notes: {
            type: String,
            default: null,
            trim: true,
            maxlength: 1000,
        },

        processedAt: {
            type: Date,
            default: null,
        },

        processedBy: {
            type: Schema.Types.ObjectId,
            default: null,
            ref: "User",
        },
    },
    {
        timestamps: true,
        versionKey: false,
        collection: "recycling_records",
    }
);

// One recycling record per collection request.
recyclingRecordSchema.index({ requestId: 1 }, { unique: true });

// Operator and customer history, plus dashboard processing queries.
recyclingRecordSchema.index({ operatorId: 1, createdAt: -1 });
recyclingRecordSchema.index({ customerId: 1, createdAt: -1 });
recyclingRecordSchema.index({ processingStatus: 1, processedAt: -1 });
// Recycling center performance aggregation
recyclingRecordSchema.index({ recyclingCenterId: 1, processingStatus: 1 });

const RecyclingRecordModel: Model<RecyclingRecord> =
    (mongoose.models.RecyclingRecord as
        | Model<RecyclingRecord>
        | undefined) ??
    mongoose.model<RecyclingRecord>(
        "RecyclingRecord",
        recyclingRecordSchema
    );

export default RecyclingRecordModel;
