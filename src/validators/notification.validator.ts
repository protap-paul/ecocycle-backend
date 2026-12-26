import { z } from "zod";

export const listNotificationsQuerySchema = z.object({
    // Kept for backward compatibility with the first notification client.
    unreadOnly: z
        .enum(["true", "false"])
        .optional()
        .default("false")
        .transform((value) => value === "true"),

    // Preferred filter used by the shared notification UI.
    status: z
        .enum(["all", "unread", "read"])
        .optional()
        .default("all"),

    page: z.coerce
        .number()
        .int()
        .min(1)
        .optional()
        .default(1),

    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(100)
        .optional()
        .default(20),
});

export type ListNotificationsQuery = z.infer<
    typeof listNotificationsQuerySchema
>;
