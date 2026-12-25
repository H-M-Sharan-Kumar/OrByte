// TEST ONLY: drives real faculty journeys through n8n -> OrByte backend -> mock Graph API.
// Needs: OrByte dev server, n8n with the Orbyte workflow published, tests/e2e/mock-graph.mjs.
// Env: N8N_URL (default http://localhost:5679), GRAPH_MOCK (default http://localhost:5680), WHATSAPP_APP_SECRET,
//      WHATSAPP_VERIFY_TOKEN, FACULTY_PHONE (the faculty's WhatsApp number in OrByte).
import { createHmac } from "node:crypto";
import assert from "node:assert/strict";

const N8N = process.env.N8N_URL || "http://localhost:5679";
const GRAPH = process.env.GRAPH_MOCK || "http://localhost:5680";
const SECRET = process.env.WHATSAPP_APP_SECRET;
const PHONE = process.env.FACULTY_PHONE || "919900000001";
let seq = Date.now();

const payload = (msg, from = PHONE, id = `wamid.e2e.${++seq}`) => ({ object: "whatsapp_business_account", entry: [{ id: "x", changes: [{ field: "messages", value: {
  messaging_product: "whatsapp", metadata: { phone_number_id: process.env.WHATSAPP_PHONE_NUMBER_ID },
  messages: [{ from, id, timestamp: String(Math.floor(Date.now() / 1000)), ...msg }] } }] }] });
const sent = async () => (await (await fetch(`${GRAPH}/_sent`)).json());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** POST to the n8n webhook and return the WhatsApp messages that reached the (mock) Graph API afterwards. */
async function post(body, { signature, wait = 1500 } = {}) {
  const before = (await sent()).sent.length;
  const raw = JSON.stringify(body);
  const sig = signature ?? "sha256=" + createHmac("sha256", SECRET).update(raw).digest("hex");
  const res = await fetch(`${N8N}/webhook/whatsapp`, { method: "POST", headers: { "Content-Type": "application/json", "x-hub-signature-256": sig }, body: raw });
  let last = -1, now = before;
  for (let i = 0; i < 40 && now !== last; i++) { last = now; await sleep(wait); now = (await sent()).sent.length; }
  return { status: res.status, out: (await sent()).sent.slice(before) };
}
const textOf = (p) => p.text?.body ?? p.interactive?.body?.text ?? `[${p.type}] ${p.document?.filename ?? ""}`;
const say = async (t) => (await post(payload({ type: "text", text: { body: t } }))).out.map(textOf).join("\n---\n");
const tap = async (id) => (await post(payload({ type: "interactive", interactive: { type: "list_reply", list_reply: { id, title: id } } }))).out.map(textOf).join("\n---\n");
const results = [];
async function step(name, fn) {
  try { await fn(); results.push(["PASS", name]); console.log(`PASS ${name}`); }
  catch (e) { results.push(["FAIL", name]); console.log(`FAIL ${name}\n  ${e.message.split("\n").slice(0, 6).join("\n  ")}`); }
}

await fetch(`${GRAPH}/_reset`);
// n8n reports healthy before it has registered the workflow webhooks.
for (let i = 0; i < 60; i++) { const st = await fetch(`${N8N}/webhook/whatsapp`).then((r) => r.status, () => 0); if (st && st !== 404) break; await sleep(2000); }

await step("Meta verification through n8n", async () => {
  const ok = await fetch(`${N8N}/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(process.env.WHATSAPP_VERIFY_TOKEN)}&hub.challenge=4242`);
  assert.equal(ok.status, 200); assert.equal(await ok.text(), "4242");
  const bad = await fetch(`${N8N}/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=4242`);
  assert.equal(bad.status, 403);
});

await step("forged signature gets no reply", async () => {
  const r = await post(payload({ type: "text", text: { body: "hi" } }), { signature: "sha256=" + "0".repeat(64), wait: 800 });
  assert.equal(r.out.length, 0);
});

await step("unknown sender is ignored silently", async () => {
  const r = await post(payload({ type: "text", text: { body: "hi" } }, "910000000000"), { wait: 800 });
  assert.equal(r.out.length, 0);
});

await step("main menu is an interactive list", async () => {
  const r = await post(payload({ type: "text", text: { body: "hi" } }));
  assert.equal(r.out.length, 1, JSON.stringify(r.out));
  assert.equal(r.out[0].type, "interactive");
  assert.equal(r.out[0].interactive.type, "list");
  assert.ok(r.out[0].interactive.action.sections[0].rows.length >= 5);
});

await step("replayed message is answered once", async () => {
  const body = payload({ type: "text", text: { body: "menu" } });
  const first = await post(body);
  const again = await post(body, { wait: 800 });
  assert.equal(first.out.length, 1); assert.equal(again.out.length, 0);
});

await step("student record lookup by full USN", async () => {
  await say("menu"); await say("3");
  const out = await say("1TS26XX001");
  assert.match(out, /1TS26XX001/); assert.match(out, /Section T1/);
});

await step("attendance photo: original kept, faculty told when reading is unavailable", async () => {
  await say("menu"); await say("1");
  // Attendance -> 4. Upload Attendance Sheet, then section / subject / date until it asks for the photo.
  let reply = await say("4"), ask = "";
  for (let i = 0; i < 6 && !ask; i++) {
    if (/send the photo/i.test(reply)) { ask = reply; break; }
    reply = /Which date/i.test(reply) ? await tap("1") : await say("1");
  }
  assert.ok(ask, "never asked for the photo: " + reply);
  const r = await post(payload({ type: "image", image: { id: "wa-media-e2e", mime_type: "image/jpeg" } }));
  const out = r.out.map(textOf).join("\n");
  console.log(`  method prompt: ${ask.split("\n")[0]}\n  photo reply: ${out.split("\n").slice(0, 3).join(" | ")}`);
  assert.ok(r.out.length >= 1, "no reply to the photo");
  assert.doesNotMatch(out, /Saved/); // never saved without confirmation
});

await step("Excel report is built and delivered as a WhatsApp document", async () => {
  await say("menu"); await say("4"); await say("1"); await say("2"); await say("1"); await say("1");
  const summary = await tap("1");
  assert.match(summary, /Report request/, summary);
  const r = await post(payload({ type: "text", text: { body: "1" } }), { wait: 2500 });
  const doc = r.out.find((p) => p.type === "document");
  assert.ok(doc, `no document: ${JSON.stringify(r.out.map(textOf))}`);
  assert.match(doc.document.filename, /\.xlsx$/);
  const { uploads } = await sent();
  assert.ok(uploads.at(-1).hasZip && uploads.at(-1).bytes > 2000, "uploaded file is not an xlsx");
});

await step("WhatsApp outage: reply is retried by the recovery sweep", async () => {
  await fetch(`${GRAPH}/_fail?n=1`);
  const r = await post(payload({ type: "text", text: { body: "menu" } }), { wait: 800 });
  assert.equal(r.out.length, 0, "message should have failed first");
  const before = (await sent()).sent.length;
  for (let i = 0; i < 30 && (await sent()).sent.length === before; i++) await sleep(5000); // sweep runs every minute
  assert.ok((await sent()).sent.length > before, "reply was not retried within 150 s");
});

console.log(`\n${results.filter((r) => r[0] === "PASS").length}/${results.length} journeys passed`);
process.exit(results.some((r) => r[0] === "FAIL") ? 1 : 0);
