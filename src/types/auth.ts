export type UserRole = "admin" | "operator" | "customer";

export interface AuthenticatedUser {
    id: string;
    role: UserRole;
}