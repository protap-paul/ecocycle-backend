import { z } from "zod";

export const passwordChangeBodySchema = z
    .object({
        currentPassword: z.string().min(8).max(128),
        newPassword: z.string().min(8).max(128),
    })
    .strict()
    .refine(
        (body) => body.currentPassword !== body.newPassword,
        "New password must differ from the current password."
    );

export type PasswordChangeBody = z.infer<
    typeof passwordChangeBodySchema
>;
