import type {
    CollectionRequestPagination,
    CollectionRequestStatus,
    PaymentStatus,
} from "./collection-request.js";

// Customer-owned request list row. Details reuse the existing
// CollectionRequestDetails type.
export interface CustomerCollectionRequestListItem {
    id: string;
    requestNumber: string;
    createdAt: string;
    status: CollectionRequestStatus;
    paymentStatus: PaymentStatus;
    categories: string[];
    estimatedWeight: number;
    actualWeight: number | null;
    estimatedFee: number;
    finalFee: number | null;
    preferredPickupDate: string;
    preferredPickupTime: string;
}

export interface CustomerCollectionRequestListResult {
    requests: CustomerCollectionRequestListItem[];
    pagination: CollectionRequestPagination;
}
