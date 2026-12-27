import { randomBytes } from "node:crypto";

import mongoose, {
    Types,
    type ClientSession,
    type QueryFilter,
} from "mongoose";

import CollectionRequestModel from "../models/collection-request.model.js";
import OperatorUserModel from "../models/operator-user.model.js";
import ServiceAreaModel from "../models/service-area.model.js";
import WasteCategoryModel from "../models/waste-category.model.js";
import AppError from "../utils/AppError.js";
import { roundCurrency } from "../utils/currency.js";
import { isDuplicateKeyError } from "../utils/mongo-error.js";
import { runInTransaction, sessionOptions } from "../utils/transaction.js";
import {
    buildOperatorRequestFilter,
    type OperatorRequestScope,
} from "../utils/operator-request-scope.js";

import {
    buildNotificationDedupeKey,
    createNotifications,
    getAdminRecipients,
    type CreateNotificationInput,
} from "./notification.service.js";

import { getRecyclingVisibilityForRequest } from "./recycling.service.js";
import { consumeUploadedAsset } from "./upload.service.js";

import type {
    ApproveCollectionRequestInput,
    CollectCollectionRequestInput,
    CreateCollectionRequestInput,
    ListCollectionRequestsQuery,
    ListCustomerCollectionRequestsQuery,
    ListOperatorAssignedRequestsQuery,
    ReassignCollectionRequestInput,
    RejectCollectionRequestInput,
    ScheduleCollectionRequestInput,
} from "../validators/collection-request.validator.js";

import { startOfTodayDhaka } from "../validators/collection-request.validator.js";

import type { OperatorUserDocument } from "../types/operator.js";
import type { ServiceArea } from "../types/service-area.js";
import type { WasteCategory } from "../types/waste-category.js";

import type {
    CollectionRequest,
    CollectionRequestAssignmentDetails,
    CollectionRequestAssignmentHistoryDetails,
    CollectionRequestDeleteResult,
    CollectionRequestDetails,
    CollectionRequestItem,
    CollectionRequestItemDetails,
    CollectionRequestListItem,
    CollectionRequestListResult,
    CollectionRequestRejectionDetails,
    CollectionRequestRejectionHistoryDetails,
    CollectionRequestStats,
    CollectionRequestStatus,
    CollectionRequestWorkflowResult,
    OperatorSnapshot,
} from "../types/collection-request.js";

import type {
    CustomerCollectionRequestListItem,
    CustomerCollectionRequestListResult,
} from "../types/customer-request.js";

import type {
    OperatorAssignedRequestDetails,
    OperatorAssignedRequestListItem,
    OperatorAssignedRequestListResult,
} from "../types/operator-request.js";

// Statuses that represent work in progress after the initial review
const IN_PROGRESS_STATUSES: CollectionRequestStatus[] = [
    "APPROVED",
    "SCHEDULED",
    "COLLECTED",
    "AWAITING_PAYMENT",
    "PAID",
];

// Only a freshly requested job can be approved and assigned.
const APPROVAL_ELIGIBLE_STATUSES: CollectionRequestStatus[] = [
    "REQUESTED",
];

// Reassignment is allowed only before the collection has started.
const REASSIGNABLE_STATUSES: CollectionRequestStatus[] = [
    "APPROVED",
    "SCHEDULED",
];

// Rejection is allowed before the collection has started.
const REJECTION_ELIGIBLE_STATUSES: CollectionRequestStatus[] = [
    "REQUESTED",
    "APPROVED",
    "SCHEDULED",
];

// Customers may cancel only before collection starts.
const CANCELLABLE_STATUSES: CollectionRequestStatus[] = [
    "REQUESTED",
    "APPROVED",
    "SCHEDULED",
];

// Once one of these statuses is reached, collection has started (or ended).
const COLLECTION_STARTED_STATUSES: CollectionRequestStatus[] = [
    "COLLECTED",
    "AWAITING_PAYMENT",
    "PAID",
    "COMPLETED",
];

const OPERATOR_ROLE = "operator";

const escapeRegExp = (value: string): string =>
    value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const toListItem = (
    request: CollectionRequest
): CollectionRequestListItem => ({
    id: request._id.toString(),
    requestNumber: request.requestNumber,
    customer: {
        id: request.customerId.toString(),
        name: request.customerSnapshot.name,
        email: request.customerSnapshot.email,
        phoneNumber: request.customerSnapshot.phoneNumber,
    },
    serviceArea: {
        name: request.serviceAreaSnapshot.name,
        city: request.serviceAreaSnapshot.city,
    },
    preferredPickupDate: new Date(
        request.preferredPickupDate
    ).toISOString(),
    preferredPickupTime: request.preferredPickupTime,
    status: request.status,
    paymentStatus: request.paymentStatus,
    estimatedFee: request.estimatedFee,
    finalFee: request.finalFee ?? null,
    itemsCount: request.items.length,
    totalEstimatedWeight: roundCurrency(
        request.items.reduce(
            (total, item) => total + item.estimatedWeight,
            0
        )
    ),
    assignedOperator: request.operatorSnapshot
        ? { name: request.operatorSnapshot.name }
        : null,
    createdAt: new Date(request.createdAt).toISOString(),
});

const toItemDetails = (
    item: CollectionRequestItem
): CollectionRequestItemDetails => ({
    categoryId: item.categoryId.toString(),
    name: item.name,
    image: item.image,
    pricePerKg: item.pricePerKg,
    acceptedWaste: item.acceptedWaste ?? [],
    estimatedWeight: item.estimatedWeight,
    actualWeight: item.actualWeight ?? null,
    estimatedLineTotal:
        typeof item.estimatedFee === "number"
            ? roundCurrency(item.estimatedFee)
            : roundCurrency(
                  item.estimatedWeight * item.pricePerKg
              ),
    actualLineTotal:
        item.actualWeight === null || item.actualWeight === undefined
            ? null
            : roundCurrency(item.actualWeight * item.pricePerKg),
    description: item.description ?? null,
    wasteImage: item.wasteImage ?? null,
});

const toAssignmentHistoryDetails = (
    request: CollectionRequest
): CollectionRequestAssignmentHistoryDetails[] =>
    [...(request.assignmentHistory ?? [])]
        .sort(
            (first, second) =>
                new Date(second.assignedAt).getTime() -
                new Date(first.assignedAt).getTime()
        )
        .map((entry) => ({
            operatorId: entry.operatorId.toString(),
            operatorName: entry.operatorSnapshot.name,
            operatorEmail: entry.operatorSnapshot.email,
            action: entry.action,
            assignedAt: new Date(entry.assignedAt).toISOString(),
            assignedBy: entry.assignedBy.toString(),
            previousOperatorId:
                entry.previousOperatorId?.toString() ?? null,
            previousOperatorName:
                entry.previousOperatorSnapshot?.name ?? null,
            note: entry.note ?? null,
        }));

const toRejectionHistoryDetails = (
    request: CollectionRequest
): CollectionRequestRejectionHistoryDetails[] =>
    [...(request.rejectionHistory ?? [])]
        .sort(
            (first, second) =>
                new Date(second.rejectedAt).getTime() -
                new Date(first.rejectedAt).getTime()
        )
        .map((entry) => ({
            reason: entry.reason,
            rejectedBy: entry.rejectedBy.toString(),
            rejectedAt: new Date(entry.rejectedAt).toISOString(),
            previousStatus: entry.previousStatus,
        }));

const toRejectionDetails = (
    request: CollectionRequest
): CollectionRequestRejectionDetails | null => {
    if (
        !request.rejectionReason ||
        !request.rejectedBy ||
        !request.rejectedAt
    ) {
        return null;
    }

    return {
        reason: request.rejectionReason,
        rejectedBy: request.rejectedBy.toString(),
        rejectedAt: new Date(request.rejectedAt).toISOString(),
    };
};

const toCurrentAssignment = (
    request: CollectionRequest
): CollectionRequestAssignmentDetails | null => {
    if (!request.operatorId || !request.operatorSnapshot) {
        return null;
    }

    const currentOperatorId = request.operatorId.toString();

    const latestEntry = [...(request.assignmentHistory ?? [])]
        .filter(
            (entry) => entry.operatorId.toString() === currentOperatorId
        )
        .sort(
            (first, second) =>
                new Date(second.assignedAt).getTime() -
                new Date(first.assignedAt).getTime()
        )[0];

    return {
        operatorId: currentOperatorId,
        name: request.operatorSnapshot.name,
        email: request.operatorSnapshot.email,
        phoneNumber: request.operatorSnapshot.phoneNumber,
        assignedAt: latestEntry
            ? new Date(latestEntry.assignedAt).toISOString()
            : null,
        assignedBy: latestEntry
            ? latestEntry.assignedBy.toString()
            : null,
    };
};

const toDetails = (
    request: CollectionRequest
): CollectionRequestDetails => ({
    id: request._id.toString(),
    requestNumber: request.requestNumber,
    // Only the Customer and Admin details endpoints populate this.
    recycling: null,
    customer: {
        id: request.customerId.toString(),
        name: request.customerSnapshot.name,
        email: request.customerSnapshot.email,
        phoneNumber: request.customerSnapshot.phoneNumber,
    },
    pickupAddress: request.pickupAddress,
    serviceArea: {
        areaId: request.serviceAreaSnapshot.areaId.toString(),
        name: request.serviceAreaSnapshot.name,
        city: request.serviceAreaSnapshot.city,
    },
    preferredPickupDate: new Date(
        request.preferredPickupDate
    ).toISOString(),
    preferredPickupTime: request.preferredPickupTime,
    scheduledPickupDate: request.scheduledPickupDate
        ? new Date(request.scheduledPickupDate).toISOString()
        : null,
    scheduledPickupTime: request.scheduledPickupTime ?? null,
    scheduledAt: request.scheduledAt
        ? new Date(request.scheduledAt).toISOString()
        : null,
    collectionProofUrl: request.collectionProofUrl ?? null,
    collectionNotes: request.collectionNotes ?? null,
    collectedAt: request.collectedAt
        ? new Date(request.collectedAt).toISOString()
        : null,
    description: request.description ?? null,
    wasteImages: request.wasteImages ?? [],
    pickupInstructions: request.pickupInstructions ?? null,
    items: request.items.map(toItemDetails),
    estimatedFee: request.estimatedFee,
    finalFee: request.finalFee ?? null,
    status: request.status,
    paymentStatus: request.paymentStatus,
    assignedOperator:
        request.operatorId && request.operatorSnapshot
            ? {
                  id: request.operatorId.toString(),
                  name: request.operatorSnapshot.name,
                  email: request.operatorSnapshot.email,
                  phoneNumber: request.operatorSnapshot.phoneNumber,
              }
            : null,
    approvedBy: request.approvedBy
        ? request.approvedBy.toString()
        : null,
    approvedAt: request.approvedAt
        ? new Date(request.approvedAt).toISOString()
        : null,
    currentAssignment: toCurrentAssignment(request),
    assignmentHistory: toAssignmentHistoryDetails(request),
    rejection: toRejectionDetails(request),
    rejectionHistory: toRejectionHistoryDetails(request),
    timeline: [...(request.timeline ?? [])]
        .sort(
            (first, second) =>
                new Date(first.createdAt).getTime() -
                new Date(second.createdAt).getTime()
        )
        .map((entry) => ({
            status: entry.status,
            message: entry.message,
            actorRole: entry.actorRole,
            createdAt: new Date(entry.createdAt).toISOString(),
        })),
    createdAt: new Date(request.createdAt).toISOString(),
    updatedAt: new Date(request.updatedAt).toISOString(),
});

export const getCollectionRequestStats =
    async (): Promise<CollectionRequestStats> => {
        const groups = await CollectionRequestModel.aggregate<{
            _id: CollectionRequestStatus;
            count: number;
        }>([{ $group: { _id: "$status", count: { $sum: 1 } } }]);

        const counts = new Map(
            groups.map((group) => [group._id, group.count])
        );

        const countOf = (status: CollectionRequestStatus): number =>
            counts.get(status) ?? 0;

        return {
            total: groups.reduce(
                (total, group) => total + group.count,
                0
            ),
            requested: countOf("REQUESTED"),
            inProgress: IN_PROGRESS_STATUSES.reduce(
                (total, status) => total + countOf(status),
                0
            ),
            completed: countOf("COMPLETED"),
        };
    };

export const listCollectionRequests = async (
    query: ListCollectionRequestsQuery
): Promise<CollectionRequestListResult> => {
    const filter: QueryFilter<CollectionRequest> = {};

    if (query.status !== "all") {
        filter.status = query.status;
    }

    if (query.paymentStatus !== "all") {
        filter.paymentStatus = query.paymentStatus;
    }

    if (query.search) {
        const searchPattern = new RegExp(
            escapeRegExp(query.search),
            "i"
        );

        filter.$or = [
            { requestNumber: searchPattern },
            { "customerSnapshot.name": searchPattern },
        ];
    }

    const skip = (query.page - 1) * query.limit;
    const sortDirection = query.sortOrder === "asc" ? 1 : -1;

    const [requests, total, stats] = await Promise.all([
        CollectionRequestModel.find(filter)
            .sort({
                [query.sortBy]: sortDirection,
                _id: -1,
            })
            .skip(skip)
            .limit(query.limit)
            .lean<CollectionRequest[]>(),

        CollectionRequestModel.countDocuments(filter),

        getCollectionRequestStats(),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / query.limit));

    return {
        requests: requests.map(toListItem),
        pagination: {
            page: query.page,
            limit: query.limit,
            total,
            totalPages,
            hasNextPage: query.page < totalPages,
            hasPreviousPage: query.page > 1,
        },
        stats,
    };
};

export const getCollectionRequestById = async (
    id: string
): Promise<CollectionRequestDetails> => {
    if (!Types.ObjectId.isValid(id)) {
        throw new AppError("Invalid collection request ID.", 400);
    }

    const request = await CollectionRequestModel.findById(
        new Types.ObjectId(id)
    ).lean<CollectionRequest>();

    if (!request) {
        throw new AppError("Collection request not found.", 404);
    }

    return {
        ...toDetails(request),
        recycling: await getRecyclingVisibilityForRequest(request._id),
    };
};

const parseRequestId = (id: string): Types.ObjectId => {
    if (!Types.ObjectId.isValid(id)) {
        throw new AppError("Invalid collection request ID.", 400);
    }

    return new Types.ObjectId(id);
};

const parseUserId = (id: string, label: string): Types.ObjectId => {
    if (!Types.ObjectId.isValid(id)) {
        throw new AppError(`Invalid ${label} ID.`, 400);
    }

    return new Types.ObjectId(id);
};

const parseServiceAreaId = (id: string): Types.ObjectId => {
    if (!Types.ObjectId.isValid(id)) {
        throw new AppError("Invalid service area ID.", 400);
    }

    return new Types.ObjectId(id);
};

// Human-readable, collision-resistant request number (unique index).
const generateRequestNumber = (): string => {
    const now = new Date();

    const datePart = `${now.getUTCFullYear()}${String(
        now.getUTCMonth() + 1
    ).padStart(2, "0")}${String(now.getUTCDate()).padStart(2, "0")}`;

    return `ECO-${datePart}-${randomBytes(4)
        .toString("hex")
        .toUpperCase()}`;
};

const toOperatorSnapshot = (
    operator: OperatorUserDocument
): OperatorSnapshot => ({
    name: operator.name,
    email: operator.email,
    phoneNumber: operator.phoneNumber ?? "",
});

const loadActiveOperator = async (
    operatorId: Types.ObjectId,
    session: ClientSession | null
): Promise<OperatorUserDocument> => {
    const operator = await OperatorUserModel.findOne(
        {
            _id: operatorId,
            role: OPERATOR_ROLE,
            isActive: { $ne: false },
        },
        null,
        sessionOptions(session)
    ).lean<OperatorUserDocument>();

    if (operator) {
        return operator;
    }

    const existingOperator = await OperatorUserModel.findOne(
        { _id: operatorId, role: OPERATOR_ROLE },
        null,
        sessionOptions(session)
    ).lean<OperatorUserDocument>();

    if (!existingOperator) {
        throw new AppError("Operator not found.", 404);
    }

    throw new AppError(
        "Only active operators can be assigned to collection requests.",
        409
    );
};

const buildAssignmentNotifications = (options: {
    request: CollectionRequest;
    type: CreateNotificationInput["type"];
    title: string;
    message: string;
    recipientUserId: Types.ObjectId;
    recipientRole: CreateNotificationInput["recipientRole"];
    eventTimestamp: Date;
}): CreateNotificationInput => ({
    userId: options.recipientUserId,
    recipientRole: options.recipientRole,
    type: options.type,
    title: options.title,
    message: options.message,
    requestId: options.request._id,
    requestNumber: options.request.requestNumber,
    dedupeKey: buildNotificationDedupeKey(
        options.request._id,
        options.type,
        options.recipientUserId,
        options.eventTimestamp
    ),
});

/**
 * Admin approval: assigns an active operator and moves REQUESTED -> APPROVED.
 *
 * Every rule is enforced here (not only in the UI):
 * - request must exist and be REQUESTED,
 * - it must not already be approved or assigned,
 * - the operator must exist, have the operator role and be active,
 * - the status change is a single conditional update, so two concurrent
 *   approvals can never both succeed,
 * - assignment history, timeline, approving Admin and timestamp are stored,
 * - customer and operator notifications join the same transaction.
 */
export const approveCollectionRequest = async (
    requestId: string,
    adminId: string,
    input: ApproveCollectionRequestInput
): Promise<CollectionRequestWorkflowResult> => {
    const requestObjectId = parseRequestId(requestId);
    const adminObjectId = parseUserId(adminId, "admin");
    const operatorObjectId = parseUserId(input.operatorId, "operator");

    return runInTransaction(async (session) => {
        const request = await CollectionRequestModel.findById(
            requestObjectId,
            null,
            sessionOptions(session)
        ).lean<CollectionRequest>();

        if (!request) {
            throw new AppError("Collection request not found.", 404);
        }

        if (request.status === "APPROVED" || request.operatorId) {
            throw new AppError(
                "This request has already been approved or assigned to an operator.",
                409
            );
        }

        if (!APPROVAL_ELIGIBLE_STATUSES.includes(request.status)) {
            throw new AppError(
                `Only REQUESTED collection requests can be approved. Current status is ${request.status}.`,
                409
            );
        }

        const operator = await loadActiveOperator(
            operatorObjectId,
            session
        );
        const operatorSnapshot = toOperatorSnapshot(operator);
        const approvedAt = new Date();

        const updatedRequest = await CollectionRequestModel.findOneAndUpdate(
            {
                _id: requestObjectId,
                status: "REQUESTED",
                operatorId: null,
            },
            {
                $set: {
                    status: "APPROVED",
                    operatorId: operatorObjectId,
                    operatorSnapshot,
                    approvedBy: adminObjectId,
                    approvedAt,
                },
                $push: {
                    assignmentHistory: {
                        operatorId: operatorObjectId,
                        operatorSnapshot,
                        assignedBy: adminObjectId,
                        assignedAt: approvedAt,
                        action: "ASSIGNED",
                        previousOperatorId: null,
                        previousOperatorSnapshot: null,
                        note: input.note ?? null,
                    },
                    timeline: {
                        status: "APPROVED",
                        message: `Request approved and assigned to ${operator.name}.`,
                        actorRole: "admin",
                        actorId: adminObjectId.toString(),
                        createdAt: approvedAt,
                    },
                },
            },
            { new: true, ...sessionOptions(session) }
        ).lean<CollectionRequest>();

        if (!updatedRequest) {
            throw new AppError(
                "The request changed while it was being approved. Please reload and try again.",
                409
            );
        }

        const adminRecipients = await getAdminRecipients(
            adminObjectId,
            session
        );

        const notifications: CreateNotificationInput[] = [
            buildAssignmentNotifications({
                request,
                type: "REQUEST_APPROVED",
                title: "Collection request approved",
                message: `Your collection request ${request.requestNumber} has been approved and assigned to ${operator.name}.`,
                recipientUserId: request.customerId,
                recipientRole: "customer",
                eventTimestamp: approvedAt,
            }),
            buildAssignmentNotifications({
                request,
                type: "REQUEST_ASSIGNED",
                title: "New collection request assigned",
                message: `Collection request ${request.requestNumber} for ${request.serviceAreaSnapshot.name}, ${request.serviceAreaSnapshot.city} has been assigned to you.`,
                recipientUserId: operatorObjectId,
                recipientRole: "operator",
                eventTimestamp: approvedAt,
            }),
            ...adminRecipients.map((adminUserId) =>
                buildAssignmentNotifications({
                    request,
                    type: "REQUEST_ASSIGNED",
                    title: "Collection request approved",
                    message: `Collection request ${request.requestNumber} was approved and assigned to ${operator.name}.`,
                    recipientUserId: adminUserId,
                    recipientRole: "admin",
                    eventTimestamp: approvedAt,
                })
            ),
        ];

        const notificationsCreated = await createNotifications(
            notifications,
            session
        );

        return {
            request: toDetails(updatedRequest),
            notificationsCreated,
        };
    });
};

/**
 * Admin reassignment: swaps the current operator for another active one
 * before collection starts. The previous assignment is preserved in history
 * and all affected users are notified.
 */
export const reassignCollectionRequest = async (
    requestId: string,
    adminId: string,
    input: ReassignCollectionRequestInput
): Promise<CollectionRequestWorkflowResult> => {
    const requestObjectId = parseRequestId(requestId);
    const adminObjectId = parseUserId(adminId, "admin");
    const newOperatorObjectId = parseUserId(input.operatorId, "operator");

    return runInTransaction(async (session) => {
        const request = await CollectionRequestModel.findById(
            requestObjectId,
            null,
            sessionOptions(session)
        ).lean<CollectionRequest>();

        if (!request) {
            throw new AppError("Collection request not found.", 404);
        }

        if (COLLECTION_STARTED_STATUSES.includes(request.status)) {
            throw new AppError(
                "The operator cannot be reassigned after collection has started.",
                409
            );
        }

        if (request.status === "REQUESTED") {
            throw new AppError(
                "Approve and assign this request before reassigning an operator.",
                409
            );
        }

        if (!REASSIGNABLE_STATUSES.includes(request.status)) {
            throw new AppError(
                `Operator reassignment is not allowed while the request is ${request.status}.`,
                409
            );
        }

        if (!request.operatorId || !request.operatorSnapshot) {
            throw new AppError(
                "This request has no assigned operator to reassign.",
                409
            );
        }

        if (request.operatorId.equals(newOperatorObjectId)) {
            throw new AppError(
                "The selected operator is already assigned to this request.",
                409
            );
        }

        const newOperator = await loadActiveOperator(
            newOperatorObjectId,
            session
        );
        const newOperatorSnapshot = toOperatorSnapshot(newOperator);

        const previousOperatorId = request.operatorId;
        const previousOperatorSnapshot = request.operatorSnapshot;
        const assignedAt = new Date();

        const reason = input.reason?.trim();
        const reasonSuffix = reason
            ? ` Reason: ${reason.slice(0, 150)}`
            : "";

        const updatedRequest = await CollectionRequestModel.findOneAndUpdate(
            {
                _id: requestObjectId,
                status: { $in: REASSIGNABLE_STATUSES },
                operatorId: previousOperatorId,
            },
            {
                $set: {
                    operatorId: newOperatorObjectId,
                    operatorSnapshot: newOperatorSnapshot,
                },
                $push: {
                    assignmentHistory: {
                        operatorId: newOperatorObjectId,
                        operatorSnapshot: newOperatorSnapshot,
                        assignedBy: adminObjectId,
                        assignedAt,
                        action: "REASSIGNED",
                        previousOperatorId,
                        previousOperatorSnapshot,
                        note: reason ?? null,
                    },
                    timeline: {
                        status: request.status,
                        message: `Operator reassigned from ${previousOperatorSnapshot.name} to ${newOperator.name}.${reasonSuffix}`,
                        actorRole: "admin",
                        actorId: adminObjectId.toString(),
                        createdAt: assignedAt,
                    },
                },
            },
            { new: true, ...sessionOptions(session) }
        ).lean<CollectionRequest>();

        if (!updatedRequest) {
            throw new AppError(
                "The request changed while it was being reassigned. Please reload and try again.",
                409
            );
        }

        const adminRecipients = await getAdminRecipients(
            adminObjectId,
            session
        );

        const notifications: CreateNotificationInput[] = [
            buildAssignmentNotifications({
                request,
                type: "REQUEST_REASSIGNED",
                title: "Collection operator updated",
                message: `The operator for collection request ${request.requestNumber} has been changed to ${newOperator.name}.`,
                recipientUserId: request.customerId,
                recipientRole: "customer",
                eventTimestamp: assignedAt,
            }),
            buildAssignmentNotifications({
                request,
                type: "REQUEST_ASSIGNED",
                title: "Collection request assigned",
                message: `Collection request ${request.requestNumber} has been reassigned to you from ${previousOperatorSnapshot.name}.`,
                recipientUserId: newOperatorObjectId,
                recipientRole: "operator",
                eventTimestamp: assignedAt,
            }),
            buildAssignmentNotifications({
                request,
                type: "REQUEST_UNASSIGNED",
                title: "Collection request removed from your queue",
                message: `Collection request ${request.requestNumber} has been reassigned from you to ${newOperator.name}.`,
                recipientUserId: previousOperatorId,
                recipientRole: "operator",
                eventTimestamp: assignedAt,
            }),
            ...adminRecipients.map((adminUserId) =>
                buildAssignmentNotifications({
                    request,
                    type: "REQUEST_REASSIGNED",
                    title: "Collection operator reassigned",
                    message: `Collection request ${request.requestNumber} was reassigned from ${previousOperatorSnapshot.name} to ${newOperator.name}.`,
                    recipientUserId: adminUserId,
                    recipientRole: "admin",
                    eventTimestamp: assignedAt,
                })
            ),
        ];

        const notificationsCreated = await createNotifications(
            notifications,
            session
        );

        return {
            request: toDetails(updatedRequest),
            notificationsCreated,
        };
    });
};

/**
 * Admin rejection: allowed only before collection starts.
 *
 * A rejection always stores the reason, the rejecting Admin and the
 * timestamp, keeps an immutable history entry, appends a timeline entry and
 * notifies the customer. The conditional update makes duplicate or
 * conflicting transitions impossible.
 */
export const rejectCollectionRequest = async (
    requestId: string,
    adminId: string,
    input: RejectCollectionRequestInput
): Promise<CollectionRequestWorkflowResult> => {
    const requestObjectId = parseRequestId(requestId);
    const adminObjectId = parseUserId(adminId, "admin");
    const reason = input.reason.trim();

    return runInTransaction(async (session) => {
        const request = await CollectionRequestModel.findById(
            requestObjectId,
            null,
            sessionOptions(session)
        ).lean<CollectionRequest>();

        if (!request) {
            throw new AppError("Collection request not found.", 404);
        }

        if (request.status === "REJECTED") {
            throw new AppError(
                "This collection request has already been rejected.",
                409
            );
        }

        if (COLLECTION_STARTED_STATUSES.includes(request.status)) {
            throw new AppError(
                "A collection request cannot be rejected after collection has started.",
                409
            );
        }

        if (!REJECTION_ELIGIBLE_STATUSES.includes(request.status)) {
            throw new AppError(
                `A collection request cannot be rejected while its status is ${request.status}.`,
                409
            );
        }

        const rejectedAt = new Date();
        const timelineReason =
            reason.length > 180 ? `${reason.slice(0, 177)}...` : reason;

        const updatedRequest = await CollectionRequestModel.findOneAndUpdate(
            {
                _id: requestObjectId,
                status: { $in: REJECTION_ELIGIBLE_STATUSES },
            },
            {
                $set: {
                    status: "REJECTED",
                    rejectionReason: reason,
                    rejectedBy: adminObjectId,
                    rejectedAt,
                },
                $push: {
                    rejectionHistory: {
                        reason,
                        rejectedBy: adminObjectId,
                        rejectedAt,
                        previousStatus: request.status,
                    },
                    timeline: {
                        status: "REJECTED",
                        message: `Request rejected. Reason: ${timelineReason}`,
                        actorRole: "admin",
                        actorId: adminObjectId.toString(),
                        createdAt: rejectedAt,
                    },
                },
            },
            { new: true, ...sessionOptions(session) }
        ).lean<CollectionRequest>();

        if (!updatedRequest) {
            throw new AppError(
                "The request changed while it was being rejected. Please reload and try again.",
                409
            );
        }

        const adminRecipients = await getAdminRecipients(
            adminObjectId,
            session
        );

        const notifications: CreateNotificationInput[] = [
            buildAssignmentNotifications({
                request,
                type: "REQUEST_REJECTED",
                title: "Collection request rejected",
                message: `Your collection request ${request.requestNumber} was rejected. Reason: ${reason.slice(0, 300)}`,
                recipientUserId: request.customerId,
                recipientRole: "customer",
                eventTimestamp: rejectedAt,
            }),
            ...(request.operatorId
                ? [
                      buildAssignmentNotifications({
                          request,
                          type: "REQUEST_REJECTED",
                          title: "Assigned request rejected",
                          message: `Collection request ${request.requestNumber} assigned to you was rejected. Reason: ${reason.slice(0, 300)}`,
                          recipientUserId: request.operatorId,
                          recipientRole: "operator",
                          eventTimestamp: rejectedAt,
                      }),
                  ]
                : []),
            ...adminRecipients.map((adminUserId) =>
                buildAssignmentNotifications({
                    request,
                    type: "REQUEST_REJECTED",
                    title: "Collection request rejected",
                    message: `Collection request ${request.requestNumber} was rejected. Reason: ${reason.slice(0, 300)}`,
                    recipientUserId: adminUserId,
                    recipientRole: "admin",
                    eventTimestamp: rejectedAt,
                })
            ),
        ];

        const notificationsCreated = await createNotifications(
            notifications,
            session
        );

        return {
            request: toDetails(updatedRequest),
            notificationsCreated,
        };
    });
};

// Collections that may hold payment, transaction or recycling records for
// a request. They are checked defensively so a future module cannot make
// request deletion cascade silently.
const RELATED_RECORD_COLLECTIONS = [
    "payments",
    "payment_transactions",
    "paymenttransactions",
    "transactions",
    "collectionrecords",
    "collection_records",
    "recyclingrecords",
    "recycling_records",
] as const;

const RELATED_REQUEST_REFERENCE_FIELDS = [
    "requestId",
    "collectionRequestId",
    "collectionId",
] as const;

const findRelatedRecordCollections = async (
    requestId: Types.ObjectId,
    session: ClientSession | null
): Promise<string[]> => {
    const database = mongoose.connection.db;

    if (!database) {
        return [];
    }

    // References may be stored as ObjectId or as a string transaction key.
    const referenceValues: Array<Types.ObjectId | string> = [
        requestId,
        requestId.toString(),
    ];

    const referenceFilter = {
        $or: RELATED_REQUEST_REFERENCE_FIELDS.flatMap((field) =>
            referenceValues.map((value) => ({ [field]: value }))
        ),
    };

    const foundCollections: string[] = [];

    for (const collectionName of RELATED_RECORD_COLLECTIONS) {
        // A collection that does not exist yet simply returns zero. This is
        // safe to run inside a transaction, unlike admin commands.
        const relatedCount = await database
            .collection(collectionName)
            .countDocuments(referenceFilter, sessionOptions(session));

        if (relatedCount > 0) {
            foundCollections.push(collectionName);
        }
    }

    return foundCollections;
};

/**
 * Deletes a collection request only when no collection, payment,
 * transaction or workflow-audit records exist.
 *
 * Protected requests are never cascaded: the related records are left
 * untouched and the Admin is told to cancel or archive instead.
 */
export const deleteCollectionRequest = async (
    requestId: string,
    adminId: string
): Promise<CollectionRequestDeleteResult> => {
    const requestObjectId = parseRequestId(requestId);

    // The Admin identity is validated even though a safe, audit-free delete
    // leaves nothing to attribute.
    parseUserId(adminId, "admin");

    return runInTransaction(async (session) => {
        const request = await CollectionRequestModel.findById(
            requestObjectId,
            null,
            sessionOptions(session)
        ).lean<CollectionRequest>();

        if (!request) {
            throw new AppError("Collection request not found.", 404);
        }

        const hasCollectionRecords =
            COLLECTION_STARTED_STATUSES.includes(request.status) ||
            request.finalFee !== null ||
            request.items.some(
                (item) =>
                    item.actualWeight !== null &&
                    item.actualWeight !== undefined
            );

        const hasPaymentRecords =
            request.paymentStatus !== "UNPAID" ||
            request.status === "AWAITING_PAYMENT" ||
            request.status === "PAID" ||
            request.status === "COMPLETED";

        const hasWorkflowAudit =
            (request.assignmentHistory?.length ?? 0) > 0 ||
            (request.rejectionHistory?.length ?? 0) > 0;

        const relatedCollections = await findRelatedRecordCollections(
            requestObjectId,
            session
        );

        const blockingReasons: string[] = [];

        if (hasCollectionRecords) {
            blockingReasons.push("collection records");
        }

        if (hasPaymentRecords) {
            blockingReasons.push("payment records");
        }

        if (relatedCollections.length > 0) {
            blockingReasons.push(
                `related ${relatedCollections.join(", ")} records`
            );
        }

        if (hasWorkflowAudit) {
            blockingReasons.push("workflow audit history");
        }

        if (blockingReasons.length > 0) {
            throw new AppError(
                `This collection request cannot be deleted because it has ${blockingReasons.join(
                    ", "
                )}. Cancel or archive it instead to preserve the history.`,
                409
            );
        }

        const deleteFilter: QueryFilter<CollectionRequest> = {
            _id: requestObjectId,
            status: { $nin: COLLECTION_STARTED_STATUSES },
            paymentStatus: "UNPAID",
            finalFee: null,
        };

        const deletedRequest = await CollectionRequestModel.findOneAndDelete(
            deleteFilter,
            sessionOptions(session)
        ).lean<CollectionRequest>();

        if (!deletedRequest) {
            throw new AppError(
                "The request changed while it was being deleted. Please reload and try again.",
                409
            );
        }

        return {
            id: deletedRequest._id.toString(),
            requestNumber: deletedRequest.requestNumber,
        };
    });
};

/**
 * Customer request creation.
 *
 * Identity comes from the verified JWT (the controller passes `req.user.id`),
 * prices and snapshots come from MongoDB, and the fee is calculated here.
 * The request and its notifications are committed in one transaction.
 */
export const createCollectionRequest = async (
    customerId: string,
    input: CreateCollectionRequestInput
): Promise<CollectionRequestWorkflowResult> => {
    const customerObjectId = parseUserId(customerId, "customer");
    const serviceAreaObjectId = parseServiceAreaId(input.serviceAreaId);
    const requestedAt = new Date();
    const requestNumber = generateRequestNumber();

    try {
        return await runInTransaction(async (session) => {
            // Idempotent retry: the same submission key returns the existing
            // request instead of creating a duplicate.
            if (input.submissionKey) {
                const existingRequest =
                    await CollectionRequestModel.findOne(
                        {
                            customerId: customerObjectId,
                            submissionKey: input.submissionKey,
                        },
                        null,
                        sessionOptions(session)
                    ).lean<CollectionRequest>();

                if (existingRequest) {
                    return {
                        request: toDetails(existingRequest),
                        notificationsCreated: 0,
                    };
                }
            }

            const customer = await OperatorUserModel.findOne(
                {
                    _id: customerObjectId,
                    role: "customer",
                },
                null,
                sessionOptions(session)
            ).lean<OperatorUserDocument>();

            if (!customer) {
                throw new AppError("Customer account not found.", 404);
            }

            if (customer.isActive === false) {
                throw new AppError(
                    "Your account is deactivated. Please contact an administrator.",
                    403
                );
            }

            const customerPhoneNumber = customer.phoneNumber?.trim();

            if (!customerPhoneNumber) {
                throw new AppError(
                    "Your account has no phone number. Please contact support.",
                    400
                );
            }

            const categoryObjectIds = input.items.map(
                (item) => new Types.ObjectId(item.categoryId)
            );

            // One query for every selected category, then validate each one.
            const categories = await WasteCategoryModel.find(
                { _id: { $in: categoryObjectIds } },
                null,
                sessionOptions(session)
            ).lean<WasteCategory[]>();

            const categoryById = new Map(
                categories.map((category) => [
                    category._id.toString(),
                    category,
                ])
            );

            const requestItems = input.items.map((item) => {
                const category = categoryById.get(item.categoryId);

                if (!category) {
                    throw new AppError(
                        "One or more selected waste categories no longer exist.",
                        400
                    );
                }

                if (!category.isActive) {
                    throw new AppError(
                        `"${category.name}" is no longer active and cannot be requested.`,
                        409
                    );
                }

                return {
                    categoryId: category._id,
                    name: category.name,
                    image: category.image,
                    // Current Admin-defined price, never the client value
                    pricePerKg: category.pricePerKg,
                    acceptedWaste: category.acceptedWaste ?? [],
                    estimatedWeight: item.estimatedWeight,
                    estimatedFee: roundCurrency(
                        item.estimatedWeight * category.pricePerKg
                    ),
                    actualWeight: null,
                    description: item.description?.trim() || null,
                    wasteImage: item.wasteImage?.trim() || null,
                };
            });

            const serviceArea = await ServiceAreaModel.findById(
                serviceAreaObjectId,
                null,
                sessionOptions(session)
            ).lean<ServiceArea>();

            if (!serviceArea) {
                throw new AppError(
                    "The selected service area does not exist.",
                    400
                );
            }

            if (!serviceArea.isActive) {
                throw new AppError(
                    "The selected service area is not active.",
                    409
                );
            }

            // Estimated Fee = Σ (Estimated Weight × Saved Unit Price).
            // Sum the saved category-level fees so the total always equals
            // the line items shown to the customer and Admin.
            const estimatedFee = roundCurrency(
                requestItems.reduce(
                    (total, item) => total + item.estimatedFee,
                    0
                )
            );

            const requestDocument = new CollectionRequestModel({
                requestNumber,
                customerId: customerObjectId,
                customerSnapshot: {
                    name: customer.name,
                    email: customer.email,
                    phoneNumber: customerPhoneNumber,
                },
                items: requestItems,
                pickupAddress: input.pickupAddress,
                serviceAreaSnapshot: {
                    areaId: serviceArea._id,
                    name: serviceArea.name,
                    city: serviceArea.city,
                },
                preferredPickupDate: input.preferredPickupDate,
                preferredPickupTime: input.preferredPickupTime,
                description: null,
                wasteImages: requestItems.flatMap((item) =>
                    item.wasteImage ? [item.wasteImage] : []
                ),
                pickupInstructions: input.pickupInstructions ?? null,
                status: "REQUESTED",
                paymentStatus: "UNPAID",
                estimatedFee,
                finalFee: null,
                operatorId: null,
                operatorSnapshot: null,
                approvedBy: null,
                approvedAt: null,
                assignmentHistory: [],
                rejectionReason: null,
                rejectedBy: null,
                rejectedAt: null,
                rejectionHistory: [],
                submissionKey: input.submissionKey,
                timeline: [
                    {
                        status: "REQUESTED",
                        message:
                            "Collection request submitted by the customer.",
                        actorRole: "customer",
                        actorId: customerObjectId.toString(),
                        createdAt: requestedAt,
                    },
                ],
            });

            await requestDocument.save(
                session ? { session } : {}
            );

            const request =
                requestDocument.toObject() as CollectionRequest;

            // Every submitted image must be an EcoCycle upload owned by this
            // customer, and it can only be attached to one request.
            const wasteImageUrls = [
                ...new Set(
                    requestItems.flatMap((item) =>
                        item.wasteImage ? [item.wasteImage] : []
                    )
                ),
            ];

            for (const wasteImageUrl of wasteImageUrls) {
                await consumeUploadedAsset({
                    url: wasteImageUrl,
                    ownerId: customerObjectId,
                    purpose: "WASTE",
                    consumedBy: `request:${request._id.toString()}`,
                    session,
                });
            }

            const adminRecipients = await getAdminRecipients(
                null,
                session
            );

            const notifications: CreateNotificationInput[] = [
                ...adminRecipients.map((adminUserId) =>
                    buildAssignmentNotifications({
                        request,
                        type: "REQUEST_SUBMITTED",
                        title: "New collection request",
                        message: `${request.requestNumber} was submitted by ${customer.name} for ${serviceArea.name}, ${serviceArea.city}.`,
                        recipientUserId: adminUserId,
                        recipientRole: "admin",
                        eventTimestamp: requestedAt,
                    })
                ),
                buildAssignmentNotifications({
                    request,
                    type: "REQUEST_SUBMITTED",
                    title: "Pickup request submitted",
                    message: `Your collection request ${request.requestNumber} was submitted successfully and is awaiting Admin review.`,
                    recipientUserId: customerObjectId,
                    recipientRole: "customer",
                    eventTimestamp: requestedAt,
                }),
            ];

            const notificationsCreated = await createNotifications(
                notifications,
                session
            );

            return {
                request: toDetails(request),
                notificationsCreated,
            };
        });
    } catch (error) {
        // A concurrent duplicate submission may lose the unique-index race.
        if (input.submissionKey && isDuplicateKeyError(error)) {
            const existingRequest = await CollectionRequestModel.findOne({
                customerId: customerObjectId,
                submissionKey: input.submissionKey,
            }).lean<CollectionRequest>();

            if (existingRequest) {
                return {
                    request: toDetails(existingRequest),
                    notificationsCreated: 0,
                };
            }
        }

        throw error;
    }
};

const toCustomerListItem = (
    request: CollectionRequest
): CustomerCollectionRequestListItem => {
    const estimatedWeight = roundCurrency(
        request.items.reduce(
            (total, item) => total + item.estimatedWeight,
            0
        )
    );

    const actualWeights = request.items
        .map((item) => item.actualWeight)
        .filter(
            (weight): weight is number => typeof weight === "number"
        );

    return {
        id: request._id.toString(),
        requestNumber: request.requestNumber,
        createdAt: new Date(request.createdAt).toISOString(),
        status: request.status,
        paymentStatus: request.paymentStatus,
        categories: request.items.map((item) => item.name),
        estimatedWeight,
        actualWeight:
            actualWeights.length > 0
                ? roundCurrency(
                      actualWeights.reduce(
                          (total, weight) => total + weight,
                          0
                      )
                  )
                : null,
        estimatedFee: request.estimatedFee,
        finalFee: request.finalFee ?? null,
        preferredPickupDate: new Date(
            request.preferredPickupDate
        ).toISOString(),
        preferredPickupTime: request.preferredPickupTime,
    };
};

export const listCustomerCollectionRequests = async (
    customerId: string,
    query: ListCustomerCollectionRequestsQuery
): Promise<CustomerCollectionRequestListResult> => {
    const customerObjectId = parseUserId(customerId, "customer");

    const filter: QueryFilter<CollectionRequest> = {
        customerId: customerObjectId,
    };

    if (query.status !== "all") {
        filter.status = query.status;
    }

    if (query.search) {
        filter.requestNumber = new RegExp(
            escapeRegExp(query.search),
            "i"
        );
    }

    const skip = (query.page - 1) * query.limit;
    const sortDirection = query.sortOrder === "asc" ? 1 : -1;

    const [requests, total] = await Promise.all([
        CollectionRequestModel.find(filter)
            .sort({ createdAt: sortDirection, _id: -1 })
            .skip(skip)
            .limit(query.limit)
            .lean<CollectionRequest[]>(),

        CollectionRequestModel.countDocuments(filter),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / query.limit));

    return {
        requests: requests.map(toCustomerListItem),
        pagination: {
            page: query.page,
            limit: query.limit,
            total,
            totalPages,
            hasNextPage: query.page < totalPages,
            hasPreviousPage: query.page > 1,
        },
    };
};

export const getCustomerCollectionRequestById = async (
    customerId: string,
    requestId: string
): Promise<CollectionRequestDetails> => {
    const customerObjectId = parseUserId(customerId, "customer");
    const requestObjectId = parseRequestId(requestId);

    const request = await CollectionRequestModel.findOne({
        _id: requestObjectId,
        customerId: customerObjectId,
    }).lean<CollectionRequest>();

    if (!request) {
        // Same response whether the request is missing or owned by someone
        // else, so ownership is never leaked.
        throw new AppError("Collection request not found.", 404);
    }

    return {
        ...toDetails(request),
        recycling: await getRecyclingVisibilityForRequest(request._id),
    };
};

export const cancelCustomerCollectionRequest = async (
    customerId: string,
    requestId: string
): Promise<CollectionRequestWorkflowResult> => {
    const customerObjectId = parseUserId(customerId, "customer");
    const requestObjectId = parseRequestId(requestId);

    return runInTransaction(async (session) => {
        const request = await CollectionRequestModel.findOne(
            {
                _id: requestObjectId,
                customerId: customerObjectId,
            },
            null,
            sessionOptions(session)
        ).lean<CollectionRequest>();

        if (!request) {
            throw new AppError("Collection request not found.", 404);
        }

        if (request.status === "CANCELLED") {
            throw new AppError(
                "This collection request has already been cancelled.",
                409
            );
        }

        if (COLLECTION_STARTED_STATUSES.includes(request.status)) {
            throw new AppError(
                "A collection request cannot be cancelled after collection has started.",
                409
            );
        }

        if (!CANCELLABLE_STATUSES.includes(request.status)) {
            throw new AppError(
                `A collection request cannot be cancelled while its status is ${request.status}.`,
                409
            );
        }

        const cancelledAt = new Date();

        const updatedRequest = await CollectionRequestModel.findOneAndUpdate(
            {
                _id: requestObjectId,
                customerId: customerObjectId,
                status: { $in: CANCELLABLE_STATUSES },
            },
            {
                $set: {
                    status: "CANCELLED",
                },
                $push: {
                    timeline: {
                        status: "CANCELLED",
                        message: "Request cancelled by the customer.",
                        actorRole: "customer",
                        actorId: customerObjectId.toString(),
                        createdAt: cancelledAt,
                    },
                },
            },
            { new: true, ...sessionOptions(session) }
        ).lean<CollectionRequest>();

        if (!updatedRequest) {
            // Another action changed the status between the read and write.
            throw new AppError(
                "The request changed while it was being cancelled. Please reload and try again.",
                409
            );
        }

        const adminRecipients = await getAdminRecipients(null, session);

        const notifications: CreateNotificationInput[] = [
            buildAssignmentNotifications({
                request,
                type: "REQUEST_CANCELLED",
                title: "Pickup request cancelled",
                message: `Your collection request ${request.requestNumber} has been cancelled.`,
                recipientUserId: request.customerId,
                recipientRole: "customer",
                eventTimestamp: cancelledAt,
            }),
            ...adminRecipients.map((adminUserId) =>
                buildAssignmentNotifications({
                    request,
                    type: "REQUEST_CANCELLED",
                    title: "Collection request cancelled",
                    message: `${request.requestNumber} was cancelled by the customer.`,
                    recipientUserId: adminUserId,
                    recipientRole: "admin",
                    eventTimestamp: cancelledAt,
                })
            ),
            ...(request.operatorId
                ? [
                      buildAssignmentNotifications({
                          request,
                          type: "REQUEST_CANCELLED",
                          title: "Assigned request cancelled",
                          message: `Collection request ${request.requestNumber} assigned to you was cancelled by the customer.`,
                          recipientUserId: request.operatorId,
                          recipientRole: "operator",
                          eventTimestamp: cancelledAt,
                      }),
                  ]
                : []),
        ];

        const notificationsCreated = await createNotifications(
            notifications,
            session
        );

        return {
            request: toDetails(updatedRequest),
            notificationsCreated,
        };
    });
};

// Admin may also cancel a request before collection starts (Assignment 10 §6.3).
export const cancelAdminCollectionRequest = async (
    adminId: string,
    requestId: string,
    reason?: string
): Promise<CollectionRequestWorkflowResult> => {
    const adminObjectId = parseUserId(adminId, "admin");
    const requestObjectId = parseRequestId(requestId);
    const normalizedReason = reason?.trim() || null;

    return runInTransaction(async (session) => {
        const request = await CollectionRequestModel.findOne(
            { _id: requestObjectId },
            null,
            sessionOptions(session)
        ).lean<CollectionRequest>();

        if (!request) {
            throw new AppError("Collection request not found.", 404);
        }

        if (request.status === "CANCELLED") {
            throw new AppError(
                "This collection request has already been cancelled.",
                409
            );
        }

        if (COLLECTION_STARTED_STATUSES.includes(request.status)) {
            throw new AppError(
                "A collection request cannot be cancelled after collection has started.",
                409
            );
        }

        if (!CANCELLABLE_STATUSES.includes(request.status)) {
            throw new AppError(
                `A collection request cannot be cancelled while its status is ${request.status}.`,
                409
            );
        }

        const cancelledAt = new Date();

        const updatedRequest = await CollectionRequestModel.findOneAndUpdate(
            {
                _id: requestObjectId,
                status: { $in: CANCELLABLE_STATUSES },
            },
            {
                $set: {
                    status: "CANCELLED",
                },
                $push: {
                    timeline: {
                        status: "CANCELLED",
                        message: normalizedReason
                            ? `Request cancelled by Admin. Reason: ${normalizedReason.slice(0, 300)}`
                            : "Request cancelled by Admin.",
                        actorRole: "admin",
                        actorId: adminObjectId.toString(),
                        createdAt: cancelledAt,
                    },
                },
            },
            { new: true, ...sessionOptions(session) }
        ).lean<CollectionRequest>();

        if (!updatedRequest) {
            throw new AppError(
                "The request changed while it was being cancelled. Please reload and try again.",
                409
            );
        }

        const adminRecipients = await getAdminRecipients(null, session);

        const notificationMessage = normalizedReason
            ? `Your collection request ${request.requestNumber} was cancelled by Admin. Reason: ${normalizedReason.slice(0, 300)}`
            : `Your collection request ${request.requestNumber} was cancelled by Admin.`;

        const notifications: CreateNotificationInput[] = [
            buildAssignmentNotifications({
                request,
                type: "REQUEST_CANCELLED",
                title: "Pickup request cancelled",
                message: notificationMessage,
                recipientUserId: request.customerId,
                recipientRole: "customer",
                eventTimestamp: cancelledAt,
            }),
            ...(request.operatorId
                ? [
                      buildAssignmentNotifications({
                          request,
                          type: "REQUEST_CANCELLED",
                          title: "Assigned request cancelled",
                          message: `Collection request ${request.requestNumber} assigned to you was cancelled by Admin.`,
                          recipientUserId: request.operatorId,
                          recipientRole: "operator",
                          eventTimestamp: cancelledAt,
                      }),
                  ]
                : []),
            ...adminRecipients
                .filter((adminUserId) => adminUserId.toString() !== adminObjectId.toString())
                .map((adminUserId) =>
                    buildAssignmentNotifications({
                        request,
                        type: "REQUEST_CANCELLED",
                        title: "Collection request cancelled",
                        message: `${request.requestNumber} was cancelled by Admin.`,
                        recipientUserId: adminUserId,
                        recipientRole: "admin",
                        eventTimestamp: cancelledAt,
                    })
                ),
        ];

        const notificationsCreated = await createNotifications(
            notifications,
            session
        );

        return {
            request: toDetails(updatedRequest),
            notificationsCreated,
        };
    });
};

const toOperatorAssignedRequestListItem = (
    request: CollectionRequest
): OperatorAssignedRequestListItem => ({
    id: request._id.toString(),
    requestNumber: request.requestNumber,
    customer: {
        name: request.customerSnapshot.name,
        email: request.customerSnapshot.email,
        phoneNumber: request.customerSnapshot.phoneNumber,
    },
    pickupAddress: request.pickupAddress,
    preferredPickupDate: new Date(
        request.preferredPickupDate
    ).toISOString(),
    preferredPickupTime: request.preferredPickupTime,
    wasteCategories: request.items.map((item) => ({
        categoryId: item.categoryId.toString(),
        name: item.name,
        estimatedWeight: item.estimatedWeight,
    })),
    estimatedWeight: roundCurrency(
        request.items.reduce(
            (total, item) => total + item.estimatedWeight,
            0
        )
    ),
    status: request.status,
    createdAt: new Date(request.createdAt).toISOString(),
});

/**
 * Operator Assigned Requests list.
 *
 * The ownership filter is built exclusively from the Operator id the
 * controller resolves from the verified JWT (`req.user.id`). Client input
 * can never add or replace an operator id. Search, status filtering,
 * sorting and pagination are all executed by MongoDB, and the projection
 * only loads the fields this list displays.
 */
export const listOperatorAssignedRequests = async (
    operatorId: string,
    query: ListOperatorAssignedRequestsQuery
): Promise<OperatorAssignedRequestListResult> => {
    const operatorObjectId = parseUserId(operatorId, "operator");

    const filter: QueryFilter<CollectionRequest> = {
        operatorId: operatorObjectId,
    };

    if (query.status !== "all") {
        filter.status = query.status;
    }

    if (query.search) {
        const searchPattern = new RegExp(
            escapeRegExp(query.search),
            "i"
        );

        filter.$or = [
            { requestNumber: searchPattern },
            { "customerSnapshot.name": searchPattern },
        ];
    }

    const skip = (query.page - 1) * query.limit;

    const sortDirection =
        query.sortOrder === "oldest" || query.sortOrder === "asc"
            ? 1
            : -1;

    const [requests, total] = await Promise.all([
        CollectionRequestModel.find(filter)
            .select({
                requestNumber: 1,
                customerSnapshot: 1,
                pickupAddress: 1,
                preferredPickupDate: 1,
                preferredPickupTime: 1,
                "items.categoryId": 1,
                "items.name": 1,
                "items.estimatedWeight": 1,
                status: 1,
                createdAt: 1,
            })
            .sort({ createdAt: sortDirection, _id: sortDirection })
            .skip(skip)
            .limit(query.limit)
            .lean<CollectionRequest[]>(),

        CollectionRequestModel.countDocuments(filter),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / query.limit));

    return {
        requests: requests.map(toOperatorAssignedRequestListItem),
        pagination: {
            currentPage: query.page,
            limit: query.limit,
            totalItems: total,
            totalPages,
        },
    };
};

const toOperatorAssignedRequestDetails = (
    request: CollectionRequest
): OperatorAssignedRequestDetails => ({
    id: request._id.toString(),
    requestNumber: request.requestNumber,
    customer: {
        name: request.customerSnapshot.name,
        email: request.customerSnapshot.email,
        phoneNumber: request.customerSnapshot.phoneNumber,
    },
    pickupAddress: request.pickupAddress,
    serviceArea: {
        name: request.serviceAreaSnapshot.name,
        city: request.serviceAreaSnapshot.city,
    },
    preferredPickupDate: new Date(
        request.preferredPickupDate
    ).toISOString(),
    preferredPickupTime: request.preferredPickupTime,
    scheduledPickupDate: request.scheduledPickupDate
        ? new Date(request.scheduledPickupDate).toISOString()
        : null,
    scheduledPickupTime: request.scheduledPickupTime ?? null,
    scheduledAt: request.scheduledAt
        ? new Date(request.scheduledAt).toISOString()
        : null,
    pickupInstructions: request.pickupInstructions ?? null,
    wasteCategories: request.items.map((item) => ({
        categoryId: item.categoryId.toString(),
        name: item.name,
        image: item.image,
        estimatedWeight: item.estimatedWeight,
        pricePerKg: item.pricePerKg,
        estimatedFee:
            typeof item.estimatedFee === "number"
                ? item.estimatedFee
                : null,
        actualWeight: item.actualWeight ?? null,
        actualLineTotal:
            item.actualWeight === null || item.actualWeight === undefined
                ? null
                : roundCurrency(item.actualWeight * item.pricePerKg),
    })),
    totalEstimatedWeight: roundCurrency(
        request.items.reduce(
            (total, item) => total + item.estimatedWeight,
            0
        )
    ),
    estimatedFee: request.estimatedFee,
    finalFee: request.finalFee ?? null,
    collectionProofUrl: request.collectionProofUrl ?? null,
    collectionNotes: request.collectionNotes ?? null,
    collectedAt: request.collectedAt
        ? new Date(request.collectedAt).toISOString()
        : null,
    status: request.status,
    paymentStatus: request.paymentStatus,
    createdAt: new Date(request.createdAt).toISOString(),
    timeline: [...(request.timeline ?? [])]
        .sort(
            (first, second) =>
                new Date(first.createdAt).getTime() -
                new Date(second.createdAt).getTime()
        )
        .map((entry) => ({
            status: entry.status,
            message: entry.message,
            actorRole: entry.actorRole,
            createdAt: new Date(entry.createdAt).toISOString(),
        })),
});

/**
 * Operator request details.
 *
 * The query is scoped by both the request id and the Operator id from the
 * verified JWT (`buildOperatorRequestFilter`). Another Operator's request is
 * therefore indistinguishable from a missing one and returns the same 404.
 */
export const getOperatorAssignedRequestById = async (
    scope: OperatorRequestScope
): Promise<OperatorAssignedRequestDetails> => {
    const request = await CollectionRequestModel.findOne(
        buildOperatorRequestFilter(scope)
    )
        .select({
            requestNumber: 1,
            customerSnapshot: 1,
            pickupAddress: 1,
            serviceAreaSnapshot: 1,
            preferredPickupDate: 1,
            preferredPickupTime: 1,
            scheduledPickupDate: 1,
            scheduledPickupTime: 1,
            scheduledAt: 1,
            pickupInstructions: 1,
            "items.categoryId": 1,
            "items.name": 1,
            "items.image": 1,
            "items.estimatedWeight": 1,
            "items.actualWeight": 1,
            "items.pricePerKg": 1,
            "items.estimatedFee": 1,
            finalFee: 1,
            collectionProofUrl: 1,
            collectionNotes: 1,
            collectedAt: 1,
            status: 1,
            paymentStatus: 1,
            estimatedFee: 1,
            timeline: 1,
            createdAt: 1,
        })
        .lean<CollectionRequest>();

    if (!request) {
        throw new AppError("Collection request not found.", 404);
    }

    return toOperatorAssignedRequestDetails(request);
};

const SCHEDULE_TIMELINE_MESSAGE_MAX = 300;

const buildScheduleTimelineMessage = (
    dateLabel: string,
    time: string,
    note?: string
): string => {
    const base = `Pickup scheduled for ${dateLabel} (${time}).`;

    if (!note) {
        return base;
    }

    return `${base} Note: ${note}`.slice(
        0,
        SCHEDULE_TIMELINE_MESSAGE_MAX
    );
};

/**
 * Operator pickup scheduling: APPROVED -> SCHEDULED.
 *
 * The request is always loaded and updated with both the request id and the
 * Operator id from the verified JWT. The conditional update additionally
 * requires status APPROVED, so an already scheduled, collected, cancelled,
 * rejected or reassigned request can never be scheduled twice. Timeline and
 * notifications are written in the same transaction as the status change.
 */
export const scheduleOperatorCollectionRequest = async (
    scope: OperatorRequestScope,
    input: ScheduleCollectionRequestInput
): Promise<OperatorAssignedRequestDetails> => {
    const scheduledPickupDate = new Date(input.scheduledPickupDate);
    const scheduledAt = new Date();

    if (Number.isNaN(scheduledPickupDate.getTime())) {
        throw new AppError("Invalid scheduled pickup date.", 400);
    }

    if (scheduledPickupDate.getTime() < startOfTodayDhaka().getTime()) {
        throw new AppError(
            "Scheduled pickup date cannot be in the past.",
            400
        );
    }

    const dateLabel = scheduledPickupDate.toISOString().slice(0, 10);

    return runInTransaction(async (session) => {
        const request = await CollectionRequestModel.findOne(
            buildOperatorRequestFilter(scope),
            null,
            sessionOptions(session)
        ).lean<CollectionRequest>();

        if (!request) {
            throw new AppError("Collection request not found.", 404);
        }

        if (request.status !== "APPROVED") {
            throw new AppError(
                `Only APPROVED collection requests can be scheduled. Current status is ${request.status}.`,
                409
            );
        }

        const updatedRequest = await CollectionRequestModel.findOneAndUpdate(
            {
                _id: scope.requestId,
                operatorId: scope.operatorId,
                status: "APPROVED",
            },
            {
                $set: {
                    status: "SCHEDULED",
                    scheduledPickupDate,
                    scheduledPickupTime: input.scheduledPickupTime,
                    scheduledAt,
                    scheduledBy: scope.operatorId,
                },
                $push: {
                    timeline: {
                        status: "SCHEDULED",
                        message: buildScheduleTimelineMessage(
                            dateLabel,
                            input.scheduledPickupTime,
                            input.note
                        ),
                        actorRole: "operator",
                        actorId: scope.operatorId.toString(),
                        createdAt: scheduledAt,
                    },
                },
            },
            { new: true, ...sessionOptions(session) }
        ).lean<CollectionRequest>();

        if (!updatedRequest) {
            throw new AppError(
                "The request changed while it was being scheduled. Please reload and try again.",
                409
            );
        }

        const adminRecipients = await getAdminRecipients(null, session);

        const customerMessage = `Your collection request ${request.requestNumber} is scheduled for ${dateLabel} (${input.scheduledPickupTime}).`;

        const adminMessage = `${request.requestNumber} for ${request.customerSnapshot.name} was scheduled for ${dateLabel} (${input.scheduledPickupTime}) by the assigned Operator.`;

        const notifications: CreateNotificationInput[] = [
            buildAssignmentNotifications({
                request,
                type: "REQUEST_SCHEDULED",
                title: "Pickup scheduled",
                message: customerMessage,
                recipientUserId: request.customerId,
                recipientRole: "customer",
                eventTimestamp: scheduledAt,
            }),
            ...adminRecipients.map((adminUserId) =>
                buildAssignmentNotifications({
                    request,
                    type: "REQUEST_SCHEDULED",
                    title: "Pickup scheduled",
                    message: adminMessage,
                    recipientUserId: adminUserId,
                    recipientRole: "admin",
                    eventTimestamp: scheduledAt,
                })
            ),
        ];

        await createNotifications(notifications, session);

        return toOperatorAssignedRequestDetails(updatedRequest);
    });
};

/**
 * Operator waste collection: SCHEDULED -> AWAITING_PAYMENT.
 *
 * Actual weights are recorded against the saved item snapshots, and the
 * final fee is calculated here (never accepted from the client):
 *   line total = roundCurrency(actualWeight × saved pricePerKg)
 *   final fee  = roundCurrency(sum of rounded line totals)
 *
 * The conditional update requires the same request id, Operator id and
 * SCHEDULED status, so a concurrent collection, reassignment, rejection or
 * cancellation can never be overwritten. Timeline events and notifications
 * are committed in the same transaction.
 */
export const collectOperatorCollectionRequest = async (
    scope: OperatorRequestScope,
    input: CollectCollectionRequestInput
): Promise<OperatorAssignedRequestDetails> => {
    const collectedAt = new Date();

    return runInTransaction(async (session) => {
        const request = await CollectionRequestModel.findOne(
            buildOperatorRequestFilter(scope),
            null,
            sessionOptions(session)
        ).lean<CollectionRequest>();

        if (!request) {
            throw new AppError("Collection request not found.", 404);
        }

        if (request.status !== "SCHEDULED") {
            throw new AppError(
                `Only SCHEDULED collection requests can be collected. Current status is ${request.status}.`,
                409
            );
        }

        const submittedWeights = new Map(
            input.items.map((item) => [
                item.categoryId,
                item.actualWeight,
            ])
        );

        const savedCategoryIds = request.items.map((item) =>
            item.categoryId.toString()
        );

        if (
            submittedWeights.size !== savedCategoryIds.length ||
            savedCategoryIds.some(
                (categoryId) => !submittedWeights.has(categoryId)
            )
        ) {
            throw new AppError(
                "Submit an actual weight for every waste category in this request.",
                400
            );
        }

        if (
            [...submittedWeights.keys()].some(
                (categoryId) => !savedCategoryIds.includes(categoryId)
            )
        ) {
            throw new AppError(
                "One or more waste categories do not belong to this request.",
                400
            );
        }

        const collectedItems = request.items.map((item) => ({
            ...item,
            actualWeight:
                submittedWeights.get(item.categoryId.toString()) ?? 0,
        }));

        const rawTotalWeight = collectedItems.reduce(
            (total, item) => total + (item.actualWeight ?? 0),
            0
        );

        if (rawTotalWeight <= 0) {
            throw new AppError(
                "Total collected weight must be greater than zero.",
                400
            );
        }

        const finalFee = roundCurrency(
            collectedItems.reduce(
                (total, item) =>
                    total +
                    roundCurrency(
                        (item.actualWeight ?? 0) * item.pricePerKg
                    ),
                0
            )
        );

        const totalCollectedWeight = roundCurrency(rawTotalWeight);

        const collectionProofUrl =
            input.collectionProofUrl?.trim() || null;

        if (collectionProofUrl) {
            // The proof must be this Operator's upload for this request.
            await consumeUploadedAsset({
                url: collectionProofUrl,
                ownerId: scope.operatorId,
                purpose: "COLLECTION_PROOF",
                requestId: scope.requestId,
                consumedBy: `request:${scope.requestId.toString()}:collection`,
                session,
            });
        }

        const updatedRequest = await CollectionRequestModel.findOneAndUpdate(
            {
                _id: scope.requestId,
                operatorId: scope.operatorId,
                status: "SCHEDULED",
            },
            {
                $set: {
                    items: collectedItems,
                    status: "AWAITING_PAYMENT",
                    finalFee,
                    collectionProofUrl,
                    collectionNotes:
                        input.collectionNotes?.trim() || null,
                    collectedAt,
                    collectedBy: scope.operatorId,
                },
                $push: {
                    timeline: {
                        $each: [
                            {
                                status: "COLLECTED",
                                message: `Waste collected by the Operator. Total collected weight: ${totalCollectedWeight} kg.`,
                                actorRole: "operator",
                                actorId: scope.operatorId.toString(),
                                createdAt: collectedAt,
                            },
                            {
                                status: "AWAITING_PAYMENT",
                                message: `Final collection fee calculated: ৳${finalFee}. The request is now awaiting customer payment.`,
                                actorRole: "system",
                                actorId: null,
                                createdAt: collectedAt,
                            },
                        ],
                    },
                },
            },
            { new: true, ...sessionOptions(session) }
        ).lean<CollectionRequest>();

        if (!updatedRequest) {
            throw new AppError(
                "The request changed while it was being collected. Please reload and try again.",
                409
            );
        }

        const adminRecipients = await getAdminRecipients(null, session);

        const customerMessage = `Your collection request ${request.requestNumber} was collected. The final fee is ৳${finalFee} and is awaiting payment.`;

        const adminMessage = `${request.requestNumber} for ${request.customerSnapshot.name} was collected by the assigned Operator. Final fee: ৳${finalFee}. Awaiting customer payment.`;

        const notifications: CreateNotificationInput[] = [
            buildAssignmentNotifications({
                request,
                type: "REQUEST_COLLECTED",
                title: "Waste collected",
                message: customerMessage,
                recipientUserId: request.customerId,
                recipientRole: "customer",
                eventTimestamp: collectedAt,
            }),
            ...adminRecipients.map((adminUserId) =>
                buildAssignmentNotifications({
                    request,
                    type: "REQUEST_COLLECTED",
                    title: "Collection completed",
                    message: adminMessage,
                    recipientUserId: adminUserId,
                    recipientRole: "admin",
                    eventTimestamp: collectedAt,
                })
            ),
        ];

        await createNotifications(notifications, session);

        return toOperatorAssignedRequestDetails(updatedRequest);
    });
};
