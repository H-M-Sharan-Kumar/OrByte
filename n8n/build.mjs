// Generates the OrByte n8n automation as ONE workflow, "Orbyte", that holds every path:
//   A. Meta webhook verification (GET)            D. Delivery of replies and Excel documents to WhatsApp
//   B. Incoming WhatsApp messages (POST)          E. Recovery sweep every minute (retries, expiry, stuck jobs)
//   C. Per-event handling: photo, conversation,   F. Error handler (this workflow is its own error workflow)
//      Excel generation
// n8n only orchestrates: every academic rule, record and calculation lives in the OrByte backend.
// Run: npm run n8n:build  ->  n8n/workflows/orbyte.json
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "workflows");
const WORKFLOW_ID = "OrByteWorkflow01"; // used for local/Docker imports; an existing "Orbyte" workflow keeps its own id
// service: Header Auth "Authorization: Bearer <ORBYTE_SERVICE_TOKEN>". whatsapp: n8n's own WhatsApp API credential
// (access token + business account id), which the HTTP Request node uses as a predefined credential type.
const CRED = {
  service: { id: "OrByteService001", name: "OrByte backend service token", type: "httpHeaderAuth" },
  whatsapp: { id: "OrByteWhatsApp01", name: "WhatsApp account", type: "whatsAppApi" },
};
const BACKEND = "{{ $env.ORBYTE_BACKEND_URL }}/api/v1/service";
const GRAPH = "{{ $env.WHATSAPP_GRAPH_BASE || 'https://graph.facebook.com' }}/{{ $env.WHATSAPP_GRAPH_VERSION || 'v23.0' }}";
const SEND_URL = `${GRAPH}/{{ $env.WHATSAPP_PHONE_NUMBER_ID }}`;

// ---------- node helpers ----------
const node = (name, type, typeVersion, parameters, extra = {}) => ({ id: randomUUID(), name, type, typeVersion, position: [0, 0], parameters, ...extra });
const code = (name, jsCode, extra) => node(name, "n8n-nodes-base.code", 2, { mode: "runOnceForAllItems", jsCode: jsCode.trim() }, extra);
/** HTTP call with a header credential. neverError keeps going on 4xx/5xx so the status can be inspected. */
function http(name, { method = "POST", url, cred = "service", json, binaryField, multipart, file, text, neverError, timeout = 30000, serial, onError }) {
  const response = {};
  if (neverError) Object.assign(response, { neverError: true, fullResponse: true });
  if (file) Object.assign(response, { responseFormat: "file", outputPropertyName: "data" });
  if (text) Object.assign(response, { responseFormat: "text", outputPropertyName: "body" });
  const options = { timeout, ...(Object.keys(response).length ? { response: { response } } : {}) };
  if (serial) options.batching = { batch: { batchSize: 1, batchInterval: 0 } }; // keeps replies in order
  const { type, id, name: credName } = CRED[cred];
  const p = type === "httpHeaderAuth"
    ? { method, url: `=${url}`, authentication: "genericCredentialType", genericAuthType: "httpHeaderAuth", options }
    : { method, url: `=${url}`, authentication: "predefinedCredentialType", nodeCredentialType: type, options };
  if (json) Object.assign(p, { sendBody: true, specifyBody: "json", jsonBody: `=${json}` });
  if (binaryField) Object.assign(p, { sendBody: true, contentType: "binaryData", inputDataFieldName: binaryField });
  if (multipart) Object.assign(p, { sendBody: true, contentType: "multipart-form-data", bodyParameters: { parameters: multipart } });
  return node(name, "n8n-nodes-base.httpRequest", 4.2, p, { credentials: { [type]: { id, name: credName } }, ...(onError ? { onError } : {}) });
}
const webhook = (name, httpMethod, options = {}) =>
  node(name, "n8n-nodes-base.webhook", 2, { httpMethod, path: "whatsapp", responseMode: "responseNode", options }, { webhookId: randomUUID() });
const respond = (name, parameters) => node(name, "n8n-nodes-base.respondToWebhook", 1.1, parameters);
const note = (content, [x, y], [width, height], color = 7) =>
  node(`Note ${randomUUID().slice(0, 4)}`, "n8n-nodes-base.stickyNote", 1, { content, width, height, color }, { position: [x, y] });

const ack = (name, source) => code(name, `
// Graph API answer -> acknowledgement for the OrByte outbox (retries and backoff are decided by OrByte).
return $input.all().map((i, n) => {
  const src = $('${source}').itemMatching(n).json;
  const ok = i.json.statusCode >= 200 && i.json.statusCode < 300;
  const ack = ok ? { ok: true, waMessageId: i.json.body?.messages?.[0]?.id }
    : { ok: false, error: JSON.stringify(i.json.body?.error ?? i.json.body ?? 'send failed').slice(0, 1500) };
  return { json: { outboxId: src.outboxId, ack } };
});`);

// ---------- the workflow, row by row (x = column, y = row) ----------
const rows = [
  // A. Meta's one-time webhook verification.
  [0, [
    webhook("Meta verification (GET)", "GET"),
    http("Ask OrByte to verify", { method: "GET", neverError: true, text: true, url: `${BACKEND}/whatsapp/verify?hub.mode={{ encodeURIComponent($json.query['hub.mode'] ?? '') }}&hub.verify_token={{ encodeURIComponent($json.query['hub.verify_token'] ?? '') }}&hub.challenge={{ encodeURIComponent($json.query['hub.challenge'] ?? '') }}` }),
    respond("Answer verification", { respondWith: "text", responseBody: "={{ $json.statusCode === 200 ? $json.body : 'Forbidden' }}", options: { responseCode: "={{ $json.statusCode === 200 ? 200 : 403 }}" } }),
  ]],
  // B. Incoming messages: OrByte checks Meta's signature over the exact bytes and stores each message once.
  [1, [
    webhook("Meta messages (POST)", "POST", { rawBody: true }),
    code("Keep exact body", `
// rawBody keeps Meta's exact bytes (needed for the signature). Pinned test data has no binary, so it falls
// back to the JSON body; OrByte rejects that in production because the signature no longer matches.
const item = $input.first();
const raw = item.binary?.data ? await this.helpers.getBinaryDataBuffer(0, 'data') : Buffer.from(JSON.stringify(item.json.body ?? {}));
return [{ json: { body: raw.toString('base64'), signature: item.json.headers?.['x-hub-signature-256'] ?? null } }];`),
    http("Store in OrByte", { url: `${BACKEND}/whatsapp/webhook`, json: "{{ JSON.stringify($json) }}" }),
    respond("Answer Meta", { respondWith: "noData", options: { responseCode: 200 } }),
    code("One item per event", "return $('Store in OrByte').first().json.events.map((e) => ({ json: e }));"),
  ]],
  // E. Every minute: expire previews, pick up failed or stuck messages and reports, resend undelivered replies.
  [2, [
    node("Every minute", "n8n-nodes-base.scheduleTrigger", 1.2, { rule: { interval: [{ field: "minutes", minutesInterval: 1 }] } }),
    http("Sweep", { url: `${BACKEND}/sweep`, json: "{}" }),
    code("Events to retry", "return $input.first().json.events.map((e) => ({ json: e }));"),
  ]],
  // C. One event: fetch the photo if there is one (stored byte-for-byte by OrByte), then run the conversation.
  [3, [
    code("Needs the photo?", "return $input.all().filter((i) => i.json.waMediaId);"),
    http("Look up photo", { method: "GET", url: `${GRAPH}/{{ $json.waMediaId }}`, cred: "whatsapp" }),
    http("Download photo", { method: "GET", url: "{{ $json.url }}", cred: "whatsapp", file: true }),
    // Unreadable or oversized files are answered by OrByte itself; carry on so the event still completes.
    http("Store original photo", { url: `${BACKEND}/events/{{ $('Needs the photo?').item.json.id }}/media`, binaryField: "data", onError: "continueRegularOutput" }),
  ]],
  [4, [
    code("Other messages", "return $input.all().filter((i) => !i.json.waMediaId);"),
    http("Run conversation", { url: `${BACKEND}/events/{{ $json.eventId ?? $json.id }}/process`, json: "{}", serial: true, timeout: 120000 }), // photo reading takes ~35 s
    // One item always comes out, so delivery runs even when nothing new was queued.
    code("After events", "const n = $input.all().reduce((s, i) => s + (i.json.reportQueued ? 1 : 0) + (i.json.reportsQueued ?? 0), 0); return [{ json: { reports: n } }];"),
    code("Reports to build", "return Array.from({ length: $input.first().json.reports }, () => ({ json: {} }));"),
    // OrByte's report service builds and validates the workbook; n8n decides when to run it.
    http("Build Excel report", { url: `${BACKEND}/reports/run`, json: "{}", timeout: 120000, serial: true }),
  ]],
  // D. Deliver queued replies in order; Excel files are uploaded to WhatsApp, then sent as documents.
  [5, [
    http("Claim outbox", { url: `${BACKEND}/outbox/claim`, json: "{}" }),
    code("Prepare messages", `
// One outbox row -> one WhatsApp Cloud API payload. Button and list limits are applied by OrByte.
return $input.first().json.messages.map((m) => {
  const msg = m.message;
  const base = { messaging_product: 'whatsapp', recipient_type: 'individual', to: m.to };
  let payload = null;
  if (msg.kind === 'text') payload = { ...base, type: 'text', text: { body: msg.text, preview_url: false } };
  if (msg.kind === 'buttons') payload = { ...base, type: 'interactive', interactive: { type: 'button', body: { text: msg.text },
    action: { buttons: msg.options.map((o) => ({ type: 'reply', reply: { id: o.id, title: o.title } })) } } };
  if (msg.kind === 'list') payload = { ...base, type: 'interactive', interactive: { type: 'list', body: { text: msg.text },
    action: { button: msg.button, sections: [{ title: 'Options', rows: msg.options.map((o) => ({ id: o.id, title: o.title, ...(o.description ? { description: o.description } : {}) })) }] } } };
  return { json: { outboxId: m.id, kind: msg.kind, to: m.to, reportId: m.reportId, filename: msg.filename, caption: msg.caption, payload } };
});`),
    code("Text and menus", "return $input.all().filter((i) => i.json.kind !== 'document');"),
    http("Send to WhatsApp", { url: `${SEND_URL}/messages`, cred: "whatsapp", json: "{{ JSON.stringify($json.payload) }}", neverError: true, serial: true }),
    ack("Result of message", "Text and menus"),
    http("Acknowledge", { url: `${BACKEND}/outbox/{{ $json.outboxId }}/ack`, json: "{{ JSON.stringify($json.ack) }}", serial: true }),
  ]],
  [6, [
    code("Excel files", "return $input.all().filter((i) => i.json.kind === 'document');"),
    http("Fetch workbook", { method: "GET", url: `${BACKEND}/reports/{{ $json.reportId }}/file`, file: true, onError: "continueRegularOutput" }),
    http("Upload to WhatsApp", { url: `${SEND_URL}/media`, cred: "whatsapp", neverError: true, onError: "continueRegularOutput", multipart: [
      { name: "messaging_product", value: "whatsapp" },
      { name: "type", value: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
      { parameterType: "formBinaryData", name: "file", inputDataFieldName: "data" },
    ] }),
    code("Document message", `
return $input.all().map((i, n) => {
  const src = $('Excel files').itemMatching(n).json;
  const mediaId = (i.json.statusCode ?? 500) < 300 ? i.json.body?.id : undefined;
  return { json: { outboxId: src.outboxId, mediaId,
    uploadError: mediaId ? null : JSON.stringify(i.json.body?.error ?? i.json.error ?? 'upload failed').slice(0, 1500),
    payload: { messaging_product: 'whatsapp', recipient_type: 'individual', to: src.to, type: 'document', document: { id: mediaId, filename: src.filename, caption: src.caption } } } };
});`),
    code("Uploaded", "return $input.all().filter((i) => i.json.mediaId);"),
    http("Send document", { url: `${SEND_URL}/messages`, cred: "whatsapp", json: "{{ JSON.stringify($json.payload) }}", neverError: true, serial: true }),
    ack("Result of document", "Uploaded"),
  ]],
  [7, [code("Upload failed", "return $input.all().filter((i) => !i.json.mediaId).map((i) => ({ json: { outboxId: i.json.outboxId, ack: { ok: false, error: i.json.uploadError } } }));")]],
  // F. Failures anywhere in this workflow are recorded in OrByte (Settings -> Recent integration problems).
  [8, [
    node("On workflow error", "n8n-nodes-base.errorTrigger", 1, {}),
    http("Record in OrByte", { url: `${BACKEND}/errors`, json: "{{ JSON.stringify({ workflow: $json.workflow?.name ?? 'Orbyte', message: (($json.execution?.lastNodeExecuted ?? '') + ': ' + ($json.execution?.error?.message ?? 'failed')).slice(0, 1900) }) }}" }),
  ]],
];
const indent = { 3: 1, 4: 1, 5: 2, 6: 3, 7: 6 }; // start columns so each section reads left to right
const nodes = rows.flatMap(([row, list]) => list.map((n, c) => ({ ...n, position: [((indent[row] ?? 0) + c) * 260, row * 220] })));

const pairs = [
  ["Meta verification (GET)", "Ask OrByte to verify"], ["Ask OrByte to verify", "Answer verification"],
  ["Meta messages (POST)", "Keep exact body"], ["Keep exact body", "Store in OrByte"], ["Store in OrByte", "Answer Meta"], ["Answer Meta", "One item per event"],
  ["One item per event", "Needs the photo?"], ["One item per event", "Other messages"],
  ["Every minute", "Sweep"], ["Sweep", "Events to retry"], ["Events to retry", "Needs the photo?"], ["Events to retry", "Other messages"],
  ["Sweep", "After events"], // the sweep's queued reports and undelivered replies, even with no events to retry
  ["Needs the photo?", "Look up photo"], ["Look up photo", "Download photo"], ["Download photo", "Store original photo"], ["Store original photo", "Run conversation"],
  ["Other messages", "Run conversation"], ["Run conversation", "After events"],
  // Order matters (n8n runs branches top to bottom): build reports first, then deliver everything queued.
  ["After events", "Reports to build"], ["Reports to build", "Build Excel report"], ["After events", "Claim outbox"],
  ["Claim outbox", "Prepare messages"], ["Prepare messages", "Text and menus"], ["Text and menus", "Send to WhatsApp"], ["Send to WhatsApp", "Result of message"], ["Result of message", "Acknowledge"],
  ["Prepare messages", "Excel files"], ["Excel files", "Fetch workbook"], ["Fetch workbook", "Upload to WhatsApp"], ["Upload to WhatsApp", "Document message"],
  ["Document message", "Uploaded"], ["Uploaded", "Send document"], ["Send document", "Result of document"], ["Result of document", "Acknowledge"],
  ["Document message", "Upload failed"], ["Upload failed", "Acknowledge"],
  ["On workflow error", "Record in OrByte"],
];
const connections = {};
for (const [from, to] of pairs) {
  if (!nodes.some((n) => n.name === from) || !nodes.some((n) => n.name === to)) throw new Error(`bad wire ${from} -> ${to}`);
  (connections[from] ??= { main: [[]] }).main[0].push({ node: to, type: "main", index: 0 });
}
nodes.push(
  note("## Orbyte · WhatsApp automation\nn8n coordinates; the OrByte backend owns students, attendance, marks, validation and Excel content.\nCredentials: **OrByte backend service token** (Header Auth: Authorization = Bearer + service token) and your **WhatsApp API** credential.\nEnv: ORBYTE_BACKEND_URL, WHATSAPP_PHONE_NUMBER_ID.", [-420, -60], [380, 300], 4),
);

export const workflow = {
  id: WORKFLOW_ID, name: "Orbyte", active: false, nodes, connections, pinData: {}, tags: [],
  settings: {
    // Failures go to the Error Trigger inside this same workflow (n8n runs it automatically for production runs).
    executionOrder: "v1", callerPolicy: "workflowsFromSameOwner",
    // Privacy: student data passes through executions, so only failed runs are kept.
    saveDataSuccessExecution: "none", saveManualExecutions: false, saveExecutionProgress: false,
  },
};

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, "/")}` || process.argv[1]?.endsWith("build.mjs")) {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "orbyte.json"), JSON.stringify(workflow, null, 2) + "\n");
  writeFileSync(join(OUT, "..", "credential-ids.json"), JSON.stringify(CRED, null, 2) + "\n");
  console.log(`Wrote the Orbyte workflow (${nodes.length} nodes) to ${join(OUT, "orbyte.json")}`);
}
