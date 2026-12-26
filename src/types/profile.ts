import type { UserRole } from "./auth.js";

// Safe authenticated-user profile. Email and role are read-only here.
export interface UserProfile {
    id: string;
    name: string;
    email: string;
    phoneNumber: string;
    role: UserRole;
    image: string | null;
    isActive: boolean;
}
