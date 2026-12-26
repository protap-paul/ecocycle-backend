import { Types } from "mongoose";

import CollectionRequestModel from "../models/collection-request.model.js";
import AppError from "../utils/AppError.js";

import { COLLECTION_REQUEST_STATUSES } from "../types/collection-request.js";

import type { CollectionRequestStatus } from "../types/collection-request.js";
import type {
    CustomerDashboardData,
    CustomerRecentRequest,
    CustomerRequestStatusPoint,
} from "../types/customer-dashboard.js";

const COLLECTED_STATUSES: CollectionRequestStatus[] = [
    "COLLECTED",
    "AWAITING_PAYMENT",
    "PAID",
    "COMPLETED",
];

const REVENUE_EXCLUDED_STATUSES: CollectionRequestStatus[] = [
    "CANCELLED",
    "REJECTED",
];

const roundAmount = (value: number): number =>
    Math.round(value * 100) / 100;

interface CustomerDashboardFacet {
    stats: Array<{
        totalRequests: number;
        pendingRequests: number;
        scheduledPickups: number;
        completedCollections: number;
        totalWasteCollected: number;
        totalAmountPaid: number;
    }>;
    recentRequests: Array<{
        _id: Types.ObjectId;
        requestNumber: string;
        createdAt: Date;
        status: CollectionRequestStatus;
        paymentStatus: CustomerRecentRequest["paymentStatus"];
        estimatedFee: number;
        finalFee: number | null;
        items: Array<{
            name: string;
            estimatedWeight: number;
            actualWeight: number | null;
        }>;
        pickupAddress: string;
        serviceAreaName: string;
        serviceAreaCity: string;
        preferredPickupDate: Date;
        preferredPickupTime: string;
        pickupInstructions: string | null;
        assignedOperatorName: string | null;
        rejectionReason: string | null;
    }>;
    statusOverview: Array<{
        _id: CollectionRequestStatus;
        count: number;
    }>;
}

// One customer-scoped aggregation feeds all six cards, the recent list and
// the status overview. No other customer's records can enter the pipeline.
export const getCustomerDashboardData = async (
    customerId: string
): Promise<CustomerDashboardData> => {
    if (!Types.ObjectId.isValid(customerId)) {
        throw new AppError("Invalid customer ID.", 400);
    }

    const [facet] = await CollectionRequestModel.aggregate<CustomerDashboardFacet>(
        [
            {
                $match: {
                    customerId: new Types.ObjectId(customerId),
                },
            },
            {
                $facet: {
                    stats: [
                        {
                            $group: {
                                _id: null,
                                totalRequests: { $sum: 1 },
                                pendingRequests: {
                                    $sum: {
                                        $cond: [
                                            {
                                                $eq: [
                                                    "$status",
                                                    "REQUESTED",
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
                                completedCollections: {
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
                                totalWasteCollected: {
                                    $sum: {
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
                                                    $cond: [
                                                        {
                                                            $in: [
                                                                "$status",
                                                                COLLECTED_STATUSES,
                                                            ],
                                                        },
                                                        {
                                                            $ifNull: [
                                                                "$$item.actualWeight",
                                                                0,
                                                            ],
                                                        },
                                                        0,
                                                    ],
                                                },
                                            },
                                        },
                                    },
                                },
                                totalAmountPaid: {
                                    $sum: {
                                        $cond: [
                                            {
                                                $and: [
                                                    {
                                                        $eq: [
                                                            "$paymentStatus",
                                                            "PAID",
                                                        ],
                                                    },
                                                    {
                                                        $not: {
                                                            $in: [
                                                                "$status",
                                                                REVENUE_EXCLUDED_STATUSES,
                                                            ],
                                                        },
                                                    },
                                                ],
                                            },
                                            {
                                                $ifNull: [
                                                    "$finalFee",
                                                    "$estimatedFee",
                                                ],
                                            },
                                            0,
                                        ],
                                    },
                                },
                            },
                        },
                    ],

                    recentRequests: [
                        { $sort: { createdAt: -1, _id: -1 } },
                        { $limit: 5 },
                        {
                            $project: {
                                requestNumber: 1,
                                status: 1,
                                paymentStatus: 1,
                                estimatedFee: 1,
                                finalFee: 1,
                                createdAt: 1,
                                pickupAddress: 1,
                                preferredPickupDate: 1,
                                preferredPickupTime: 1,
                                pickupInstructions: 1,
                                rejectionReason: 1,
                                serviceAreaName:
                                    "$serviceAreaSnapshot.name",
                                serviceAreaCity:
                                    "$serviceAreaSnapshot.city",
                                assignedOperatorName:
                                    "$operatorSnapshot.name",
                                items: {
                                    $map: {
                                        input: {
                                            $ifNull: ["$items", []],
                                        },
                                        as: "item",
                                        in: {
                                            name: "$$item.name",
                                            estimatedWeight:
                                                "$$item.estimatedWeight",
                                            actualWeight: {
                                                $ifNull: [
                                                    "$$item.actualWeight",
                                                    null,
                                                ],
                                            },
                                        },
                                    },
                                },
                            },
                        },
                    ],

                    statusOverview: [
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

    const stats = facet?.stats[0];

    const statusOverview: CustomerRequestStatusPoint[] = (
        facet?.statusOverview ?? []
    )
        .filter((point) =>
            COLLECTION_REQUEST_STATUSES.includes(point._id)
        )
        .map((point) => ({
            status: point._id,
            count: point.count,
        }));

    const recentRequests: CustomerRecentRequest[] = (
        facet?.recentRequests ?? []
    ).map((request) => ({
        id: request._id.toString(),
        requestNumber: request.requestNumber,
        createdAt: new Date(request.createdAt).toISOString(),
        status: request.status,
        paymentStatus: request.paymentStatus,
        estimatedFee: request.estimatedFee,
        finalFee: request.finalFee ?? null,
        items: (request.items ?? []).map((item) => ({
            name: item.name,
            estimatedWeight: item.estimatedWeight,
            actualWeight: item.actualWeight ?? null,
        })),
        pickupAddress: request.pickupAddress,
        serviceAreaName: request.serviceAreaName,
        serviceAreaCity: request.serviceAreaCity,
        preferredPickupDate: new Date(
            request.preferredPickupDate
        ).toISOString(),
        preferredPickupTime: request.preferredPickupTime,
        pickupInstructions: request.pickupInstructions ?? null,
        assignedOperatorName:
            request.assignedOperatorName ?? null,
        rejectionReason: request.rejectionReason ?? null,
    }));

    return {
        stats: {
            totalRequests: stats?.totalRequests ?? 0,
            pendingRequests: stats?.pendingRequests ?? 0,
            scheduledPickups: stats?.scheduledPickups ?? 0,
            completedCollections: stats?.completedCollections ?? 0,
            totalWasteCollected: roundAmount(
                stats?.totalWasteCollected ?? 0
            ),
            totalAmountPaid: roundAmount(stats?.totalAmountPaid ?? 0),
        },
        recentRequests,
        statusOverview,
    };
};
