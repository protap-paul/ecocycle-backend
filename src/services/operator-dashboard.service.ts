import { Types } from "mongoose";

import CollectionRequestModel from "../models/collection-request.model.js";
import AppError from "../utils/AppError.js";

import type {
    CollectionRequestStatus,
} from "../types/collection-request.js";

import type { OperatorDashboardData } from "../types/operator-dashboard.js";

// Requests whose waste has physically been collected. "Collected Requests"
// and the collected-weight total use this cumulative set; Completed Requests
// is reported separately as the terminal status.
const COLLECTED_STATUSES: CollectionRequestStatus[] = [
    "COLLECTED",
    "AWAITING_PAYMENT",
    "PAID",
    "COMPLETED",
];

const roundWeight = (value: number): number =>
    Math.round(value * 100) / 100;

interface OperatorDashboardFacet {
    counts: Array<{
        totalAssignedRequests: number;
        newAssignedRequests: number;
        scheduledPickups: number;
        collectedRequests: number;
        completedRequests: number;
        totalCollectedWasteWeight: number;
    }>;
    categoryDistribution: Array<{ _id: string; weight: number }>;
    statusDistribution: Array<{
        _id: CollectionRequestStatus;
        count: number;
    }>;
}

/**
 * Operator-scoped dashboard aggregation.
 *
 * The `$match` uses only the Operator id resolved from the verified JWT.
 * "New Assigned" means APPROVED: the Admin approval workflow assigns the
 * Operator and moves REQUESTED -> APPROVED. Reassignments keep the request's
 * current status (APPROVED or SCHEDULED).
 */
export const getOperatorDashboardData = async (
    operatorId: string
): Promise<OperatorDashboardData> => {
    if (!Types.ObjectId.isValid(operatorId)) {
        throw new AppError("Invalid operator ID.", 400);
    }

    const [facet] = await CollectionRequestModel.aggregate<OperatorDashboardFacet>(
        [
            {
                $match: {
                    operatorId: new Types.ObjectId(operatorId),
                },
            },
            {
                $facet: {
                    counts: [
                        {
                            $group: {
                                _id: null,
                                totalAssignedRequests: { $sum: 1 },
                                newAssignedRequests: {
                                    $sum: {
                                        $cond: [
                                            {
                                                $eq: [
                                                    "$status",
                                                    "APPROVED",
                                                ],
                                            },
                                            1,
                                            0,
                                        ],
                                    },
                                },
                                scheduledPickups: {
                                    $sum: {
                                        $cond: [
                                            {
                                                $eq: [
                                                    "$status",
                                                    "SCHEDULED",
                                                ],
                                            },
                                            1,
                                            0,
                                        ],
                                    },
                                },
                                collectedRequests: {
                                    $sum: {
                                        $cond: [
                                            {
                                                $in: [
                                                    "$status",
                                                    COLLECTED_STATUSES,
                                                ],
                                            },
                                            1,
                                            0,
                                        ],
                                    },
                                },
                                completedRequests: {
                                    $sum: {
                                        $cond: [
                                            {
                                                $eq: [
                                                    "$status",
                                                    "COMPLETED",
                                                ],
                                            },
                                            1,
                                            0,
                                        ],
                                    },
                                },
                                totalCollectedWasteWeight: {
                                    $sum: {
                                        $cond: [
                                            {
                                                $in: [
                                                    "$status",
                                                    COLLECTED_STATUSES,
                                                ],
                                            },
                                            {
                                                $sum: {
                                                    $map: {
                                                        input: {
                                                            $ifNull: [
                                                                "$items",
                                                                [],
                                                            ],
                                                        },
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
                                            0,
                                        ],
                                    },
                                },
                            },
                        },
                    ],

                    // Historical category snapshot names, actual weights only
                    categoryDistribution: [
                        {
                            $match: {
                                status: { $in: COLLECTED_STATUSES },
                            },
                        },
                        { $unwind: "$items" },
                        {
                            $match: {
                                "items.actualWeight": { $ne: null },
                            },
                        },
                        {
                            $group: {
                                _id: "$items.name",
                                weight: { $sum: "$items.actualWeight" },
                            },
                        },
                        { $match: { weight: { $gt: 0 } } },
                        { $sort: { weight: -1, _id: 1 } },
                    ],

                    statusDistribution: [
                        {
                            $group: {
                                _id: "$status",
                                count: { $sum: 1 },
                            },
                        },
                        { $sort: { count: -1, _id: 1 } },
                    ],
                },
            },
        ]
    );

    const counts = facet?.counts[0];

    return {
        metrics: {
            totalAssignedRequests: counts?.totalAssignedRequests ?? 0,
            newAssignedRequests: counts?.newAssignedRequests ?? 0,
            scheduledPickups: counts?.scheduledPickups ?? 0,
            collectedRequests: counts?.collectedRequests ?? 0,
            completedRequests: counts?.completedRequests ?? 0,
            totalCollectedWasteWeight: roundWeight(
                counts?.totalCollectedWasteWeight ?? 0
            ),
        },
        requestStatusDistribution: (
            facet?.statusDistribution ?? []
        ).map((point) => ({
            status: point._id,
            count: point.count,
        })),
        wasteCategoryDistribution: (
            facet?.categoryDistribution ?? []
        ).map((point) => ({
            category: point._id,
            weight: roundWeight(point.weight),
        })),
    };
};
