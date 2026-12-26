import { z } from "zod";

// Strict: email, role and image are rejected. Image changes go through the
// authenticated upload endpoint.
export const updateProfileSchema = z
    .object({
        name: z
            .string()
            .trim()
            .min(2, "Name must be at least 2 characters.")
            .max(100, "Name cannot exceed 100 characters.")
            .optional(),

        phoneNumber: z
            .string()
            .trim()
            .min(6, "Phone number must be at least 6 characters.")
            .max(20, "Phone number cannot exceed 20 characters.")
            .optional(),
    })
    .strict()
    .refine((data) => Object.keys(data).length > 0, {
        message: "At least one profile field must be provided.",
    });

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
