// Builds the "Orbyte" workflow inside an n8n instance through n8n's official MCP server (update_workflow).
// n8n Cloud blocks $env in expressions, so instance-specific values are written into the nodes here.
// Env: N8N_MCP_URL, N8N_MCP_TOKEN (n8n Settings -> MCP), N8N_WORKFLOW_ID (the existing "Orbyte" workflow),
//      ORBYTE_PUBLIC_URL (public https URL of the OrByte app), WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_GRAPH_VERSION (optional).
// Run: node n8n/push-cloud.mjs            (re-running replaces the workflow's nodes with the current build)
// Offline: N8N_OPS_OUT=<dir> writes the update_workflow batches as JSON files instead of calling MCP (for an MCP
// client such as Claude); then N8N_CREDENTIALS (JSON list from list_credentials) and N8N_EXISTING_NODES (comma list) apply.
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { workflow } from "./build.mjs";

const need = (k) => { const v = process.env[k]; if (!v) throw new Error(`${k} is not set`); return v; };
const OPS_OUT = process.env.N8N_OPS_OUT;
const MCP_URL = OPS_OUT ? "" : need("N8N_MCP_URL");
const TOKEN = OPS_OUT ? "" : need("N8N_MCP_TOKEN");
const WORKFLOW_ID = need("N8N_WORKFLOW_ID");
const backend = (process.env.ORBYTE_PUBLIC_URL || "").replace(/\/+$/, "");
const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID || "";
const graph = `https://graph.facebook.com/${process.env.WHATSAPP_GRAPH_VERSION || "v23.0"}`;
if (!/^https:\/\//.test(backend)) console.warn("ORBYTE_PUBLIC_URL is not an https URL yet: backend calls will fail until it is set and this is re-run.");
if (!phoneId) console.warn("WHATSAPP_PHONE_NUMBER_ID is not set: sending to WhatsApp will fail until it is set and this is re-run.");

const bake = (s) => s
  .replaceAll("{{ $env.ORBYTE_BACKEND_URL }}", backend || "https://set-ORBYTE_PUBLIC_URL.invalid")
  .replaceAll("{{ $env.WHATSAPP_GRAPH_BASE || 'https://graph.facebook.com' }}/{{ $env.WHATSAPP_GRAPH_VERSION || 'v23.0' }}", graph)
  .replaceAll("{{ $env.WHATSAPP_PHONE_NUMBER_ID }}", phoneId || "set-WHATSAPP_PHONE_NUMBER_ID");
const nodes = JSON.parse(bake(JSON.stringify(workflow.nodes)));
if (JSON.stringify(nodes).includes("$env")) throw new Error("an $env reference was not replaced");

let session = null;
let seq = 0;
async function rpc(method, params, notify = false) {
  const headers = { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
  if (session) headers["mcp-session-id"] = session;
  const res = await fetch(MCP_URL, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", ...(notify ? {} : { id: ++seq }), method, params }) });
  session = res.headers.get("mcp-session-id") ?? session;
  const text = await res.text();
  if (res.status >= 400) throw new Error(`${method}: HTTP ${res.status} ${text.slice(0, 300)}`);
  if (notify || !text) return null;
  const line = text.includes("data:") ? text.split("\n").filter((l) => l.startsWith("data:")).pop().slice(5) : text;
  const msg = JSON.parse(line);
  if (msg.error) throw new Error(`${method}: ${JSON.stringify(msg.error)}`);
  return msg.result;
}
const tool = async (name, args) => {
  const r = await rpc("tools/call", { name, arguments: args });
  const text = (r.content ?? []).map((c) => c.text ?? "").join("\n");
  if (r.isError) throw new Error(`${name}: ${text.slice(0, 2000)}`);
  try { return JSON.parse(text); } catch { return text; }
};

if (!OPS_OUT) await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "orbyte-push", version: "1.0" } });
if (!OPS_OUT) await rpc("notifications/initialized", {}, true);

// Credentials hold the secrets and are created by the user in n8n (MCP cannot create them). They are attached
// here when they already exist under the expected names; otherwise the nodes are added without them.
const creds = OPS_OUT ? JSON.parse(process.env.N8N_CREDENTIALS || "[]") : (await tool("list_credentials", {})).data ?? [];
const credFor = (name, type) => creds.find((c) => c.name === name && c.type === type) ?? (type !== "httpHeaderAuth" ? creds.find((c) => c.type === type) : undefined);
const existing = OPS_OUT ? (process.env.N8N_EXISTING_NODES || "").split(",").filter(Boolean)
  : ((await tool("get_workflow_details", { workflowId: WORKFLOW_ID })).workflow?.nodes ?? []).map((n) => n.name);
const ops = [
  ...existing.map((nodeName) => ({ type: "removeNode", nodeName })),
  ...nodes.map(({ name, type, typeVersion, parameters, position, credentials, onError, alwaysOutputData, webhookId }) => ({
    type: "addNode",
    node: { name, type, typeVersion, parameters, position },
    ...(onError || alwaysOutputData ? { _settings: { onError, alwaysOutputData } } : {}),
  })),
];
const settingsOps = ops.filter((o) => o._settings).map((o) => ({ type: "setNodeSettings", nodeName: o.node.name, settings: Object.fromEntries(Object.entries(o._settings).filter(([, v]) => v !== undefined)) }));
ops.forEach((o) => delete o._settings);
for (const [from, { main }] of Object.entries(workflow.connections))
  for (const c of main[0]) ops.push({ type: "addConnection", source: from, target: c.node });
const { executionOrder, callerPolicy, saveDataSuccessExecution, saveManualExecutions, saveExecutionProgress } = workflow.settings;
const missing = new Set();
const credOps = nodes.filter((n) => n.credentials).flatMap((n) => Object.entries(n.credentials).map(([key, { name }]) => {
  const c = credFor(name, key);
  if (!c) { missing.add(`${name} (${key})`); return null; }
  return { type: "setNodeCredential", nodeName: n.name, credentialKey: key, credentialId: c.id, credentialName: c.name };
}).filter(Boolean));
const tail = [...settingsOps, ...credOps,
  { type: "setWorkflowSettings", settings: { executionOrder, callerPolicy, saveDataSuccessExecution, saveManualExecutions, saveExecutionProgress, saveDataErrorExecution: "all" } },
  // Canvas frames only (no effect on execution): each is one connected stage with a single way in.
  { type: "setNodeGroups", nodeGroups: [
    { name: "Meta verification", nodeNames: ["Ask OrByte to verify", "Answer verification"], description: "Answers Meta's one-time webhook check; OrByte compares the verify token." },
    { name: "Receive messages", nodeNames: ["Keep exact body", "Store in OrByte", "Answer Meta", "One item per event"], description: "OrByte checks Meta's signature on the exact bytes and stores each message once; replays are ignored." },
    { name: "Recovery sweep", nodeNames: ["Sweep"], description: "Every minute: expires old previews and picks up failed messages, stuck reports and undelivered replies." },
    { name: "Fetch the photo", nodeNames: ["Needs the photo?", "Look up photo", "Download photo", "Store original photo"], description: "Downloads an attendance photo from WhatsApp and stores the original bytes in OrByte." },
    { name: "Conversation", nodeNames: ["Run conversation"], description: "OrByte runs the faculty conversation: menus, attendance, marks, records, confirmations and report requests." },
    { name: "Excel reports", nodeNames: ["Reports to build", "Build Excel report"], description: "OrByte builds and validates each requested Excel workbook; n8n only decides when." },
    { name: "Deliver replies", nodeNames: ["Claim outbox", "Prepare messages", "Text and menus", "Send to WhatsApp", "Result of message", "Acknowledge", "Excel files", "Fetch workbook", "Upload to WhatsApp", "Document message", "Uploaded", "Send document", "Result of document", "Upload failed"], description: "Sends queued replies and Excel files in order and reports each result so OrByte can retry failures." },
    { name: "Record failures", nodeNames: ["Record in OrByte"], description: "Any failed run is recorded in OrByte, shown under Settings." },
  ] },
  { type: "setWorkflowMetadata", description: "OrByte WhatsApp automation: verification, messages, photos, replies, Excel delivery, recovery and errors. The OrByte backend holds all academic data." },
];

// update_workflow takes at most 100 operations per call; each call is atomic.
const all = [...ops, ...tail];
for (let i = 0; i < all.length; i += 100) {
  const batch = all.slice(i, i + 100);
  if (OPS_OUT) { mkdirSync(OPS_OUT, { recursive: true }); writeFileSync(join(OPS_OUT, `batch-${i / 100 + 1}.json`), JSON.stringify(batch)); continue; }
  const r = await tool("update_workflow", { workflowId: WORKFLOW_ID, operations: batch,
    versionName: "OrByte automation build", versionDescription: `OrByte WhatsApp automation, ${nodes.length} nodes (part ${i / 100 + 1}).` });
  console.log(typeof r === "string" ? r.slice(0, 600) : JSON.stringify(r).slice(0, 600));
}
console.log(`Orbyte workflow ${WORKFLOW_ID}: ${nodes.length} nodes, ${ops.filter((o) => o.type === "addConnection").length} connections.`);
for (const name of missing) console.log(`Credential not found yet: ${name}. Create it in n8n, then re-run to attach it.`);
