import {
    createRemoteJWKSet,
} from "jose";

const authURL = process.env.BETTER_AUTH_URL;

if (!authURL) {
    throw new Error(
        "BETTER_AUTH_URL is not defined in environment variables"
    );
}

export const jwtIssuer = authURL;

export const jwtAudience = authURL;

export const JWKS = createRemoteJWKSet(
    new URL("/api/auth/jwks", authURL)
);