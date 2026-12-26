import type {
    CollectionRequestStatus,
    CollectionRequestTimelineDetails,
    PaymentStatus,
} from "./collection-request.js";

// One waste category line shown in the Operator Assigned Requests list.
export interface OperatorAssignedRequestWasteCategory {
    categoryId: string;
    name: string;
    estimatedWeight: number;
}

// Operator-owned request list row. Customer contact and pickup snapshots
// are included because the Operator must be able to plan the pickup.
export interface OperatorAssignedRequestListItem {
    id: string;
    requestNumber: string;
    customer: {
        name: string;
        email: string;
        phoneNumber: string;
    };
    pickupAddress: string;
    preferredPickupDate: string;
    preferredPickupTime: string;
    wasteCategories: OperatorAssignedRequestWasteCategory[];
    estimatedWeight: number;
    status: CollectionRequestStatus;
    createdAt: string;
}

export interface OperatorAssignedRequestPagination {
    currentPage: number;
    limit: number;
    totalItems: number;
    totalPages: number;
}

export interface OperatorAssignedRequestListResult {
    requests: OperatorAssignedRequestListItem[];
    pagination: OperatorAssignedRequestPagination;
}

// One waste category snapshot in the Operator request details.
export interface OperatorAssignedRequestItemDetails {
    categoryId: string;
    name: string;
    image: string;
    estimatedWeight: number;
    pricePerKg: number;
    estimatedFee: number | null;
    actualWeight: number | null;
    actualLineTotal: number | null;
}

// Operator-safe request details. Workflow audit internals (assignment
// history, rejection history, actor ids, final fees) are deliberately not
// part of this DTO.
export interface OperatorAssignedRequestDetails {
    id: string;
    requestNumber: string;
    customer: {
        name: string;
        email: string;
        phoneNumber: string;
    };
    pickupAddress: string;
    serviceArea: {
        name: string;
        city: string;
    };
    preferredPickupDate: string;
    preferredPickupTime: string;
    scheduledPickupDate: string | null;
    scheduledPickupTime: string | null;
    scheduledAt: string | null;
    pickupInstructions: string | null;
    wasteCategories: OperatorAssignedRequestItemDetails[];
    totalEstimatedWeight: number;
    // Stored request-level estimated fee (not a final fee).
    estimatedFee: number;
    // Backend-calculated fee after collection; null until collected.
    finalFee: number | null;
    collectionProofUrl: string | null;
    collectionNotes: string | null;
    collectedAt: string | null;
    status: CollectionRequestStatus;
    paymentStatus: PaymentStatus;
    createdAt: string;
    timeline: CollectionRequestTimelineDetails[];
}
