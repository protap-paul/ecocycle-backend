import { Router } from "express";

import verifyToken from "../middleware/verifyToken.js";
import requireRole from "../middleware/requireRole.js";
import { imageUploadParser } from "../middleware/imageUpload.js";

import {
    uploadCategoryImage,
    uploadCollectionProof,
    uploadProfileImage,
    uploadWasteImage,
} from "../controllers/upload.controller.js";

const router = Router();

// Every upload requires authentication. Role and ownership are enforced
// before the image body is read.
router.use(verifyToken);

// Admin-only category image.
router.post(
    "/category-image",
    requireRole("admin"),
    imageUploadParser,
    uploadCategoryImage
);

// Customer waste/request image (folder scoped to the JWT customer).
router.post(
    "/waste-image",
    requireRole("customer"),
    imageUploadParser,
    uploadWasteImage
);

// Collection proof for the assigned Operator's request only.
router.post(
    "/collection-proof/:requestId",
    requireRole("operator"),
    imageUploadParser,
    uploadCollectionProof
);

// The authenticated user's own profile image.
router.post("/profile-image", imageUploadParser, uploadProfileImage);

export default router;
