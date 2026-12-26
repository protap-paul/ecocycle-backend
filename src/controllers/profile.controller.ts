import type { RequestHandler } from "express";

import * as profileService from "../services/profile.service.js";

import { updateProfileSchema } from "../validators/profile.validator.js";

// GET /api/me/profile
export const getMyProfile: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        if (!req.user) {
            res.status(401).json({
                success: false,
                message: "Authentication is required.",
            });
            return;
        }

        const profile = await profileService.getUserProfile(req.user.id);

        res.status(200).json({
            success: true,
            message: "Profile retrieved successfully.",
            data: profile,
        });
    } catch (error) {
        next(error);
    }
};

// PATCH /api/me/profile
export const updateMyProfile: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        if (!req.user) {
            res.status(401).json({
                success: false,
                message: "Authentication is required.",
            });
            return;
        }

        const validationResult = updateProfileSchema.safeParse(
            req.body ?? {}
        );

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid profile information.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const profile = await profileService.updateUserProfile(
            req.user.id,
            validationResult.data
        );

        res.status(200).json({
            success: true,
            message: "Profile updated successfully.",
            data: profile,
        });
    } catch (error) {
        next(error);
    }
};
