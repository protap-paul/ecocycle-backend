import { z } from "zod";

export const MAX_AI_MESSAGES = 20;
export const MAX_AI_MESSAGE_LENGTH = 2000;
export const MAX_AI_TOTAL_CHARACTERS = 12_000;

const aiMessageSchema = z
    .object({
        role: z.enum(["user", "assistant"]),
        content: z
            .string()
            .trim()
            .min(1, "Message cannot be empty.")
            .max(
                MAX_AI_MESSAGE_LENGTH,
                `Each message must be at most ${MAX_AI_MESSAGE_LENGTH} characters.`
            ),
    })
    .strict();

// Strict: no system role or extra fields can be injected by the client.
export const aiChatRequestSchema = z
    .object({
        messages: z
            .array(aiMessageSchema)
            .min(1, "At least one message is required.")
            .max(
                MAX_AI_MESSAGES,
                `At most ${MAX_AI_MESSAGES} messages are allowed.`
            )
            .superRefine((messages, context) => {
                const lastMessage = messages[messages.length - 1];

                if (!lastMessage || lastMessage.role !== "user") {
                    context.addIssue({
                        code: "custom",
                        message: "The last message must be from the user.",
                        path: ["messages"],
                    });
                }

                const totalCharacters = messages.reduce(
                    (total, message) => total + message.content.length,
                    0
                );

                if (totalCharacters > MAX_AI_TOTAL_CHARACTERS) {
                    context.addIssue({
                        code: "custom",
                        message:
                            "Conversation is too long. Please start a new chat.",
                        path: ["messages"],
                    });
                }
            }),
    })
    .strict();

export type AiChatRequestInput = z.infer<typeof aiChatRequestSchema>;
