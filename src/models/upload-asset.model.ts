import mongoose, { Schema, type Model } from "mongoose";

import {
    UPLOAD_PURPOSES,
    type UploadAsset,
} from "../types/upload.js";

const uploadAssetSchema = new Schema<UploadAsset>(
    {
        url: {
            type: String,
            required: true,
            trim: true,
            maxlength: 2048,
        },

        ownerId: {
            type: Schema.Types.ObjectId,
            required: true,
            ref: "User",
        },

        purpose: {
            type: String,
            required: true,
            enum: [...UPLOAD_PURPOSES],
        },

        requestId: {
            type: Schema.Types.ObjectId,
            default: null,
            ref: "CollectionRequest",
        },

        consumedBy: {
            type: String,
            default: null,
            trim: true,
            maxlength: 120,
        },

        consumedAt: {
            type: Date,
            default: null,
        },
    },
    {
        timestamps: true,
        versionKey: false,
        collection: "upload_assets",
    }
);

// One registry entry per uploaded URL.
uploadAssetSchema.index({ url: 1 }, { unique: true });

uploadAssetSchema.index({ ownerId: 1, purpose: 1, createdAt: -1 });
uploadAssetSchema.index({ requestId: 1, purpose: 1 });
uploadAssetSchema.index({ consumedBy: 1 });

const UploadAssetModel: Model<UploadAsset> =
    (mongoose.models.UploadAsset as Model<UploadAsset> | undefined) ??
    mongoose.model<UploadAsset>("UploadAsset", uploadAssetSchema);

export default UploadAssetModel;
