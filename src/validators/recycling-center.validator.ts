import { z } from "zod";

const centerNameSchema = z
    .string()
    .trim()
    .min(2, "Center name must be at least 2 characters.")
    .max(120, "Center name cannot exceed 120 characters.");

const centerAddressSchema = z
    .string()
    .trim()
    .min(5, "Center address must be at least 5 characters.")
    .max(300, "Center address cannot exceed 300 characters.");

export const createRecyclingCenterSchema = z
    .object({
        name: centerNameSchema,
        address: centerAddressSchema,
    })
    .strict();

export const updateRecyclingCenterSchema = z
    .object({
        name: centerNameSchema.optional(),
        address: centerAddressSchema.optional(),
    })
    .strict()
    .refine((data) => Object.keys(data).length > 0, {
        message: "At least one field must be provided for update.",
    });

export const updateRecyclingCenterStatusSchema = z
    .object({
        isActive: z.boolean({
            message: "isActive must be a boolean value.",
        }),
    })
    .strict();

export const listRecyclingCentersQuerySchema = z.object({
    search: z
        .string()
        .trim()
        .max(100, "Search query is too long.")
        .optional()
        .default(""),

    status: z
        .enum(["all", "active", "inactive"])
        .optional()
        .default("all"),

    sortBy: z
        .enum(["createdAt", "name"])
        .optional()
        .default("createdAt"),

    sortOrder: z
        .enum(["asc", "desc"])
        .optional()
        .default("desc"),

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
        .max(50)
        .optional()
        .default(10),
});
