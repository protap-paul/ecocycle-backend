import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import type { Filter } from "mongodb";
import { jwt } from "better-auth/plugins";
import { APIError, createAuthMiddleware } from "better-auth/api";

import {
    authDatabase,
    authMongoClient,
} from "../config/auth-database.js";
import { resolveGoogleProvider } from "./google-oauth.js";

// Safely read the email field from an untyped request body
const getEmailFromBody = (body: unknown): string | null => {
    if (
        typeof body !== "object" ||
        body === null ||
        !("email" in body)
    ) {
        return null;
    }

    const email = (body as { email?: unknown }).email;

    return typeof email === "string"
        ? email.trim().toLowerCase()
        : null;
};

const authSecret = process.env.BETTER_AUTH_SECRET;
const authURL = process.env.BETTER_AUTH_URL;
const clientURL = process.env.CLIENT_URL;

if (!authSecret) {
    throw new Error(
        "BETTER_AUTH_SECRET is not defined in environment variables"
    );
}

if (!authURL) {
    throw new Error(
        "BETTER_AUTH_URL is not defined in environment variables"
    );
}

if (!clientURL) {
    throw new Error(
        "CLIENT_URL is not defined in environment variables"
    );
}

const googleProvider = resolveGoogleProvider(process.env);

if (!googleProvider) {
    console.warn(
        "[EcoCycle] Google OAuth is not configured. Set GOOGLE_CLIENT_ID and " +
            "GOOGLE_CLIENT_SECRET in backend/.env to enable Google sign-in."
    );
}

export const auth = betterAuth({
    appName: "EcoCycle",

    baseURL: authURL,
    secret: authSecret,

    // Keep callback/error URL validation strict: only the configured frontend
    // origin is trusted, preventing open redirects through OAuth state.
    trustedOrigins: [clientURL],

    // Allow cross-origin session cookies between Vercel frontend and backend
    // deployments over HTTPS while keeping local HTTP development working.
    advanced: {
        defaultCookieAttributes: {
            sameSite: authURL.startsWith("https://") ? "none" : "lax",
            secure: authURL.startsWith("https://"),
        },
    },

    onAPIError: {
        errorURL: `${clientURL}/auth/callback`,
    },

    database: mongodbAdapter(authDatabase, {
        client: authMongoClient,
    }),

    socialProviders: googleProvider ? { google: googleProvider } : {},

    account: {
        accountLinking: {
            enabled: true,
            // Google's `email_verified` claim is a trusted email ownership
            // signal, so an existing EcoCycle account with the same verified
            // email can be linked without creating a duplicate account.
            trustedProviders: ["google"],
            // Local email/password accounts do not go through an email
            // verification flow; rely on Google's verified email instead.
            requireLocalEmailVerified: false,
            allowDifferentEmails: false,
            // Never let a provider profile overwrite existing user fields.
            updateUserInfoOnLink: false,
        },
    },

    emailAndPassword: {
        enabled: true,
    },

    databaseHooks: {
        user: {
            create: {
                before: async () => {
                    // Defense in depth: every newly created account (including
                    // Google OAuth sign-ups) starts as an active Customer.
                    // Privileged roles can only be assigned server-side by Admin
                    // operator management, never through OAuth or client input.
                    return {
                        data: {
                            role: "customer",
                            isActive: true,
                            mustChangePassword: false,
                        },
                    };
                },
            },
        },
        session: {
            create: {
                before: async (session) => {
                    const user = await authDatabase
                        .collection("user")
                        .findOne(
                            // Better Auth stores user `_id` as a string.
                            {
                                _id: String(session.userId),
                            } as unknown as Filter<Record<string, unknown>>,
                            { projection: { isActive: 1 } }
                        );

                    // Block deactivated accounts across every sign-in method,
                    // including Google OAuth.
                    return user?.isActive !== false;
                },
            },
        },
    },

    user: {
        additionalFields: {
            role: {
                type: "string",
                required: false,
                defaultValue: "customer",
                input: false,
            },

            // Google does not provide a phone number. Email/password
            // registration still requires and collects it in the frontend.
            phoneNumber: {
                type: "string",
                required: false,
                input: true,
            },

            isActive: {
                type: "boolean",
                required: false,
                defaultValue: true,
                input: false,
            },

            mustChangePassword: {
                type: "boolean",
                required: false,
                defaultValue: false,
                input: false,
            },
        },
    },

    plugins: [
        jwt({
            jwt: {
                definePayload: ({ user }) => ({
                    id: user.id,
                    role: user.role,
                }),
                expirationTime: "15m",
            },
        }),
    ],

    hooks: {
        before: createAuthMiddleware(async (ctx) => {
            // Block sign-in for deactivated accounts (for example,
            // operators that an Admin has deactivated).
            if (ctx.path !== "/sign-in/email") {
                return;
            }

            const email = getEmailFromBody(ctx.body as unknown);

            if (!email) {
                return;
            }

            const user = await authDatabase
                .collection("user")
                .findOne(
                    { email },
                    { projection: { isActive: 1 } }
                );

            if (user?.isActive === false) {
                throw new APIError("FORBIDDEN", {
                    message:
                        "This account has been deactivated. Please contact an administrator.",
                });
            }
        }),
    },
});