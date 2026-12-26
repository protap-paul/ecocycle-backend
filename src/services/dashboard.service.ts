import { Types } from "mongoose";

import CollectionRequestModel from "../models/collection-request.model.js";
import OperatorUserModel from "../models/operator-user.model.js";
import RecyclingCenterModel from "../models/recycling-center.model.js";
import RecyclingRecordModel from "../models/recycling-record.model.js";

import { COLLECTION_REQUEST_STATUSES } from "../types/collection-request.js";

import type { CollectionRequestStatus } from "../types/collection-request.js";
import type { RecyclingCenter } from "../types/recycling-center.js";

import type {
    AdminDashboardCharts,
    AdminDashboardSummary,
    AreaWiseCollectionPoint,
    MonthlyCollectionRequestsPoint,
    MonthlyRevenuePoint,
    RecyclingCenterPerformancePoint,
    RecyclingComparisonPoint,
    RequestStatusDistributionPoint,
    WasteCategoryDistributionPoint,
} from "../types/dashboard.js";

// Dashboard month buckets always use the platform's local timezone so a
// request created at 00:30 in Dhaka is not counted in the previous day/month.
const DASHBOARD_TIMEZONE = "Asia/Dhaka";
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;

// A request is considered collected once it reaches one of these statuses.
const COLLECTED_STATUSES: CollectionRequestStatus[] = [
    "COLLECTED",
    "AWAITING_PAYMENT",
    "PAID",
    "COMPLETED",
];

// Revenue must never include cancelled or rejected requests.
const REVENUE_EXCLUDED_STATUSES: CollectionRequestStatus[] = [
    "CANCELLED",
    "REJECTED",
];

const MONTH_LABELS = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
] as const;

const roundAmount = (value: number): number =>
    Math.round(value * 100) / 100;

interface MonthRange {
    monthKeys: string[];
    rangeStart: Date;
    rangeEnd: Date;
}

const getMonthRange = (months: number): MonthRange => {
    const now = new Date();
    const dhakaNow = new Date(now.getTime() + DHAKA_OFFSET_MS);

    const currentYear = dhakaNow.getUTCFullYear();
    const currentMonth = dhakaNow.getUTCMonth();

    const monthKeys: string[] = [];

    for (let offset = months - 1; offset >= 0; offset -= 1) {
        const cursor = new Date(
            Date.UTC(currentYear, currentMonth - offset, 1)
        );

        monthKeys.push(
            `${cursor.getUTCFullYear()}-${String(
                cursor.getUTCMonth() + 1
            ).padStart(2, "0")}`
        );
    }

    const firstMonth = new Date(
        Date.UTC(currentYear, currentMonth - (months - 1), 1)
    );

    return {
        monthKeys,
        rangeStart: new Date(firstMonth.getTime() - DHAKA_OFFSET_MS),
        rangeEnd: now,
    };
};

const formatMonthLabel = (monthKey: string): string => {
    const [year, month] = monthKey.split("-");
    const monthIndex = Number(month) - 1;
    const label = MONTH_LABELS[monthIndex] ?? month ?? "";

    return `${label} ${year ?? ""}`.trim();
};

// Last timeline entry for a status, falling back to a document date.
const timelineEventDateExpression = (
    status: CollectionRequestStatus,
    fallbackField: string
): Record<string, unknown> => ({
    $ifNull: [
        {
            $arrayElemAt: [
                {
                    $map: {
                        input: {
                            $filter: {
                                input: { $ifNull: ["$timeline", []] },
                                as: "entry",
                                cond: {
                                    $eq: ["$$entry.status", status],
                                },
                            },
                        },
                        as: "entry",
                        in: "$$entry.createdAt",
                    },
                },
                -1,
            ],
        },
        fallbackField,
    ],
});

const monthBucketExpression = (
    dateExpression: unknown
): Record<string, unknown> => ({
    $dateToString: {
        format: "%Y-%m",
        date: dateExpression,
        timezone: DASHBOARD_TIMEZONE,
    },
});

// ---------------------------------------------------------------------------
// Recycling records
// ---------------------------------------------------------------------------
// Only PROCESSED records count as completed recycling. Weights fall back to
// the item rows for legacy documents saved before the totals were stored.

interface RecyclingMonthlyTotals {
    recycled: number;
    nonRecycled: number;
}

interface RecyclingCenterRow {
    _id: Types.ObjectId | null;
    centerName: string | null;
    totalRequests: number;
    totalWeight: number;
    recyclableWeight: number;
    nonRecyclableWeight: number;
}

interface RecyclingTotals {
    totalRecycled: number;
    totalNonRecycled: number;
    monthly: Map<string, RecyclingMonthlyTotals>;
    centerPerformance: RecyclingCenterPerformancePoint[];
}

const itemWeightFallback = (field: string): Record<string, unknown> => ({
    $sum: {
        $map: {
            input: { $ifNull: ["$items", []] },
            as: "item",
            in: { $ifNull: [`$$item.${field}`, 0] },
        },
    },
});

const aggregateRecyclingRecords = async (): Promise<RecyclingTotals> => {
    const result: RecyclingTotals = {
        totalRecycled: 0,
        totalNonRecycled: 0,
        monthly: new Map<string, RecyclingMonthlyTotals>(),
        centerPerformance: [],
    };

    const [facet] = await RecyclingRecordModel.aggregate<{
        totals: Array<{ recycled: number; nonRecycled: number }>;
        monthly: Array<{
            _id: string | null;
            recycled: number;
            nonRecycled: number;
        }>;
        centers: RecyclingCenterRow[];
    }>([
        { $match: { processingStatus: "PROCESSED" } },
        // Oldest first so the center group keeps the earliest recorded name
        // snapshot. A later rename can never rewrite that historical name.
        { $sort: { processedAt: 1, createdAt: 1, _id: 1 } },
        {
            $project: {
                month: monthBucketExpression({
                    $ifNull: ["$processedAt", "$createdAt"],
                }),
                recyclingCenterId: {
                    $ifNull: ["$recyclingCenterId", null],
                },
                recyclingCenterName: {
                    $ifNull: ["$recyclingCenterName", null],
                },
                recycledWeight: {
                    $ifNull: [
                        "$recycledWeight",
                        itemWeightFallback("recyclableWeight"),
                    ],
                },
                nonRecycledWeight: {
                    $ifNull: [
                        "$nonRecycledWeight",
                        itemWeightFallback("nonRecyclableWeight"),
                    ],
                },
                totalActualWeight: {
                    $ifNull: [
                        "$totalActualWeight",
                        itemWeightFallback("actualWeight"),
                    ],
                },
            },
        },
        {
            $facet: {
                totals: [
                    {
                        $group: {
                            _id: null,
                            recycled: { $sum: "$recycledWeight" },
                            nonRecycled: { $sum: "$nonRecycledWeight" },
                        },
                    },
                ],
                monthly: [
                    {
                        $group: {
                            _id: "$month",
                            recycled: { $sum: "$recycledWeight" },
                            nonRecycled: {
                                $sum: "$nonRecycledWeight",
                            },
                        },
                    },
                ],
                // One row per center, including a null bucket for records
                // saved without a center. The name comes from the record
                // snapshot (earliest kept by the sort above), never from the
                // current center document.
                centers: [
                    {
                        $group: {
                            _id: "$recyclingCenterId",
                            centerName: {
                                $first: "$recyclingCenterName",
                            },
                            totalRequests: { $sum: 1 },
                            totalWeight: {
                                $sum: "$totalActualWeight",
                            },
                            recyclableWeight: {
                                $sum: "$recycledWeight",
                            },
                            nonRecyclableWeight: {
                                $sum: "$nonRecycledWeight",
                            },
                        },
                    },
                ],
            },
        },
    ]);

    const totals = facet?.totals[0];

    result.totalRecycled = roundAmount(totals?.recycled ?? 0);
    result.totalNonRecycled = roundAmount(totals?.nonRecycled ?? 0);

    for (const point of facet?.monthly ?? []) {
        if (!point._id) {
            continue;
        }

        result.monthly.set(point._id, {
            recycled: roundAmount(point.recycled),
            nonRecycled: roundAmount(point.nonRecycled),
        });
    }

    const centerRows = facet?.centers ?? [];

    const centerIds = centerRows
        .map((row) => row._id)
        .filter((id): id is Types.ObjectId => Boolean(id));

    const centerDocuments =
        centerIds.length > 0
            ? await RecyclingCenterModel.find({
                  _id: { $in: centerIds },
              })
                  .select("name isActive")
                  .lean<RecyclingCenter[]>()
            : [];

    const centersById = new Map(
        centerDocuments.map((center) => [
            center._id.toString(),
            center,
        ])
    );

    result.centerPerformance = centerRows
        .map((row) => {
            const centerId = row._id ? row._id.toString() : null;
            const center = centerId
                ? centersById.get(centerId)
                : undefined;

            return {
                centerId,
                // Historical snapshot first; the live center document is
                // only a fallback for records saved without a name.
                centerName: centerId
                    ? (row.centerName ??
                      center?.name ??
                      "Unknown center")
                    : "Unassigned center",
                isActive: centerId
                    ? (center?.isActive ?? false)
                    : null,
                totalRequests: row.totalRequests,
                totalWeight: roundAmount(row.totalWeight),
                recyclableWeight: roundAmount(
                    row.recyclableWeight
                ),
                nonRecyclableWeight: roundAmount(
                    row.nonRecyclableWeight
                ),
            };
        })
        .sort(
            (first, second) =>
                second.totalWeight - first.totalWeight ||
                first.centerName.localeCompare(second.centerName)
        );

    return result;
};

// ---------------------------------------------------------------------------
// Summary cards
// ---------------------------------------------------------------------------
interface RequestSummaryFacet {
    counts: Array<{
        total: number;
        pending: number;
        scheduled: number;
        completed: number;
    }>;
    collectedWaste: Array<{ total: number }>;
    revenue: Array<{ total: number }>;
}

export const getAdminDashboardSummary =
    async (): Promise<AdminDashboardSummary> => {
        const [requestFacet, userFacet, recycling] = await Promise.all([
            CollectionRequestModel.aggregate<RequestSummaryFacet>([
                {
                    $facet: {
                        counts: [
                            {
                                $group: {
                                    _id: null,
                                    total: { $sum: 1 },
                                    pending: {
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
                                    scheduled: {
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
                                    completed: {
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
                                },
                            },
                        ],
                        collectedWaste: [
                            {
                                $match: {
                                    status: { $in: COLLECTED_STATUSES },
                                },
                            },
                            { $unwind: "$items" },
                            {
                                $group: {
                                    _id: null,
                                    total: {
                                        $sum: {
                                            $ifNull: [
                                                "$items.actualWeight",
                                                0,
                                            ],
                                        },
                                    },
                                },
                            },
                        ],
                        revenue: [
                            {
                                $match: {
                                    paymentStatus: "PAID",
                                    status: {
                                        $nin: REVENUE_EXCLUDED_STATUSES,
                                    },
                                },
                            },
                            {
                                $group: {
                                    _id: null,
                                    // One request can only contribute once,
                                    // even if it has several payment attempts.
                                    total: {
                                        $sum: {
                                            $ifNull: [
                                                "$finalFee",
                                                "$estimatedFee",
                                            ],
                                        },
                                    },
                                },
                            },
                        ],
                    },
                },
            ]),

            OperatorUserModel.aggregate<{
                customers: Array<{ count: number }>;
                operators: Array<{ count: number }>;
            }>([
                {
                    $facet: {
                        customers: [
                            { $match: { role: "customer" } },
                            { $count: "count" },
                        ],
                        operators: [
                            { $match: { role: "operator" } },
                            { $count: "count" },
                        ],
                    },
                },
            ]),

            aggregateRecyclingRecords(),
        ]);

        const counts = requestFacet[0]?.counts[0];
        const users = userFacet[0];

        return {
            totalCustomers: users?.customers[0]?.count ?? 0,
            totalOperators: users?.operators[0]?.count ?? 0,
            totalCollectionRequests: counts?.total ?? 0,
            pendingRequests: counts?.pending ?? 0,
            scheduledPickups: counts?.scheduled ?? 0,
            completedRequests: counts?.completed ?? 0,
            totalWasteCollected: roundAmount(
                requestFacet[0]?.collectedWaste[0]?.total ?? 0
            ),
            totalRecycledWaste: recycling.totalRecycled,
            totalNonRecycledWaste: recycling.totalNonRecycled,
            totalRevenue: roundAmount(
                requestFacet[0]?.revenue[0]?.total ?? 0
            ),
        };
    };

// ---------------------------------------------------------------------------
// Charts
// ---------------------------------------------------------------------------
export const getAdminDashboardCharts = async (
    months: number
): Promise<AdminDashboardCharts> => {
    const { monthKeys, rangeStart, rangeEnd } = getMonthRange(months);

    const [
        monthlyRequestsRaw,
        monthlyRevenueRaw,
        categoryRaw,
        statusRaw,
        monthlyCollectedRaw,
        areaWiseRaw,
        recycling,
    ] = await Promise.all([
        CollectionRequestModel.aggregate<{ _id: string; count: number }>([
            {
                $match: {
                    createdAt: { $gte: rangeStart, $lte: rangeEnd },
                },
            },
            {
                $group: {
                    _id: monthBucketExpression("$createdAt"),
                    count: { $sum: 1 },
                },
            },
        ]),

        CollectionRequestModel.aggregate<{
            _id: string;
            revenue: number;
        }>([
            {
                $match: {
                    paymentStatus: "PAID",
                    status: { $nin: REVENUE_EXCLUDED_STATUSES },
                },
            },
            {
                $addFields: {
                    paymentDate: timelineEventDateExpression(
                        "PAID",
                        "$updatedAt"
                    ),
                },
            },
            {
                $match: {
                    paymentDate: { $gte: rangeStart, $lte: rangeEnd },
                },
            },
            {
                $group: {
                    _id: monthBucketExpression("$paymentDate"),
                    revenue: {
                        $sum: {
                            $ifNull: ["$finalFee", "$estimatedFee"],
                        },
                    },
                },
            },
        ]),

        CollectionRequestModel.aggregate<{
            _id: string;
            weight: number;
        }>([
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
                    // Historical snapshot name, not the live category
                    _id: "$items.name",
                    weight: { $sum: "$items.actualWeight" },
                },
            },
            { $match: { weight: { $gt: 0 } } },
            { $sort: { weight: -1, _id: 1 } },
        ]),

        CollectionRequestModel.aggregate<{
            _id: CollectionRequestStatus;
            count: number;
        }>([
            { $group: { _id: "$status", count: { $sum: 1 } } },
            { $sort: { count: -1, _id: 1 } },
        ]),

        CollectionRequestModel.aggregate<{
            _id: string;
            total: number;
        }>([
            {
                $match: {
                    status: { $in: COLLECTED_STATUSES },
                },
            },
            {
                $addFields: {
                    collectionDate: timelineEventDateExpression(
                        "COLLECTED",
                        "$updatedAt"
                    ),
                },
            },
            {
                $match: {
                    collectionDate: {
                        $gte: rangeStart,
                        $lte: rangeEnd,
                    },
                },
            },
            { $unwind: "$items" },
            {
                $group: {
                    _id: monthBucketExpression("$collectionDate"),
                    total: {
                        $sum: { $ifNull: ["$items.actualWeight", 0] },
                    },
                },
            },
        ]),

        // Area-wise collected weight. The area id snapshot is part of the
        // grouping key, and the request's own snapshot name/city is kept in
        // that key as well: a later area rename creates a new historical row
        // instead of rewriting the name of older collected requests. Each
        // request is summed once (no $unwind), so no request can be double
        // counted.
        CollectionRequestModel.aggregate<{
            _id: {
                areaId: Types.ObjectId | string | null;
                areaName: string;
                city: string;
            };
            requests: number;
            weight: number;
        }>([
            {
                $match: {
                    status: { $in: COLLECTED_STATUSES },
                },
            },
            {
                $addFields: {
                    collectionDate: timelineEventDateExpression(
                        "COLLECTED",
                        "$updatedAt"
                    ),
                },
            },
            {
                $match: {
                    collectionDate: {
                        $gte: rangeStart,
                        $lte: rangeEnd,
                    },
                },
            },
            {
                $addFields: {
                    areaId: {
                        $ifNull: ["$serviceAreaSnapshot.areaId", null],
                    },
                    areaName: {
                        $ifNull: [
                            "$serviceAreaSnapshot.name",
                            "Unknown area",
                        ],
                    },
                    areaCity: {
                        $ifNull: ["$serviceAreaSnapshot.city", ""],
                    },
                    requestWeight: {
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
                },
            },
            // One row per area id and historical snapshot name.
            {
                $group: {
                    _id: {
                        areaId: "$areaId",
                        areaName: "$areaName",
                        city: "$areaCity",
                    },
                    requests: { $sum: 1 },
                    weight: { $sum: "$requestWeight" },
                },
            },
            { $sort: { weight: -1, "_id.areaName": 1 } },
        ]),

        aggregateRecyclingRecords(),
    ]);

    const monthlyRequestsMap = new Map(
        monthlyRequestsRaw
            .filter((point) => Boolean(point._id))
            .map((point) => [point._id, point.count])
    );

    const monthlyRevenueMap = new Map(
        monthlyRevenueRaw
            .filter((point) => Boolean(point._id))
            .map((point) => [point._id, point.revenue])
    );

    const monthlyCollectedMap = new Map(
        monthlyCollectedRaw
            .filter((point) => Boolean(point._id))
            .map((point) => [point._id, point.total])
    );

    const monthlyCollectionRequests: MonthlyCollectionRequestsPoint[] =
        monthlyRequestsMap.size === 0
            ? []
            : monthKeys.map((monthKey) => ({
                  month: formatMonthLabel(monthKey),
                  requests: monthlyRequestsMap.get(monthKey) ?? 0,
              }));

    const monthlyRevenue: MonthlyRevenuePoint[] =
        monthlyRevenueMap.size === 0
            ? []
            : monthKeys.map((monthKey) => ({
                  month: formatMonthLabel(monthKey),
                  revenue: roundAmount(
                      monthlyRevenueMap.get(monthKey) ?? 0
                  ),
              }));

    const wasteCategoryDistribution: WasteCategoryDistributionPoint[] =
        categoryRaw.map((point) => ({
            category: point._id,
            weight: roundAmount(point.weight),
        }));

    const hasRecyclingOrCollectionData =
        monthlyCollectedMap.size > 0 || recycling.monthly.size > 0;

    const recyclingComparison: RecyclingComparisonPoint[] =
        hasRecyclingOrCollectionData
            ? monthKeys.map((monthKey) => {
                  const monthlyRecycling =
                      recycling.monthly.get(monthKey);

                  return {
                      month: formatMonthLabel(monthKey),
                      collected: roundAmount(
                          monthlyCollectedMap.get(monthKey) ?? 0
                      ),
                      recycled: roundAmount(
                          monthlyRecycling?.recycled ?? 0
                      ),
                      nonRecycled: roundAmount(
                          monthlyRecycling?.nonRecycled ?? 0
                      ),
                  };
              })
            : [];

    const areaWiseCollection: AreaWiseCollectionPoint[] =
        areaWiseRaw.map((point) => ({
            areaId:
                point._id.areaId === null
                    ? null
                    : String(point._id.areaId),
            areaName: point._id.areaName,
            city: point._id.city,
            requests: point.requests,
            weight: roundAmount(point.weight),
        }));

    const requestStatusDistribution: RequestStatusDistributionPoint[] =
        statusRaw
            .filter((point) =>
                COLLECTION_REQUEST_STATUSES.includes(point._id)
            )
            .map((point) => ({
                status: point._id,
                count: point.count,
            }));

    return {
        range: {
            months,
            from: rangeStart.toISOString(),
            to: rangeEnd.toISOString(),
            timezone: DASHBOARD_TIMEZONE,
        },
        monthlyCollectionRequests,
        monthlyRevenue,
        wasteCategoryDistribution,
        recyclingComparison,
        areaWiseCollection,
        recyclingCenterPerformance: recycling.centerPerformance,
        requestStatusDistribution,
    };
};
