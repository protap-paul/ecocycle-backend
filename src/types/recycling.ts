import type { Types } from "mongoose";

import type {
    CollectionRequestStatus,
    PaymentStatus,
} from "./collection-request.js";

// Recycling record lifecycle. This is separate from the collection request
// status: PENDING means sorting is still in progress, PROCESSED means every
// category has been processed and the request may be completed.
export const RECYCLING_PROCESSING_STATUSES = [
    "PENDING",
    "PROCESSED",
] as const;

export type RecyclingProcessingStatus =
    (typeof RECYCLING_PROCESSING_STATUSES)[number];

// One category row inside a recycling record. Weights are snapshots owned by
// the backend: actualWeight comes from the collection, while the recyclable
// and non-recyclable parts are entered by the assigned Operator.
export interface RecyclingRecordItem {
    categoryId: Types.ObjectId;
    name: string;
    actualWeight: number;
    recyclableWeight: number;
    nonRecyclableWeight: number;
    processingStatus: RecyclingProcessingStatus;
    processedAt: Date | null;
    processedBy: Types.ObjectId | null;
}

// Persistent recycling document (collection: recycling_records).
export interface RecyclingRecord {
    _id: Types.ObjectId;
    requestId: Types.ObjectId;
    customerId: Types.ObjectId;
    operatorId: Types.ObjectId;
    items: RecyclingRecordItem[];
    processingStatus: RecyclingProcessingStatus;
    recycledWeight: number;
    nonRecycledWeight: number;
    totalActualWeight: number;
    // Null until a recycling-center module exists.
    recyclingCenterId: Types.ObjectId | null;
    recyclingCenterName: string | null;
    notes: string | null;
    processedAt: Date | null;
    processedBy: Types.ObjectId | null;
    createdAt: Date;
    updatedAt: Date;
}

// Safe public representation.
export interface RecyclingItemDetails {
    categoryId: string;
    name: string;
    actualWeight: number;
    recyclableWeight: number;
    nonRecyclableWeight: number;
    processingStatus: RecyclingProcessingStatus;
    processedAt: string | null;
}

export interface RecyclingDetails {
    id: string;
    requestId: string;
    processingStatus: RecyclingProcessingStatus;
    items: RecyclingItemDetails[];
    recycledWeight: number;
    nonRecycledWeight: number;
    totalActualWeight: number;
    recyclingCenterId: string | null;
    recyclingCenterName: string | null;
    notes: string | null;
    processedAt: string | null;
    createdAt: string;
    updatedAt: string;
}

// Customer/Admin-safe view of a completed recycling record. Internal ids,
// operator/customer references and gateway data are intentionally excluded.
export interface RecyclingVisibilityItemDetails {
    name: string;
    actualWeight: number;
    recyclableWeight: number;
    nonRecyclableWeight: number;
}

export interface RecyclingVisibilityDetails {
    processingStatus: RecyclingProcessingStatus;
    items: RecyclingVisibilityItemDetails[];
    recycledWeight: number;
    nonRecycledWeight: number;
    totalActualWeight: number;
    notes: string | null;
    recyclingCenterName: string | null;
    processedAt: string | null;
}

export interface RecyclingPagination {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
}

export const RECYCLING_QUEUE_STAGES = [
    "all",
    "ready",
    "pending",
    "processed",
] as const;

export type RecyclingQueueStage =
    (typeof RECYCLING_QUEUE_STAGES)[number];

export interface RecyclingQueueItem {
    id: string;
    requestNumber: string;
    customerName: string;
    status: CollectionRequestStatus;
    paymentStatus: PaymentStatus;
    finalFee: number | null;
    totalActualWeight: number;
    recycling: {
        recordId: string | null;
        processingStatus: RecyclingProcessingStatus | null;
        processedItems: number;
        totalItems: number;
        processedAt: string | null;
    };
}

export interface RecyclingQueueResult {
    requests: RecyclingQueueItem[];
    pagination: RecyclingPagination;
}

// One assigned request prepared for the recycling form.
export interface OperatorRecyclingDetails {
    request: {
        id: string;
        requestNumber: string;
        customerName: string;
        status: CollectionRequestStatus;
        paymentStatus: PaymentStatus;
        finalFee: number | null;
        collectedAt: string | null;
    };
    items: Array<{
        categoryId: string;
        name: string;
        actualWeight: number | null;
    }>;
    canRecycle: boolean;
    recycling: RecyclingDetails | null;
}
