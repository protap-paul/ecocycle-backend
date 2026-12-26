import { z } from "zod";

export const dashboardChartsQuerySchema = z.object({
    months: z.coerce
        .number()
        .int()
        .min(1)
        .max(24)
        .optional()
        .default(12),
});

export type DashboardChartsQuery = z.infer<
    typeof dashboardChartsQuerySchema
>;
