import { Types, type ClientSession } from "mongoose";

import CollectionRequestModel from "../models/collection-request.model.js";
import RecyclingCenterModel from "../models/recycling-center.model.js";
import RecyclingRecordModel from "../models/recycling-record.model.js";
import AppError from "../utils/AppError.js";
import { amountsMatch, roundCurrency } from "../utils/currency.js";
import { isDuplicateKeyError } from "../utils/mongo-error.js";
import {
    buildOperatorRequestFilter,
    type OperatorRequestScope,
} from "../utils/operator-request-scope.js";
import { runInTransaction, sessionOptions } from "../utils/transaction.js";

import {
    buildNotificationDedupeKey,
    createNotifications,
    getAdminRecipients,
    type CreateNotificationInput,
} from "./notification.service.js";

import type {
    CollectionRequest,
    CollectionRequestStatus,
    PaymentStatus,
} from "../types/collection-request.js";
import type { RecyclingCenter } from "../types/recycling-center.js";
import type {
    OperatorRecyclingDetails,
    RecyclingDetails,
    RecyclingPagination,
    RecyclingProcessingStatus,
    RecyclingQueueItem,
    RecyclingQueueResult,
    RecyclingRecord,
    RecyclingVisibilityDetails,
} from "../types/recycling.js";

import type {
    ListOperatorRecyclingQuery,
    SaveRecyclingRecordInput,
} from "../validators/recycling.validator.js";

export type RecyclingTransactionRunner = <T>(
    work: (session: ClientSession | null) => Promise<T>
) => Promise<T>;

export type RecyclingNotificationCreator = (
    inputs: CreateNotificationInput[],
    session: ClientSession | null
) => Promise<number>;

export interface RecyclingProcessOptions {
    runTransaction?: RecyclingTransactionRunner;
    notify?: RecyclingNotificationCreator;
}

export interface RecyclingProcessResult {
    outcome: "completed" | "already-completed";
    recycling: RecyclingDetails;
}

export interface ValidatedRecyclingItems {
    items: RecyclingRecord["items"];
    recycledWeight: number;
    nonRecycledWeight: number;
    totalActualWeight: number;
}

const toRecyclingDetails = (
    record: RecyclingRecord
): RecyclingDetails => ({
    id: record._id.toString(),
    requestId: record.requestId.toString(),
    processingStatus: record.processingStatus,
    items: record.items.map((item) => ({
        categoryId: item.categoryId.toString(),
        name: item.name,
        actualWeight: item.actualWeight,
        recyclableWeight: item.recyclableWeight,
        nonRecyclableWeight: item.nonRecyclableWeight,
        processingStatus: item.processingStatus,
        processedAt: item.processedAt
            ? new Date(item.processedAt).toISOString()
            : null,
    })),
    recycledWeight: record.recycledWeight,
    nonRecycledWeight: record.nonRecycledWeight,
    totalActualWeight: record.totalActualWeight,
    recyclingCenterId: record.recyclingCenterId
        ? record.recyclingCenterId.toString()
        : null,
    recyclingCenterName: record.recyclingCenterName ?? null,
    notes: record.notes ?? null,
    processedAt: record.processedAt
        ? new Date(record.processedAt).toISOString()
        : null,
    createdAt: new Date(record.createdAt).toISOString(),
    updatedAt: new Date(record.updatedAt).toISOString(),
});

const toRecyclingVisibilityDetails = (
    record: RecyclingRecord
): RecyclingVisibilityDetails => ({
    processingStatus: record.processingStatus,
    items: record.items.map((item) => ({
        name: item.name,
        actualWeight: item.actualWeight,
        recyclableWeight: item.recyclableWeight,
        nonRecyclableWeight: item.nonRecyclableWeight,
    })),
    recycledWeight: record.recycledWeight,
    nonRecycledWeight: record.nonRecycledWeight,
    totalActualWeight: record.totalActualWeight,
    notes: record.notes ?? null,
    recyclingCenterName: record.recyclingCenterName ?? null,
    processedAt: record.processedAt
        ? new Date(record.processedAt).toISOString()
        : null,
});

/**
 * Customer/Admin-safe completed recycling summary.
 *
 * Only PROCESSED records count as completed recycling information; missing
 * and PENDING records both return null. The projection and mapper whitelist
 * public fields, so internal ids and operator/customer references can never
 * leak through the shared request-details DTO.
 */
export const getRecyclingVisibilityForRequest = async (
    requestId: Types.ObjectId
): Promise<RecyclingVisibilityDetails | null> => {
    const record = await RecyclingRecordModel.findOne(
        {
            requestId,
            processingStatus: "PROCESSED",
        },
        {
            processingStatus: 1,
            "items.name": 1,
            "items.actualWeight": 1,
            "items.recyclableWeight": 1,
            "items.nonRecyclableWeight": 1,
            recycledWeight: 1,
            nonRecycledWeight: 1,
            totalActualWeight: 1,
            recyclingCenterName: 1,
            notes: 1,
            processedAt: 1,
        }
    ).lean<RecyclingRecord>();

    return record ? toRecyclingVisibilityDetails(record) : null;
};

const loadOwnedRequest = async (
    scope: OperatorRequestScope,
    session: ClientSession | null = null
): Promise<CollectionRequest> => {
    const request = await CollectionRequestModel.findOne(
        buildOperatorRequestFilter(scope),
        null,
        sessionOptions(session)
    ).lean<CollectionRequest>();

    if (!request) {
        throw new AppError("Collection request not found.", 404);
    }

    return request;
};

interface RecyclingCenterSelection {
    recyclingCenterId: Types.ObjectId | null;
    recyclingCenterName: string | null;
}

/**
 * Resolves the optional center sent by the Operator.
 *
 * - undefined: keep the saved selection (no field in $set).
 * - null: explicitly clear the selection.
 * - id: must reference an existing, active center; its name is snapshotted.
 */
const resolveRecyclingCenterSelection = async (
    centerId: string | null | undefined
): Promise<RecyclingCenterSelection | null> => {
    if (centerId === undefined) {
        return null;
    }

    if (centerId === null) {
        return { recyclingCenterId: null, recyclingCenterName: null };
    }

    if (!Types.ObjectId.isValid(centerId)) {
        throw new AppError("Invalid recycling center ID.", 400);
    }

    const center = await RecyclingCenterModel.findById(
        centerId
    ).lean<RecyclingCenter>();

    if (!center) {
        throw new AppError(
            "The selected recycling center was not found.",
            400
        );
    }

    if (!center.isActive) {
        throw new AppError(
            "The selected recycling center is inactive.",
            409
        );
    }

    return {
        recyclingCenterId: center._id,
        recyclingCenterName: center.name,
    };
};

const assertRecyclingRequestPaid = (
    request: CollectionRequest
): void => {
    if (request.status === "COMPLETED") {
        throw new AppError(
            "Recycling has already been completed for this request.",
            409
        );
    }

    if (request.status !== "PAID") {
        throw new AppError(
            `Recycling is only available for PAID requests. Current status is ${request.status}.`,
            409
        );
    }

    if (request.paymentStatus !== "PAID") {
        throw new AppError(
            "Recycling is only available after the payment is confirmed.",
            409
        );
    }
};

/**
 * Rebuilds every recycling row from the saved collection snapshots.
 * Client input only supplies the split weights per category.
 */
export const buildValidatedRecyclingItems = (
    request: CollectionRequest,
    inputItems: SaveRecyclingRecordInput["items"]
): ValidatedRecyclingItems => {
    const savedById = new Map(
        request.items.map((item) => [
            item.categoryId.toString(),
            item,
        ])
    );

    if (inputItems.length !== savedById.size) {
        throw new AppError(
            "Provide recyclable and non-recyclable weights for every waste category in this request.",
            400
        );
    }

    const seen = new Set<string>();

    const items: RecyclingRecord["items"] = [];

    let totalActual = 0;
    let totalRecyclable = 0;
    let totalNonRecyclable = 0;

    for (const input of inputItems) {
        if (seen.has(input.categoryId)) {
            throw new AppError(
                "Each waste category can only be submitted once.",
                400
            );
        }

        seen.add(input.categoryId);

        const saved = savedById.get(input.categoryId);

        if (!saved) {
            throw new AppError(
                "One or more waste categories do not belong to this request.",
                400
            );
        }

        if (
            saved.actualWeight === null ||
            saved.actualWeight === undefined
        ) {
            throw new AppError(
                "Collection weights are missing for this request.",
                409
            );
        }

        const recyclableWeight = roundCurrency(
            input.recyclableWeight
        );
        const nonRecyclableWeight = roundCurrency(
            input.nonRecyclableWeight
        );

        if (
            !amountsMatch(
                recyclableWeight + nonRecyclableWeight,
                saved.actualWeight
            )
        ) {
            throw new AppError(
                `Recyclable and non-recyclable weights must add up to the collected ${saved.actualWeight} kg for ${saved.name}.`,
                400
            );
        }

        items.push({
            categoryId: saved.categoryId,
            name: saved.name,
            actualWeight: saved.actualWeight,
            recyclableWeight,
            nonRecyclableWeight,
            processingStatus: "PENDING",
            processedAt: null,
            processedBy: null,
        });

        totalActual += saved.actualWeight;
        totalRecyclable += recyclableWeight;
        totalNonRecyclable += nonRecyclableWeight;
    }

    if (seen.size !== savedById.size) {
        throw new AppError(
            "Provide recyclable and non-recyclable weights for every waste category in this request.",
            400
        );
    }

    return {
        items,
        recycledWeight: roundCurrency(totalRecyclable),
        nonRecycledWeight: roundCurrency(totalNonRecyclable),
        totalActualWeight: roundCurrency(totalActual),
    };
};

const assertRecordMatchesRequest = (
    request: CollectionRequest,
    record: RecyclingRecord
): void => {
    if (record.items.length !== request.items.length) {
        throw new AppError(
            "The recycling record does not match the collected waste categories. Please save it again.",
            409
        );
    }

    const savedById = new Map(
        request.items.map((item) => [
            item.categoryId.toString(),
            item,
        ])
    );

    let totalActual = 0;
    let totalRecyclable = 0;
    let totalNonRecyclable = 0;

    for (const item of record.items) {
        const saved = savedById.get(item.categoryId.toString());

        if (
            !saved ||
            saved.actualWeight === null ||
            saved.actualWeight === undefined
        ) {
            throw new AppError(
                "The recycling record does not match the collected waste categories. Please save it again.",
                409
            );
        }

        if (
            !amountsMatch(item.actualWeight, saved.actualWeight) ||
            !amountsMatch(
                item.recyclableWeight + item.nonRecyclableWeight,
                saved.actualWeight
            )
        ) {
            throw new AppError(
                "The recycling weights no longer match the collection. Please save the record again.",
                409
            );
        }

        totalActual += saved.actualWeight;
        totalRecyclable += item.recyclableWeight;
        totalNonRecyclable += item.nonRecyclableWeight;
    }

    if (
        !amountsMatch(record.totalActualWeight, totalActual) ||
        !amountsMatch(record.recycledWeight, totalRecyclable) ||
        !amountsMatch(record.nonRecycledWeight, totalNonRecyclable)
    ) {
        throw new AppError(
            "The recycling totals are inconsistent. Please save the record again.",
            409
        );
    }

    if (
        record.processingStatus === "PROCESSED" &&
        record.items.some(
            (item) => item.processingStatus !== "PROCESSED"
        )
    ) {
        throw new AppError(
            "The recycling record has an inconsistent processing state. Please contact support.",
            409
        );
    }
};

export const saveRecyclingRecord = async (
    scope: OperatorRequestScope,
    input: SaveRecyclingRecordInput
): Promise<RecyclingDetails> => {
    const request = await loadOwnedRequest(scope);

    assertRecyclingRequestPaid(request);

    const validated = buildValidatedRecyclingItems(
        request,
        input.items
    );

    const centerSelection = await resolveRecyclingCenterSelection(
        input.recyclingCenterId
    );

    try {
        const record = await RecyclingRecordModel.findOneAndUpdate(
            {
                requestId: request._id,
                processingStatus: "PENDING",
            },
            {
                $set: {
                    items: validated.items,
                    recycledWeight: validated.recycledWeight,
                    nonRecycledWeight: validated.nonRecycledWeight,
                    totalActualWeight: validated.totalActualWeight,
                    ...(input.notes !== undefined
                        ? { notes: input.notes || null }
                        : {}),
                    ...(centerSelection ?? {}),
                },
                $setOnInsert: {
                    requestId: request._id,
                    customerId: request.customerId,
                    operatorId: scope.operatorId,
                    processingStatus: "PENDING",
                    processedAt: null,
                    processedBy: null,
                },
            },
            {
                upsert: true,
                new: true,
                runValidators: true,
            }
        ).lean<RecyclingRecord>();

        if (!record) {
            throw new Error("Recycling record was not saved.");
        }

        return toRecyclingDetails(record);
    } catch (error) {
        // An existing PROCESSED record makes the upsert collide on requestId.
        if (isDuplicateKeyError(error)) {
            throw new AppError(
                "This recycling record has already been processed and can no longer be edited.",
                409
            );
        }

        throw error;
    }
};

export const getRecyclingDetails = async (
    scope: OperatorRequestScope
): Promise<OperatorRecyclingDetails> => {
    const request = await loadOwnedRequest(scope);

    const record = await RecyclingRecordModel.findOne({
        requestId: request._id,
    }).lean<RecyclingRecord>();

    return {
        request: {
            id: request._id.toString(),
            requestNumber: request.requestNumber,
            customerName: request.customerSnapshot.name,
            status: request.status,
            paymentStatus: request.paymentStatus,
            finalFee: request.finalFee ?? null,
            collectedAt: request.collectedAt
                ? new Date(request.collectedAt).toISOString()
                : null,
        },
        items: request.items.map((item) => ({
            categoryId: item.categoryId.toString(),
            name: item.name,
            actualWeight: item.actualWeight ?? null,
        })),
        canRecycle:
            request.status === "PAID" &&
            request.paymentStatus === "PAID",
        recycling: record ? toRecyclingDetails(record) : null,
    };
};

interface RecyclingQueueRow {
    _id: Types.ObjectId;
    requestNumber: string;
    status: CollectionRequestStatus;
    paymentStatus: PaymentStatus;
    finalFee: number | null;
    customerName: string;
    totalActualWeight: number;
    recordId: Types.ObjectId | null;
    recordStatus: RecyclingProcessingStatus | null;
    processedAt: Date | null;
    processedItems: number;
    totalItems: number;
}

export const getOperatorRecyclingQueue = async (
    operatorId: string,
    query: ListOperatorRecyclingQuery
): Promise<RecyclingQueueResult> => {
    if (!Types.ObjectId.isValid(operatorId)) {
        throw new AppError("Invalid operator ID.", 401);
    }

    const operatorObjectId = new Types.ObjectId(operatorId);
    const skip = (query.page - 1) * query.limit;

    const stageMatch =
        query.stage === "ready"
            ? {
                  $or: [
                      { recyclingRecord: { $exists: false } },
                      { recyclingRecord: null },
                  ],
              }
            : query.stage === "pending"
              ? { "recyclingRecord.processingStatus": "PENDING" }
              : query.stage === "processed"
                ? { "recyclingRecord.processingStatus": "PROCESSED" }
                : null;

    const basePipeline = [
        {
            $match: {
                operatorId: operatorObjectId,
                status: { $in: ["PAID", "COMPLETED"] },
            },
        },
        {
            $lookup: {
                from: "recycling_records",
                localField: "_id",
                foreignField: "requestId",
                as: "recyclingRecord",
            },
        },
        {
            $unwind: {
                path: "$recyclingRecord",
                preserveNullAndEmptyArrays: true,
            },
        },
        ...(stageMatch ? [{ $match: stageMatch }] : []),
    ];

    const [rows, countResult] = await Promise.all([
        CollectionRequestModel.aggregate<RecyclingQueueRow>([
            ...basePipeline,
            { $sort: { createdAt: -1, _id: -1 } },
            { $skip: skip },
            { $limit: query.limit },
            {
                $project: {
                    requestNumber: 1,
                    status: 1,
                    paymentStatus: 1,
                    finalFee: 1,
                    customerName: "$customerSnapshot.name",
                    totalActualWeight: {
                        $sum: {
                            $map: {
                                input: { $ifNull: ["$items", []] },
                                as: "item",
                                in: {
                                    $ifNull: [
                                        "$$item.actualWeight",
                                        0,
                                    ],
                                },
                            },
                        },
                    },
                    recordId: "$recyclingRecord._id",
                    recordStatus:
                        "$recyclingRecord.processingStatus",
                    processedAt: "$recyclingRecord.processedAt",
                    processedItems: {
                        $size: {
                            $filter: {
                                input: {
                                    $ifNull: [
                                        "$recyclingRecord.items",
                                        [],
                                    ],
                                },
                                as: "recyclingItem",
                                cond: {
                                    $eq: [
                                        "$$recyclingItem.processingStatus",
                                        "PROCESSED",
                                    ],
                                },
                            },
                        },
                    },
                    totalItems: {
                        $size: {
                            $ifNull: [
                                "$recyclingRecord.items",
                                "$items",
                            ],
                        },
                    },
                },
            },
        ]),

        CollectionRequestModel.aggregate<{ total: number }>([
            ...basePipeline,
            { $count: "total" },
        ]),
    ]);

    const total = countResult[0]?.total ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / query.limit));

    const requests: RecyclingQueueItem[] = rows.map((row) => ({
        id: row._id.toString(),
        requestNumber: row.requestNumber,
        customerName: row.customerName,
        status: row.status,
        paymentStatus: row.paymentStatus,
        finalFee: row.finalFee ?? null,
        totalActualWeight: roundCurrency(row.totalActualWeight ?? 0),
        recycling: {
            recordId: row.recordId ? row.recordId.toString() : null,
            processingStatus: row.recordStatus ?? null,
            processedItems: row.processedItems ?? 0,
            totalItems: row.totalItems ?? 0,
            processedAt: row.processedAt
                ? new Date(row.processedAt).toISOString()
                : null,
        },
    }));

    const pagination: RecyclingPagination = {
        page: query.page,
        limit: query.limit,
        total,
        totalPages,
        hasNextPage: query.page < totalPages,
        hasPreviousPage: query.page > 1,
    };

    return { requests, pagination };
};

const resolveProcessingConflict = async (
    scope: OperatorRequestScope
): Promise<RecyclingProcessResult | null> => {
    const [request, record] = await Promise.all([
        CollectionRequestModel.findOne(
            buildOperatorRequestFilter(scope)
        ).lean<CollectionRequest>(),
        RecyclingRecordModel.findOne({
            requestId: scope.requestId,
        }).lean<RecyclingRecord>(),
    ]);

    if (
        request?.status === "COMPLETED" &&
        record?.processingStatus === "PROCESSED"
    ) {
        return {
            outcome: "already-completed",
            recycling: toRecyclingDetails(record),
        };
    }

    return null;
};

/**
 * Marks the saved recycling record PROCESSED and completes the request.
 *
 * Completion requires a real MongoDB transaction: the record, request,
 * timeline and notifications must commit together. The standalone fallback
 * (session null) is rejected before any write.
 */
export const processRecycling = async (
    scope: OperatorRequestScope,
    options: RecyclingProcessOptions = {}
): Promise<RecyclingProcessResult> => {
    const runTransaction =
        options.runTransaction ?? runInTransaction;
    const notify = options.notify ?? createNotifications;

    try {
        return await runTransaction(async (session) => {
            if (!session) {
                throw new AppError(
                    "Recycling completion requires a MongoDB transaction, which is not available.",
                    503
                );
            }

            const request = await loadOwnedRequest(scope, session);

            const record = await RecyclingRecordModel.findOne(
                { requestId: request._id },
                null,
                sessionOptions(session)
            ).lean<RecyclingRecord>();

            if (request.status === "COMPLETED") {
                if (record?.processingStatus === "PROCESSED") {
                    return {
                        outcome: "already-completed" as const,
                        recycling: toRecyclingDetails(record),
                    };
                }

                throw new AppError(
                    "The request is completed but its recycling record is inconsistent. Please contact support.",
                    409
                );
            }

            assertRecyclingRequestPaid(request);

            if (!record) {
                throw new AppError(
                    "Save the recycling record before processing it.",
                    409
                );
            }

            assertRecordMatchesRequest(request, record);

            let processedRecord: RecyclingRecord;

            if (record.processingStatus === "PENDING") {
                const processedAt = new Date();

                const updatedRecord =
                    await RecyclingRecordModel.findOneAndUpdate(
                        {
                            _id: record._id,
                            processingStatus: "PENDING",
                        },
                        {
                            $set: {
                                items: record.items.map((item) => ({
                                    ...item,
                                    processingStatus:
                                        "PROCESSED" as const,
                                    processedAt,
                                    processedBy: scope.operatorId,
                                })),
                                processingStatus: "PROCESSED",
                                processedAt,
                                processedBy: scope.operatorId,
                            },
                        },
                        {
                            new: true,
                            ...sessionOptions(session),
                        }
                    ).lean<RecyclingRecord>();

                if (!updatedRecord) {
                    throw new AppError(
                        "The recycling record changed while it was being processed. Please retry.",
                        409
                    );
                }

                processedRecord = updatedRecord;
            } else {
                processedRecord = record;
            }

            if (!processedRecord.processedAt) {
                throw new AppError(
                    "The recycling record has no processing timestamp. Please contact support.",
                    409
                );
            }

            const processedAt = processedRecord.processedAt;

            const completedRequest =
                await CollectionRequestModel.findOneAndUpdate(
                    {
                        _id: request._id,
                        operatorId: scope.operatorId,
                        status: "PAID",
                        paymentStatus: "PAID",
                    },
                    {
                        $set: { status: "COMPLETED" },
                        $push: {
                            timeline: {
                                status: "COMPLETED",
                                message: `Recycling completed. ${processedRecord.recycledWeight} kg recyclable and ${processedRecord.nonRecycledWeight} kg non-recyclable.`,
                                actorRole: "operator",
                                actorId: scope.operatorId.toString(),
                                createdAt: processedAt,
                            },
                        },
                    },
                    {
                        new: true,
                        ...sessionOptions(session),
                    }
                ).lean<CollectionRequest>();

            if (!completedRequest) {
                throw new AppError(
                    "The request changed while recycling was being completed. Please retry.",
                    409
                );
            }

            const adminRecipients = await getAdminRecipients(
                null,
                session
            );

            const summary = `${processedRecord.recycledWeight} kg recyclable, ${processedRecord.nonRecycledWeight} kg non-recyclable`;

            const notifications: CreateNotificationInput[] = [
                {
                    userId: request.customerId,
                    recipientRole: "customer",
                    type: "RECYCLING_COMPLETED",
                    title: "Recycling completed",
                    message: `Recycling for request ${request.requestNumber} was completed. ${summary}.`,
                    requestId: request._id,
                    requestNumber: request.requestNumber,
                    dedupeKey: buildNotificationDedupeKey(
                        request._id,
                        "RECYCLING_COMPLETED",
                        request.customerId,
                        processedAt
                    ),
                },
                ...adminRecipients.map((adminUserId) => ({
                    userId: adminUserId,
                    recipientRole: "admin" as const,
                    type: "RECYCLING_COMPLETED" as const,
                    title: "Recycling completed",
                    message: `Recycling completed for ${request.requestNumber} by ${request.customerSnapshot.name}. ${summary}.`,
                    requestId: request._id,
                    requestNumber: request.requestNumber,
                    dedupeKey: buildNotificationDedupeKey(
                        request._id,
                        "RECYCLING_COMPLETED",
                        adminUserId,
                        processedAt
                    ),
                })),
            ];

            await notify(notifications, session);

            return {
                outcome: "completed" as const,
                recycling: toRecyclingDetails(processedRecord),
            };
        });
    } catch (error) {
        if (error instanceof AppError && error.statusCode === 409) {
            const resolved = await resolveProcessingConflict(scope);

            if (resolved) {
                return resolved;
            }
        }

        throw error;
    }
};
