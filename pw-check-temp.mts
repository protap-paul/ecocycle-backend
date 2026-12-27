import "dotenv/config";
import { auth } from "./src/lib/auth.js";
import { randomBytes } from "node:crypto";

(async () => {
  const email = "pwcheck-" + randomBytes(4).toString("hex") + "@example.com";
  const password = "TempPass123!";
  const signedUp = await auth.api.signUpEmail({ body: { name: "PW Test", email, password } });
  const session = await auth.api.signInEmail({ body: { email, password }, asResponse: true });
  const setCookie = session.headers.get("set-cookie");
  const cookie = setCookie ? setCookie.split(";")[0] : "";
  try {
    const changed = await auth.api.changePassword({ body: { currentPassword: password, newPassword: "NewPass456!", revokeOtherSessions: true }, headers: new Headers({ cookie }) });
    console.log("CHANGED USER ID:", changed?.user?.id, "EXPECTED:", signedUp.user.id, "MATCH:", changed?.user?.id === signedUp.user.id);
    console.log("SET-COOKIE:", Boolean(changed?.headers?.get("set-cookie")));
  } catch (e) { console.log("ERROR:", e instanceof Error ? e.message : String(e)); }
})();
