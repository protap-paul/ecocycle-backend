import { z } from "zod";

import { RECYCLING_QUEUE_STAGES } from "../types/recycling.js";

const objectIdSchema = z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F]{24}$/, "Invalid MongoDB ObjectId.");

const weightSchema = z
    .number("Weight must be a number.")
    .finite("Weight must be a valid number.")
    .min(0, "Weight cannot be negative.")
    .refine(
        (value) =>
            Math.abs(value * 100 - Math.round(value * 100)) < 1e-6,
        "Weight can have at most two decimal places."
    );

const recyclingItemSchema = z
    .object({
        categoryId: objectIdSchema,
        recyclableWeight: weightSchema,
        nonRecyclableWeight: weightSchema,
    })
    .strict();

// Strict body: actual weights, identities, statuses, totals and payment
// fields are rejected instead of silently ignored.
export const saveRecyclingRecordSchema = z
    .object({
        items: z
            .array(recyclingItemSchema)
            .min(1, "At least one waste category is required.")
            .max(
                20,
                "A request can contain at most 20 waste categories."
            )
            .superRefine((items, context) => {
                const seen = new Set<string>();

                items.forEach((item, index) => {
                    if (seen.has(item.categoryId)) {
                        context.addIssue({
                            code: "custom",
                            message:
                                "Each waste category can only be submitted once.",
                            path: [index, "categoryId"],
                        });
                    }

                    seen.add(item.categoryId);
                });
            }),

        notes: z
            .string()
            .trim()
            .max(
                1000,
                "Recycling notes cannot exceed 1000 characters."
            )
            .optional(),

        // Optional active center. null explicitly clears a saved selection;
        // omitting the field preserves the existing one.
        recyclingCenterId: objectIdSchema.nullable().optional(),
    })
    .strict();

export type SaveRecyclingRecordInput = z.infer<
    typeof saveRecyclingRecordSchema
>;

export const listOperatorRecyclingQuerySchema = z.object({
    stage: z.enum(RECYCLING_QUEUE_STAGES).optional().default("all"),
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(50)
        .optional()
        .default(10),
});

export type ListOperatorRecyclingQuery = z.infer<
    typeof listOperatorRecyclingQuerySchema
>;
