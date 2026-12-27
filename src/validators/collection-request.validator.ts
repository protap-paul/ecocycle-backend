import { z } from "zod";

import {
    PICKUP_TIME_SLOTS,
    REQUEST_PAYMENT_FILTERS,
    REQUEST_SORT_FIELDS,
    REQUEST_STATUS_FILTERS,
} from "../types/collection-request.js";

export const listCollectionRequestsQuerySchema = z.object({
    search: z
        .string()
        .trim()
        .max(100, "Search query is too long.")
        .optional()
        .default(""),

    status: z.enum(REQUEST_STATUS_FILTERS).optional().default("all"),

    paymentStatus: z
        .enum(REQUEST_PAYMENT_FILTERS)
        .optional()
        .default("all"),

    sortBy: z.enum(REQUEST_SORT_FIELDS).optional().default("createdAt"),

    sortOrder: z.enum(["asc", "desc"]).optional().default("desc"),

    page: z.coerce.number().int().min(1).optional().default(1),

    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(50)
        .optional()
        .default(10),
});

export type ListCollectionRequestsQuery = z.infer<
    typeof listCollectionRequestsQuerySchema
>;

const objectIdSchema = z
    .string()
    .trim()
    .regex(
        /^[a-fA-F0-9]{24}$/,
        "A valid MongoDB ObjectId is required."
    );

// Strict: clients can only send assignment fields, never a status or
// arbitrary update fields.
export const approveCollectionRequestSchema = z
    .object({
        operatorId: objectIdSchema,

        note: z
            .string()
            .trim()
            .max(500, "Approval note cannot exceed 500 characters.")
            .optional(),
    })
    .strict();

export type ApproveCollectionRequestInput = z.infer<
    typeof approveCollectionRequestSchema
>;

export const reassignCollectionRequestSchema = z
    .object({
        operatorId: objectIdSchema,

        reason: z
            .string()
            .trim()
            .max(500, "Reassignment reason cannot exceed 500 characters.")
            .optional(),
    })
    .strict();

export type ReassignCollectionRequestInput = z.infer<
    typeof reassignCollectionRequestSchema
>;

// Strict: a rejection only accepts a reason. Status values sent by the
// client are rejected instead of being silently applied.
export const rejectCollectionRequestSchema = z
    .object({
        reason: z
            .string()
            .trim()
            .min(5, "Rejection reason must be at least 5 characters.")
            .max(500, "Rejection reason cannot exceed 500 characters."),
    })
    .strict();

export type RejectCollectionRequestInput = z.infer<
    typeof rejectCollectionRequestSchema
>;

// Admin cancellation accepts an optional reason; no client-controlled status.
export const cancelCollectionRequestSchema = z
    .object({
        reason: z
            .string()
            .trim()
            .min(5, "Cancellation reason must be at least 5 characters.")
            .max(500, "Cancellation reason cannot exceed 500 characters.")
            .optional(),
    })
    .strict();

export type CancelCollectionRequestInput = z.infer<
    typeof cancelCollectionRequestSchema
>;

const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;

// Start of the current day in the platform's Asia/Dhaka timezone.
export const startOfTodayDhaka = (): Date => {
    const dhakaNow = new Date(Date.now() + DHAKA_OFFSET_MS);

    return new Date(
        Date.UTC(
            dhakaNow.getUTCFullYear(),
            dhakaNow.getUTCMonth(),
            dhakaNow.getUTCDate()
        ) - DHAKA_OFFSET_MS
    );
};

const createCollectionRequestItemSchema = z
    .object({
        categoryId: objectIdSchema,

        estimatedWeight: z
            .number("Estimated weight must be a number.")
            .finite("Estimated weight must be a valid number.")
            .positive("Estimated weight must be greater than 0."),

        description: z
            .string()
            .trim()
            .max(500, "Item description cannot exceed 500 characters.")
            .optional(),

        wasteImage: z
            .string()
            .trim()
            .url("Please provide a valid waste image URL.")
            .max(1000, "Waste image URL is too long.")
            .refine(
                (value) => /^https?:\/\//i.test(value),
                "Waste image must be an http(s) URL."
            )
            .optional(),
    })
    .strict();

// Strict customer submission: identity, status, payment and prices are
// never accepted from the client.
export const createCollectionRequestSchema = z
    .object({
        items: z
            .array(createCollectionRequestItemSchema)
            .min(1, "Select at least one waste category.")
            .max(20, "A request can contain at most 20 waste categories.")
            .superRefine((items, context) => {
                const seen = new Set<string>();

                items.forEach((item, index) => {
                    if (seen.has(item.categoryId)) {
                        context.addIssue({
                            code: "custom",
                            message:
                                "Each waste category can only be selected once.",
                            path: [index, "categoryId"],
                        });
                    }

                    seen.add(item.categoryId);
                });
            }),

        serviceAreaId: objectIdSchema,

        pickupAddress: z
            .string()
            .trim()
            .min(10, "Pickup address must be at least 10 characters.")
            .max(300, "Pickup address cannot exceed 300 characters."),

        preferredPickupDate: z.coerce
            .date()
            .refine(
                (date) => date.getTime() >= startOfTodayDhaka().getTime(),
                "Preferred pickup date cannot be in the past."
            ),

        preferredPickupTime: z.enum(PICKUP_TIME_SLOTS),

        pickupInstructions: z
            .string()
            .trim()
            .max(500, "Additional instructions cannot exceed 500 characters.")
            .optional(),

        // Optional idempotency key generated by the customer form.
        submissionKey: z.uuid("Invalid submission key.").optional(),
    })
    .strict();

export type CreateCollectionRequestInput = z.infer<
    typeof createCollectionRequestSchema
>;

// Customer list: only their own request number search, status and date sort.
export const listCustomerCollectionRequestsQuerySchema = z.object({
    search: z
        .string()
        .trim()
        .max(30, "Search query is too long.")
        .optional()
        .default(""),

    status: z.enum(REQUEST_STATUS_FILTERS).optional().default("all"),

    sortOrder: z.enum(["asc", "desc"]).optional().default("desc"),

    page: z.coerce.number().int().min(1).optional().default(1),

    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(50)
        .optional()
        .default(10),
});

export type ListCustomerCollectionRequestsQuery = z.infer<
    typeof listCustomerCollectionRequestsQuerySchema
>;

// Operator Assigned Requests list: search by request number or customer
// name, status filter, date sort and bounded pagination. The Operator id is
// never part of this schema: it comes exclusively from the verified JWT.
export const listOperatorAssignedRequestsQuerySchema = z.object({
    search: z
        .string()
        .trim()
        .max(100, "Search query is too long.")
        .optional()
        .default(""),

    status: z.enum(REQUEST_STATUS_FILTERS).optional().default("all"),

    // "newest"/"oldest" are the Operator-facing names; "asc"/"desc" keep
    // the existing collection request list convention working too.
    sortOrder: z
        .enum(["newest", "oldest", "asc", "desc"])
        .optional()
        .default("newest"),

    page: z.coerce.number().int().min(1).optional().default(1),

    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(50)
        .optional()
        .default(10),
});

export type ListOperatorAssignedRequestsQuery = z.infer<
    typeof listOperatorAssignedRequestsQuerySchema
>;

// Operator scheduling body. Strict: identity, status, payment and fee
// fields are rejected instead of silently ignored.
export const scheduleCollectionRequestSchema = z
    .object({
        scheduledPickupDate: z.iso
            .date(
                "Scheduled pickup date must be a valid date in YYYY-MM-DD format."
            )
            .transform((value) => new Date(`${value}T00:00:00.000Z`))
            .refine(
                (date) =>
                    date.getTime() >= startOfTodayDhaka().getTime(),
                "Scheduled pickup date cannot be in the past."
            ),

        scheduledPickupTime: z.enum(PICKUP_TIME_SLOTS),

        note: z
            .string()
            .trim()
            .max(300, "Scheduling note cannot exceed 300 characters.")
            .optional(),
    })
    .strict();

export type ScheduleCollectionRequestInput = z.infer<
    typeof scheduleCollectionRequestSchema
>;

const collectedItemSchema = z
    .object({
        categoryId: objectIdSchema,

        actualWeight: z
            .number("Actual weight must be a number.")
            .finite("Actual weight must be a valid number.")
            .min(0, "Actual weight cannot be negative."),
    })
    .strict();

// Operator collection body. Strict: fees, statuses, prices and identity are
// rejected instead of silently ignored; the backend owns the final fee.
export const collectCollectionRequestSchema = z
    .object({
        items: z
            .array(collectedItemSchema)
            .min(1, "At least one waste category weight is required.")
            .max(20, "A request can contain at most 20 waste categories.")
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

        collectionProofUrl: z
            .string()
            .trim()
            .max(1000, "Collection proof URL is too long.")
            .url("Please provide a valid collection proof URL.")
            .refine(
                (value) => /^https?:\/\//i.test(value),
                "Collection proof URL must be an http(s) URL."
            )
            .optional(),

        collectionNotes: z
            .string()
            .trim()
            .max(1000, "Collection notes cannot exceed 1000 characters.")
            .optional(),
    })
    .strict();

export type CollectCollectionRequestInput = z.infer<
    typeof collectCollectionRequestSchema
>;
