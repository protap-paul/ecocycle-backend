import { Types } from "mongoose";

import OperatorUserModel from "../models/operator-user.model.js";

import AppError from "../utils/AppError.js";

import type { UpdateProfileInput } from "../validators/profile.validator.js";

import type { OperatorUserDocument } from "../types/operator.js";
import type { UserProfile } from "../types/profile.js";

const PROFILE_PROJECTION = {
    name: 1,
    email: 1,
    phoneNumber: 1,
    role: 1,
    image: 1,
    isActive: 1,
} as const;

const parseUserId = (userId: string): Types.ObjectId => {
    if (!Types.ObjectId.isValid(userId)) {
        throw new AppError("Invalid user ID.", 401);
    }

    return new Types.ObjectId(userId);
};

const toUserRole = (role: string): UserProfile["role"] =>
    role === "admin" || role === "operator" ? role : "customer";

const toUserProfile = (user: OperatorUserDocument): UserProfile => ({
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    phoneNumber: user.phoneNumber ?? "",
    role: toUserRole(user.role),
    image: user.image ?? null,
    isActive: user.isActive !== false,
});

// Scoped exclusively to the authenticated JWT user.
export const getUserProfile = async (
    userId: string
): Promise<UserProfile> => {
    const userObjectId = parseUserId(userId);

    const user = await OperatorUserModel.findOne(
        { _id: userObjectId },
        PROFILE_PROJECTION
    ).lean<OperatorUserDocument>();

    if (!user) {
        throw new AppError("User not found.", 404);
    }

    return toUserProfile(user);
};

export const updateUserProfile = async (
    userId: string,
    input: UpdateProfileInput
): Promise<UserProfile> => {
    const userObjectId = parseUserId(userId);

    const updates: Record<string, string> = {};

    if (input.name !== undefined) {
        updates.name = input.name;
    }

    if (input.phoneNumber !== undefined) {
        updates.phoneNumber = input.phoneNumber;
    }

    const user = await OperatorUserModel.findOneAndUpdate(
        { _id: userObjectId },
        { $set: updates },
        { new: true, projection: PROFILE_PROJECTION }
    ).lean<OperatorUserDocument>();

    if (!user) {
        throw new AppError("User not found.", 404);
    }

    return toUserProfile(user);
};
