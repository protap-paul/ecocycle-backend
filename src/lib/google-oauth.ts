import type { BetterAuthOptions } from "better-auth";

type GoogleProviderConfig = NonNullable<
    BetterAuthOptions["socialProviders"]
>["google"];

const PLACEHOLDER_VALUES = new Set([
    "",
    "your-google-client-id",
    "your-google-client-secret",
    "replace-with-your-google-client-id",
    "replace-with-your-google-client-secret",
]);

const readCredential = (value: string | undefined): string | null => {
    const trimmed = value?.trim() ?? "";

    if (!trimmed || PLACEHOLDER_VALUES.has(trimmed)) {
        return null;
    }

    return trimmed;
};

/**
 * Build the Google social provider configuration only when both credentials
 * are present. Returning `undefined` keeps email/password authentication
 * working while letting the frontend explain that Google sign-in is not yet
 * configured, instead of crashing server startup.
 */
export const resolveGoogleProvider = (env: {
    GOOGLE_CLIENT_ID?: string;
    GOOGLE_CLIENT_SECRET?: string;
}): GoogleProviderConfig | undefined => {
    const clientId = readCredential(env.GOOGLE_CLIENT_ID);
    const clientSecret = readCredential(env.GOOGLE_CLIENT_SECRET);

    if (!clientId || !clientSecret) {
        return undefined;
    }

    return {
        clientId,
        clientSecret,
        // Google reports a trustworthy `email_verified` claim in its ID token.
        // Requiring it prevents unverified Google identities from obtaining a
        // session or being linked into an existing EcoCycle account.
        requireEmailVerification: true,
        // Preserve existing user profile fields (and never overwrite roles).
        overrideUserInfoOnSignIn: false,
        prompt: "select_account",
    };
};
