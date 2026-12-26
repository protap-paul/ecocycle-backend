import { z } from "zod";

export const createWasteCategorySchema = z.object({
    name: z
        .string()
        .trim()
        .min(2, "Category name must be at least 2 characters")
        .max(50, "Category name cannot exceed 50 characters"),

    description: z
        .string()
        .trim()
        .min(10, "Description must be at least 10 characters")
        .max(500, "Description cannot exceed 500 characters"),

    image: z
        .url("Please provide a valid category image URL"),

    acceptedWaste: z
        .array(
            z.string()
                .trim()
                .min(2, "Each accepted waste item must be at least 2 characters")
                .max(100, "Each accepted waste item cannot exceed 100 characters")
        )
        .min(1, "At least one accepted waste item is required")
        .max(20, "Cannot add more than 20 accepted waste items"),

    pricePerKg: z
        .number()
        .finite("Price must be a valid number")
        .min(0, "Price cannot be negative"),

    isActive: z.boolean().default(true),
});

export const updateWasteCategorySchema =
    createWasteCategorySchema
        .omit({
            isActive: true,
        })
        .partial()
        .refine(
            (data) => Object.keys(data).length > 0,
            {
                message: "At least one field must be provided for update.",
            }
        );