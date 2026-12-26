import type { Types } from "mongoose";

export const UPLOAD_PURPOSES = [
    "CATEGORY",
    "WASTE",
    "COLLECTION_PROOF",
    "PROFILE",
] as const;

export type UploadPurpose = (typeof UPLOAD_PURPOSES)[number];

// Server-side registry of assets uploaded through EcoCycle. A client-supplied
// URL is only usable when it matches an asset owned by the caller.
export interface UploadAsset {
    _id: Types.ObjectId;
    url: string;
    ownerId: Types.ObjectId;
    purpose: UploadPurpose;
    // Set for uploads scoped to one collection request (collection proofs).
    requestId: Types.ObjectId | null;
    // Set once the asset is attached to a request/collection.
    consumedBy: string | null;
    consumedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
}
