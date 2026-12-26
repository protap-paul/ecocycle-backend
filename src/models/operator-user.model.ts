import mongoose, { Schema, type Model } from "mongoose";

import type { OperatorUserDocument } from "../types/operator.js";

// Better Auth owns the "user" collection through its official MongoDB
// adapter. This Mongoose model is a typed management projection used by the
// Admin Operator module for queries and targeted updates (role, flags).
// `strict: false` keeps every Better Auth-owned field intact.
const operatorUserSchema = new Schema<OperatorUserDocument>(
    {
        name: {
            type: String,
            required: true,
            trim: true,
        },

        email: {
            type: String,
            required: true,
            trim: true,
            lowercase: true,
        },

        phoneNumber: {
            type: String,
            default: null,
        },

        role: {
            type: String,
            required: true,
        },

        isActive: {
            type: Boolean,
            default: true,
        },

        mustChangePassword: {
            type: Boolean,
            default: false,
        },

        emailVerified: {
            type: Boolean,
            default: false,
        },

        image: {
            type: String,
            default: null,
        },

        createdAt: {
            type: Date,
        },

        updatedAt: {
            type: Date,
        },
    },
    {
        collection: "user",
        strict: false,
        versionKey: false,
        timestamps: false,
    }
);

// Role/status filtering for operator lists and dashboard user counts
operatorUserSchema.index({ role: 1, isActive: 1 });

const OperatorUserModel: Model<OperatorUserDocument> =
    (mongoose.models.OperatorUser as
        | Model<OperatorUserDocument>
        | undefined) ??
    mongoose.model<OperatorUserDocument>(
        "OperatorUser",
        operatorUserSchema
    );

export default OperatorUserModel;
