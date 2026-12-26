import type {
    RequestStatusDistributionPoint,
    WasteCategoryDistributionPoint,
} from "./dashboard.js";

export interface OperatorDashboardMetrics {
    totalAssignedRequests: number;
    newAssignedRequests: number;
    scheduledPickups: number;
    collectedRequests: number;
    completedRequests: number;
    totalCollectedWasteWeight: number;
}

export interface OperatorDashboardData {
    metrics: OperatorDashboardMetrics;
    requestStatusDistribution: RequestStatusDistributionPoint[];
    wasteCategoryDistribution: WasteCategoryDistributionPoint[];
}
