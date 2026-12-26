import type { Request, RequestHandler } from "express";

import * as uploadService from "../services/upload.service.js";

import { getOperatorRequestScopeForRequestId } from "../utils/operator-request-scope.js";
import { validateImageBuffer } from "../utils/image-file.js";

const getDeclaredMimeType = (req: Request): string | undefined => {
    const header = req.headers["content-type"];

    return typeof header === "string" ? header : undefined;
};

const getRequestId = (req: Request): string => {
    const rawId = req.params.requestId;

    return Array.isArray(rawId) ? (rawId[0] ?? "") : (rawId ?? "");
};

// POST /api/uploads/category-image (Admin)
export const uploadCategoryImage: RequestHandler = async (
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

        const image = validateImageBuffer(
            req.body,
            getDeclaredMimeType(req)
        );

        const uploaded = await uploadService.uploadCategoryImage(
            req.user.id,
            image
        );

        res.status(201).json({
            success: true,
            message: "Category image uploaded successfully.",
            data: uploaded,
        });
    } catch (error) {
        next(error);
    }
};

// POST /api/uploads/waste-image (Customer)
export const uploadWasteImage: RequestHandler = async (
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

        const image = validateImageBuffer(
            req.body,
            getDeclaredMimeType(req)
        );

        const uploaded = await uploadService.uploadWasteImage(
            req.user.id,
            image
        );

        res.status(201).json({
            success: true,
            message: "Waste image uploaded successfully.",
            data: uploaded,
        });
    } catch (error) {
        next(error);
    }
};

// POST /api/uploads/collection-proof/:requestId (assigned Operator)
export const uploadCollectionProof: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const scope = getOperatorRequestScopeForRequestId(
            req,
            getRequestId(req)
        );

        const image = validateImageBuffer(
            req.body,
            getDeclaredMimeType(req)
        );

        const uploaded = await uploadService.uploadCollectionProof(
            scope,
            image
        );

        res.status(201).json({
            success: true,
            message: "Collection proof uploaded successfully.",
            data: uploaded,
        });
    } catch (error) {
        next(error);
    }
};

// POST /api/uploads/profile-image (any authenticated user)
export const uploadProfileImage: RequestHandler = async (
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

        const image = validateImageBuffer(
            req.body,
            getDeclaredMimeType(req)
        );

        const uploaded = await uploadService.uploadProfileImage(
            req.user.id,
            image
        );

        res.status(201).json({
            success: true,
            message: "Profile image uploaded successfully.",
            data: uploaded,
        });
    } catch (error) {
        next(error);
    }
};
