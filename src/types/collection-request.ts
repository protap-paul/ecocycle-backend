import type { Types } from "mongoose";

import type { RecyclingVisibilityDetails } from "./recycling.js";

// Request workflow statuses
export const COLLECTION_REQUEST_STATUSES = [
    "REQUESTED",
    "APPROVED",
    "REJECTED",
    "SCHEDULED",
    "COLLECTED",
    "AWAITING_PAYMENT",
    "PAID",
    "COMPLETED",
    "CANCELLED",
] as const;

export type CollectionRequestStatus =
    (typeof COLLECTION_REQUEST_STATUSES)[number];

// Payment status is intentionally separate from the request status
export const PAYMENT_STATUSES = [
    "UNPAID",
    "PENDING",
    "PAID",
    "FAILED",
] as const;

export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const REQUEST_STATUS_FILTERS = [
    "all",
    ...COLLECTION_REQUEST_STATUSES,
] as const;

export const REQUEST_PAYMENT_FILTERS = [
    "all",
    ...PAYMENT_STATUSES,
] as const;

// Time slots offered by the customer pickup form
export const PICKUP_TIME_SLOTS = [
    "08:00 AM - 10:00 AM",
    "10:00 AM - 12:00 PM",
    "12:00 PM - 02:00 PM",
    "02:00 PM - 04:00 PM",
    "04:00 PM - 06:00 PM",
] as const;

export type PickupTimeSlot = (typeof PICKUP_TIME_SLOTS)[number];

export const REQUEST_SORT_FIELDS = [
    "createdAt",
    "requestNumber",
    "preferredPickupDate",
    "estimatedFee",
] as const;

export type RequestSortField =
    (typeof REQUEST_SORT_FIELDS)[number];

export type RequestSortOrder = "asc" | "desc";

export const TIMELINE_ACTOR_ROLES = [
    "customer",
    "admin",
    "operator",
    "system",
] as const;

export type TimelineActorRole =
    (typeof TIMELINE_ACTOR_ROLES)[number];

// Assignment audit trail actions
export const ASSIGNMENT_ACTIONS = ["ASSIGNED", "REASSIGNED"] as const;

export type AssignmentAction =
    (typeof ASSIGNMENT_ACTIONS)[number];

// Immutable customer information copied at request creation
export interface CustomerSnapshot {
    name: string;
    email: string;
    phoneNumber: string;
}

// Immutable operator information copied when assigned
export interface OperatorSnapshot {
    name: string;
    email: string;
    phoneNumber: string;
}

// Immutable service area information copied at request creation
export interface ServiceAreaSnapshot {
    areaId: Types.ObjectId;
    name: string;
    city: string;
}

// One waste category line with its price snapshot
export interface CollectionRequestItem {
    categoryId: Types.ObjectId;
    name: string;
    image: string;
    pricePerKg: number;
    acceptedWaste: string[];
    estimatedWeight: number;
    // Saved category-level fee: estimatedWeight × pricePerKg
    estimatedFee: number;
    actualWeight: number | null;
    // Optional customer-provided note and waste photo for this category
    description: string | null;
    wasteImage: string | null;
}

export interface CollectionRequestTimelineEntry {
    status: CollectionRequestStatus;
    message: string;
    actorRole: TimelineActorRole;
    actorId: string | null;
    createdAt: Date;
}

// Immutable audit record for every operator assignment / reassignment
export interface OperatorAssignmentHistoryEntry {
    operatorId: Types.ObjectId;
    operatorSnapshot: OperatorSnapshot;
    assignedBy: Types.ObjectId;
    assignedAt: Date;
    action: AssignmentAction;
    previousOperatorId: Types.ObjectId | null;
    previousOperatorSnapshot: OperatorSnapshot | null;
    note: string | null;
}

// Immutable audit record for a request rejection
export interface RejectionHistoryEntry {
    reason: string;
    rejectedBy: Types.ObjectId;
    rejectedAt: Date;
    previousStatus: CollectionRequestStatus;
}

export interface CollectionRequest {
    _id: Types.ObjectId;
    requestNumber: string;
    customerId: Types.ObjectId;
    customerSnapshot: CustomerSnapshot;
    items: CollectionRequestItem[];
    pickupAddress: string;
    serviceAreaSnapshot: ServiceAreaSnapshot;
    preferredPickupDate: Date;
    preferredPickupTime: string;
    scheduledPickupDate: Date | null;
    scheduledPickupTime: string | null;
    scheduledAt: Date | null;
    scheduledBy: Types.ObjectId | null;
    collectionProofUrl: string | null;
    collectionNotes: string | null;
    collectedAt: Date | null;
    collectedBy: Types.ObjectId | null;
    description: string | null;
    wasteImages: string[];
    pickupInstructions: string | null;
    status: CollectionRequestStatus;
    paymentStatus: PaymentStatus;
    estimatedFee: number;
    finalFee: number | null;
    operatorId: Types.ObjectId | null;
    operatorSnapshot: OperatorSnapshot | null;
    approvedBy: Types.ObjectId | null;
    approvedAt: Date | null;
    assignmentHistory: OperatorAssignmentHistoryEntry[];
    rejectionReason: string | null;
    rejectedBy: Types.ObjectId | null;
    rejectedAt: Date | null;
    rejectionHistory: RejectionHistoryEntry[];
    // Client-generated idempotency key for duplicate submission protection
    submissionKey?: string | null;
    timeline: CollectionRequestTimelineEntry[];
    createdAt: Date;
    updatedAt: Date;
}

// Admin list representation
export interface CollectionRequestListItem {
    id: string;
    requestNumber: string;
    customer: {
        id: string;
        name: string;
        email: string;
        phoneNumber: string;
    };
    serviceArea: {
        name: string;
        city: string;
    };
    preferredPickupDate: string;
    preferredPickupTime: string;
    status: CollectionRequestStatus;
    paymentStatus: PaymentStatus;
    estimatedFee: number;
    finalFee: number | null;
    itemsCount: number;
    totalEstimatedWeight: number;
    assignedOperator: {
        name: string;
    } | null;
    createdAt: string;
}

export interface CollectionRequestItemDetails {
    categoryId: string;
    name: string;
    image: string;
    pricePerKg: number;
    acceptedWaste: string[];
    estimatedWeight: number;
    actualWeight: number | null;
    estimatedLineTotal: number;
    actualLineTotal: number | null;
    description: string | null;
    wasteImage: string | null;
}

export interface CollectionRequestTimelineDetails {
    status: CollectionRequestStatus;
    message: string;
    actorRole: TimelineActorRole;
    createdAt: string;
}

export interface CollectionRequestAssignmentDetails {
    operatorId: string;
    name: string;
    email: string;
    phoneNumber: string;
    assignedAt: string | null;
    assignedBy: string | null;
}

export interface CollectionRequestAssignmentHistoryDetails {
    operatorId: string;
    operatorName: string;
    operatorEmail: string;
    action: AssignmentAction;
    assignedAt: string;
    assignedBy: string;
    previousOperatorId: string | null;
    previousOperatorName: string | null;
    note: string | null;
}

export interface CollectionRequestRejectionDetails {
    reason: string;
    rejectedBy: string;
    rejectedAt: string;
}

export interface CollectionRequestRejectionHistoryDetails
    extends CollectionRequestRejectionDetails {
    previousStatus: CollectionRequestStatus;
}

// Admin details representation
export interface CollectionRequestDetails {
    // Safe completed-recycling summary. Populated only by the Customer and
    // Admin details endpoints; every other workflow response leaves it null.
    recycling: RecyclingVisibilityDetails | null;
    id: string;
    requestNumber: string;
    customer: {
        id: string;
        name: string;
        email: string;
        phoneNumber: string;
    };
    pickupAddress: string;
    serviceArea: {
        areaId: string;
        name: string;
        city: string;
    };
    preferredPickupDate: string;
    preferredPickupTime: string;
    scheduledPickupDate: string | null;
    scheduledPickupTime: string | null;
    scheduledAt: string | null;
    collectionProofUrl: string | null;
    collectionNotes: string | null;
    collectedAt: string | null;
    description: string | null;
    wasteImages: string[];
    pickupInstructions: string | null;
    items: CollectionRequestItemDetails[];
    estimatedFee: number;
    finalFee: number | null;
    status: CollectionRequestStatus;
    paymentStatus: PaymentStatus;
    assignedOperator: {
        id: string;
        name: string;
        email: string;
        phoneNumber: string;
    } | null;
    approvedBy: string | null;
    approvedAt: string | null;
    currentAssignment: CollectionRequestAssignmentDetails | null;
    assignmentHistory: CollectionRequestAssignmentHistoryDetails[];
    rejection: CollectionRequestRejectionDetails | null;
    rejectionHistory: CollectionRequestRejectionHistoryDetails[];
    timeline: CollectionRequestTimelineDetails[];
    createdAt: string;
    updatedAt: string;
}

// Result returned by approval / rejection / reassignment workflows
export interface CollectionRequestWorkflowResult {
    request: CollectionRequestDetails;
    notificationsCreated: number;
}

export interface CollectionRequestDeleteResult {
    id: string;
    requestNumber: string;
}

export interface CollectionRequestStats {
    total: number;
    requested: number;
    inProgress: number;
    completed: number;
}

export interface CollectionRequestPagination {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
}

export interface CollectionRequestListResult {
    requests: CollectionRequestListItem[];
    pagination: CollectionRequestPagination;
    stats: CollectionRequestStats;
}
