import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";

import { resolveGoogleProvider } from "../src/lib/google-oauth.js";

const AUTH_URL = "http://localhost:5000";
const CLIENT_URL = "http://localhost:3000";

const createTestAuth = (options: {
    googleConfigured?: boolean;
} = {}) => {
    const data: Record<string, unknown[]> = {
        user: [],
        session: [],
        account: [],
        verification: [],
    };

    const auth = betterAuth({
        baseURL: AUTH_URL,
        secret: "test-secret-at-least-32-characters-long!",
        trustedOrigins: [CLIENT_URL],
        onAPIError: {
            errorURL: `${CLIENT_URL}/auth/callback`,
        },
        database: memoryAdapter(data),
        emailAndPassword: {
            enabled: true,
        },
        socialProviders: options.googleConfigured
            ? {
                  google: {
                      clientId: "test-google-client-id",
                      clientSecret: "test-google-client-secret",
                      requireEmailVerification: true,
                      overrideUserInfoOnSignIn: false,
                      prompt: "select_account",
                  },
              }
            : {},
        account: {
            accountLinking: {
                enabled: true,
                trustedProviders: ["google"],
                requireLocalEmailVerified: false,
                allowDifferentEmails: false,
                updateUserInfoOnLink: false,
            },
        },
        databaseHooks: {
            user: {
                create: {
                    before: async () => ({
                        data: {
                            role: "customer",
                            isActive: true,
                            mustChangePassword: false,
                        },
                    }),
                },
            },
            session: {
                create: {
                    before: async (session) => {
                        const users = (data.user ?? []) as Array<{
                            id: string;
                            isActive?: boolean;
                        }>;

                        const user = users.find(
                            (candidate) => candidate.id === session.userId
                        );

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
    });

    return { auth, data };
};

describe("resolveGoogleProvider", () => {
    it("returns undefined when Google credentials are missing", () => {
        assert.equal(resolveGoogleProvider({}), undefined);
    });

    it("returns undefined when credentials are placeholders", () => {
        assert.equal(
            resolveGoogleProvider({
                GOOGLE_CLIENT_ID: "your-google-client-id",
                GOOGLE_CLIENT_SECRET: "your-google-client-secret",
            }),
            undefined
        );
    });

    it("returns undefined when only one credential is set", () => {
        assert.equal(
            resolveGoogleProvider({
                GOOGLE_CLIENT_ID: "real-client-id",
            }),
            undefined
        );
    });

    it("configures Google with verified-email and profile-overwrite protections", () => {
        const provider = resolveGoogleProvider({
            GOOGLE_CLIENT_ID: "  real-client-id  ",
            GOOGLE_CLIENT_SECRET: "  real-client-secret  ",
        });

        assert.ok(provider);
        assert.equal(provider.clientId, "real-client-id");
        assert.equal(provider.clientSecret, "real-client-secret");
        assert.equal(provider.requireEmailVerification, true);
        assert.equal(provider.overrideUserInfoOnSignIn, false);
        assert.equal(provider.prompt, "select_account");
    });
});

describe("Better Auth Google OAuth configuration", () => {
    it("starts the official Google authorization flow with secure state", async () => {
        const { auth } = createTestAuth({ googleConfigured: true });

        const response = await auth.api.signInSocial({
            body: {
                provider: "google",
                callbackURL: `${CLIENT_URL}/auth/callback`,
                errorCallbackURL: `${CLIENT_URL}/auth/callback`,
                newUserCallbackURL: `${CLIENT_URL}/auth/callback`,
                disableRedirect: true,
            },
            asResponse: true,
        });

        assert.equal(response.status, 200);

        const body = (await response.json()) as { url: string; redirect: boolean };
        assert.equal(body.redirect, false);

        const authorizationURL = new URL(body.url);
        assert.equal(authorizationURL.origin, "https://accounts.google.com");
        assert.equal(
            authorizationURL.searchParams.get("client_id"),
            "test-google-client-id"
        );
        assert.equal(
            authorizationURL.searchParams.get("redirect_uri"),
            `${AUTH_URL}/api/auth/callback/google`
        );
        assert.equal(authorizationURL.searchParams.get("response_type"), "code");
        assert.ok(authorizationURL.searchParams.get("state"));
        assert.ok(authorizationURL.searchParams.get("code_challenge"));
        assert.equal(authorizationURL.searchParams.get("prompt"), "select_account");

        const scopes = authorizationURL.searchParams.get("scope")?.split(" ") ?? [];
        assert.ok(scopes.includes("email"));
        assert.ok(scopes.includes("profile"));
        assert.ok(scopes.includes("openid"));
    });

    it("rejects untrusted callback URLs to prevent open redirects", async () => {
        const { auth } = createTestAuth({ googleConfigured: true });

        const response = await auth.handler(
            new Request("http://localhost:5000/api/auth/sign-in/social", {
                method: "POST",
                headers: {
                    "content-type": "application/json",
                    origin: CLIENT_URL,
                },
                body: JSON.stringify({
                    provider: "google",
                    callbackURL: "https://evil.example.com/steal",
                    disableRedirect: true,
                }),
            })
        );

        assert.equal(response.status, 403);
    });

    it("returns provider-not-found when Google credentials are absent", async () => {
        const { auth } = createTestAuth({ googleConfigured: false });

        const response = await auth.api.signInSocial({
            body: {
                provider: "google",
                callbackURL: `${CLIENT_URL}/auth/callback`,
                disableRedirect: true,
            },
            asResponse: true,
        });

        assert.equal(response.status, 404);
    });

    it("forces default Customer role on newly created users", async () => {
        const { auth } = createTestAuth({ googleConfigured: false });

        const response = await auth.api.signUpEmail({
            body: {
                name: "Test Customer",
                email: "new-customer@example.com",
                password: "StrongPassword123!",
            },
            asResponse: true,
        });

        assert.equal(response.status, 200);

        const cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";

        const session = await auth.api.getSession({
            headers: new Headers({ cookie }),
        });

        assert.equal(session?.user.role, "customer");
        assert.equal(session?.user.isActive, true);
        assert.equal(session?.user.mustChangePassword, false);
    });

    it("blocks session creation for deactivated accounts", async () => {
        const { auth, data } = createTestAuth({ googleConfigured: false });

        const signUp = await auth.api.signUpEmail({
            body: {
                name: "Deactivated User",
                email: "deactivated@example.com",
                password: "StrongPassword123!",
            },
            asResponse: true,
        });

        assert.equal(signUp.status, 200);

        const users = data.user as Array<{ id: string; isActive?: boolean }>;
        users[0].isActive = false;

        const signIn = await auth.handler(
            new Request("http://localhost:5000/api/auth/sign-in/email", {
                method: "POST",
                headers: {
                    "content-type": "application/json",
                    origin: CLIENT_URL,
                },
                body: JSON.stringify({
                    email: "deactivated@example.com",
                    password: "StrongPassword123!",
                }),
            })
        );

        assert.equal(signIn.status, 401);
        assert.equal(signIn.headers.get("set-cookie"), null);
    });
});

describe("Application auth wiring", () => {
    it("wires Google provider, secure linking and role/status hooks into Better Auth", () => {
        const authSource = readFileSync(
            resolve(process.cwd(), "src/lib/auth.ts"),
            "utf8"
        );

        assert.match(authSource, /resolveGoogleProvider\(process\.env\)/);
        assert.match(authSource, /socialProviders:\s*googleProvider/);
        assert.match(authSource, /onAPIError:\s*\{[\s\S]*errorURL:\s*`\$\{clientURL\}\/auth\/callback`/);
        assert.match(authSource, /trustedOrigins:\s*\[clientURL\]/);
        assert.match(authSource, /trustedProviders:\s*\["google"\]/);
        assert.match(authSource, /requireLocalEmailVerified:\s*false/);
        assert.match(authSource, /allowDifferentEmails:\s*false/);
        assert.match(authSource, /updateUserInfoOnLink:\s*false/);
        assert.match(authSource, /databaseHooks:\s*\{/);
        assert.match(authSource, /role:\s*"customer"/);
        assert.match(authSource, /return user\?\.isActive !== false/);
        assert.match(authSource, /phoneNumber:\s*\{[\s\S]*?required:\s*false/);
    });

    it("keeps Google client secret out of the frontend source tree", () => {
        const frontendAuthClient = readFileSync(
            resolve(process.cwd(), "../frontend/src/lib/auth-client.ts"),
            "utf8"
        );

        assert.doesNotMatch(frontendAuthClient, /clientSecret|GOOGLE_CLIENT_SECRET/i);
    });

    it("documents the required Google environment variables in .env.example", () => {
        const exampleEnv = readFileSync(
            resolve(process.cwd(), ".env.example"),
            "utf8"
        );

        assert.match(exampleEnv, /^GOOGLE_CLIENT_ID=$/m);
        assert.match(exampleEnv, /^GOOGLE_CLIENT_SECRET=$/m);
        assert.match(exampleEnv, /api\/auth\/callback\/google/);
    });
});
