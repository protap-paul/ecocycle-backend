import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { passwordChangeBodySchema } from "../src/validators/password-change.validator.js";

describe("passwordChangeBodySchema", () => {
    it("accepts a distinct current and new password", () => {
        const parsed = passwordChangeBodySchema.safeParse({
            currentPassword: "temporary-pass-123",
            newPassword: "brand-new-pass-456",
        });

        assert.equal(parsed.success, true);
    });

    it("rejects missing, short or identical passwords", () => {
        for (const body of [
            {},
            { currentPassword: "short", newPassword: "brand-new-pass-456" },
            {
                currentPassword: "temporary-pass-123",
                newPassword: "temporary-pass-123",
            },
            {
                currentPassword: "temporary-pass-123",
                newPassword: "brand-new-pass-456",
                role: "admin",
            },
        ]) {
            assert.equal(passwordChangeBodySchema.safeParse(body).success, false);
        }
    });
});
