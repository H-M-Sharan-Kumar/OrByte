import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db";
import { faculty, passwordResets, webSessions } from "@/db/schema";
import { facultyForToken, login, resetPassword, signup } from "@/server/auth";
import { ackOutbox, claimOutbox } from "@/server/whatsapp/outbox";
import { processEvent } from "@/server/whatsapp/process";
import { ingestWebhook } from "@/server/whatsapp/webhook";
import { world } from "./fixtures";

const SECRET = "test-app-secret";
process.env.WHATSAPP_APP_SECRET = SECRET;
const PHONE = "919900000001";
const EMAIL = "faculty@test.local";
let seq = 0;

beforeEach(async () => { await world({ whatsapp: PHONE }); });

/** Sends PASSWORD from the faculty's WhatsApp number and returns the code from the reply. */
async function requestCode() {
  const raw = Buffer.from(JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "x", changes: [{ field: "messages", value: {
    messaging_product: "whatsapp", metadata: { phone_number_id: "123" },
    messages: [{ from: PHONE, id: `wamid.acct${++seq}`, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: "password" } }],
  } }] }] }));
  const { events } = await ingestWebhook(raw, "sha256=" + createHmac("sha256", SECRET).update(raw).digest("hex"));
  for (const e of events) await processEvent(e.id);
  const out = await claimOutbox();
  for (const m of out) await ackOutbox(m.id, { ok: true, waMessageId: "sent" });
  const text = out.map((m) => ("text" in m.message ? m.message.text : "")).join("\n");
  return text.match(/code is (\d{6})/)?.[1];
}

describe("forgot password", () => {
  it("resets with the WhatsApp code once, signs out everywhere, and rejects reuse", async () => {
    const old = await login(EMAIL, "correct horse battery", "t");
    const code = await requestCode();
    expect(code).toMatch(/^\d{6}$/);

    await resetPassword(EMAIL, code!, "brand new password", "t");
    expect(await facultyForToken(old.token)).toBeNull(); // old session ended
    await expect(login(EMAIL, "correct horse battery", "t")).rejects.toMatchObject({ status: 401 });
    expect((await login(EMAIL, "brand new password", "t")).token).toBeTruthy();
    await expect(resetPassword(EMAIL, code!, "another password!", "t")).rejects.toMatchObject({ code: "bad_code" }); // one use only
  });

  it("locks the code after 5 wrong tries and refuses expired codes and short passwords", async () => {
    const code = (await requestCode())!;
    const wrong = code === "123456" ? "654321" : "123456";
    await expect(resetPassword(EMAIL, code, "short", "t")).rejects.toMatchObject({ status: 422 });
    for (let i = 0; i < 5; i++) await expect(resetPassword(EMAIL, wrong, "brand new password", `t${i}`)).rejects.toMatchObject({ code: "bad_code" });
    await expect(resetPassword(EMAIL, code, "brand new password", "t9")).rejects.toMatchObject({ code: "bad_code" }); // locked

    const fresh = (await requestCode())!; // a new code replaces the locked one
    const [me] = await db.select().from(faculty).where(eq(faculty.email, EMAIL));
    await db.update(passwordResets).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(passwordResets.facultyId, me.id));
    await expect(resetPassword(EMAIL, fresh, "brand new password", "t10")).rejects.toMatchObject({ code: "bad_code" });
  });

  it("gives an unknown email the same answer as a wrong code", async () => {
    await expect(resetPassword("nobody@test.local", "123456", "brand new password", "t")).rejects.toMatchObject({ code: "bad_code" });
  });
});

describe("create account", () => {
  const input = { name: "New Faculty", email: "New@Test.local", password: "a long password", whatsapp: "+91 98765 43210", invite: "let-me-in" };

  it("is closed until an invite code is set, and needs the right code", async () => {
    delete process.env.ORBYTE_INVITE_CODE;
    await expect(signup(input, "s1")).rejects.toMatchObject({ code: "signup_closed" });
    process.env.ORBYTE_INVITE_CODE = "let-me-in";
    await expect(signup({ ...input, invite: "guess" }, "s2")).rejects.toMatchObject({ code: "bad_invite" });
  });

  it("creates the account signed in, with a clean email and number, and refuses duplicates", async () => {
    process.env.ORBYTE_INVITE_CODE = "let-me-in";
    const s = await signup(input, "s3");
    const me = await facultyForToken(s.token);
    expect(me).toMatchObject({ name: "New Faculty", email: "new@test.local", whatsappNumber: "919876543210" });
    expect(await db.select().from(webSessions)).toHaveLength(1);

    await expect(signup({ ...input, whatsapp: undefined }, "s4")).rejects.toMatchObject({ status: 409 }); // same email
    await expect(signup({ ...input, email: "other@test.local", whatsapp: PHONE }, "s5")).rejects.toMatchObject({ status: 409 }); // number taken
    await expect(signup({ ...input, email: "x@test.local", password: "short" }, "s6")).rejects.toMatchObject({ status: 422 });
    await expect(signup({ ...input, email: "y@test.local", whatsapp: "12345" }, "s7")).rejects.toMatchObject({ status: 422 });
    delete process.env.ORBYTE_INVITE_CODE;
  });
});
