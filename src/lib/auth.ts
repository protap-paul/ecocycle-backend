import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { jwt } from "better-auth/plugins";
import { APIError, createAuthMiddleware } from "better-auth/api";

import {
    authDatabase,
    authMongoClient,
} from "../config/auth-database.js";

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

export const auth = betterAuth({
    appName: "EcoCycle",

    baseURL: authURL,
    secret: authSecret,

    trustedOrigins: [clientURL],

    database: mongodbAdapter(authDatabase, {
        client: authMongoClient,
    }),

    emailAndPassword: {
        enabled: true,
    },

    user: {
        additionalFields: {
            role: {
                type: "string",
                required: false,
                defaultValue: "customer",
                input: false,
            },

            phoneNumber: {
                type: "string",
                required: true,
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