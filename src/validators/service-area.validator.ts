import { z } from "zod";

const areaNameSchema = z
    .string()
    .trim()
    .min(2, "Area name must be at least 2 characters.")
    .max(100, "Area name cannot exceed 100 characters.");

const citySchema = z
    .string()
    .trim()
    .min(2, "City or district must be at least 2 characters.")
    .max(100, "City or district cannot exceed 100 characters.");

const descriptionSchema = z
    .string()
    .trim()
    .min(10, "Description must be at least 10 characters.")
    .max(500, "Description cannot exceed 500 characters.");

export const createServiceAreaSchema = z.object({
    name: areaNameSchema,
    city: citySchema,
    description: descriptionSchema,
});

export const updateServiceAreaSchema = z
    .object({
        name: areaNameSchema.optional(),
        city: citySchema.optional(),
        description: descriptionSchema.optional(),
    })
    .refine((data) => Object.keys(data).length > 0, {
        message: "At least one field must be provided for update.",
    });

export const updateServiceAreaStatusSchema = z.object({
    isActive: z.boolean({
        message: "isActive must be a boolean value.",
    }),
});

export const listServiceAreasQuerySchema = z.object({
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
        .enum(["createdAt", "name", "city"])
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
