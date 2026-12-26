export const AI_CHAT_ROLES = ["user", "assistant"] as const;

export type AiChatRole = (typeof AI_CHAT_ROLES)[number];

export interface AiChatMessage {
    role: AiChatRole;
    content: string;
}

export interface AiChatResult {
    reply: string;
}
