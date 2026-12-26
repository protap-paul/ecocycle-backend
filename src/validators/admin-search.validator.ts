import { z } from "zod";

export const adminGlobalSearchQuerySchema = z.object({
    q: z
        .string()
        .trim()
        .min(2, "Search query must be at least 2 characters.")
        .max(100, "Search query cannot exceed 100 characters."),

    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(10)
        .optional()
        .default(5),
});

export type AdminGlobalSearchQuery = z.infer<
    typeof adminGlobalSearchQuerySchema
>;
