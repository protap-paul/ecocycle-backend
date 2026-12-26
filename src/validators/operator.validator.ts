import { z } from "zod";

const nameSchema = z
    .string()
    .trim()
    .min(2, "Full name must be at least 2 characters.")
    .max(100, "Full name cannot exceed 100 characters.");

const emailSchema = z
    .string()
    .trim()
    .toLowerCase()
    .max(254, "Email address is too long.")
    .email("Please provide a valid email address.");

const phoneNumberSchema = z
    .string()
    .trim()
    .min(6, "Phone number is too short.")
    .max(20, "Phone number cannot exceed 20 characters.")
    .regex(
        /^\+?[0-9][0-9\s()-]*$/,
        "Phone number can only contain digits, spaces, dashes, parentheses, and an optional leading +."
    )
    .refine((value) => {
        const digits = value.replace(/\D/g, "");

        return digits.length >= 10 && digits.length <= 15;
    }, "Phone number must contain between 10 and 15 digits.");

const temporaryPasswordSchema = z
    .string()
    .min(8, "Temporary password must be at least 8 characters.")
    .max(128, "Temporary password cannot exceed 128 characters.")
    .regex(
        /[A-Za-z]/,
        "Temporary password must contain at least one letter."
    )
    .regex(/[0-9]/, "Temporary password must contain at least one number.");

export const createOperatorSchema = z.object({
    name: nameSchema,
    email: emailSchema,
    phoneNumber: phoneNumberSchema,
    temporaryPassword: temporaryPasswordSchema,
});

export const updateOperatorSchema = z
    .object({
        name: nameSchema.optional(),
        phoneNumber: phoneNumberSchema.optional(),
    })
    .refine((data) => Object.keys(data).length > 0, {
        message: "At least one field must be provided for update.",
    });

export const updateOperatorStatusSchema = z.object({
    isActive: z.boolean({
        message: "isActive must be a boolean value.",
    }),
});

export const listOperatorsQuerySchema = z.object({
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
        .enum(["createdAt", "name", "email"])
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
