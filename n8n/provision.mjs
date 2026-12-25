// Loads the OrByte workflows into an n8n instance through n8n's own CLI (same database as the running n8n).
// Used by the Docker n8n container on start, and locally. Idempotent: re-running updates in place.
// Needs: ORBYTE_SERVICE_TOKEN, WHATSAPP_ACCESS_TOKEN (optional until WhatsApp is activated).
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
// N8N_BIN may point at n8n's bin/n8n JS entry (local runs); in the container the `n8n` command is on PATH.
const n8n = process.env.N8N_BIN || "n8n";
const run = (...args) => n8n.endsWith("n8n") && n8n.includes("/")
  ? execFileSync(process.execPath, [n8n, ...args], { stdio: ["ignore", "inherit", "inherit"] })
  : execFileSync(n8n, args, { stdio: ["ignore", "inherit", "inherit"] });

const service = process.env.ORBYTE_SERVICE_TOKEN ?? "";
if (service.length < 32) throw new Error("ORBYTE_SERVICE_TOKEN must be set (at least 32 characters).");
const whatsapp = process.env.WHATSAPP_ACCESS_TOKEN || "not-configured";

const ids = JSON.parse(readFileSync(join(here, "credential-ids.json"), "utf8"));
const tmp = mkdtempSync(join(tmpdir(), "orbyte-n8n-"));
try {
  // Plain values here are encrypted by n8n on import with its N8N_ENCRYPTION_KEY; the file is deleted right after.
  writeFileSync(join(tmp, "credentials.json"), JSON.stringify([
    { id: ids.service.id, name: ids.service.name, type: "httpHeaderAuth", data: { name: "Authorization", value: `Bearer ${service}` } },
    { id: ids.whatsapp.id, name: ids.whatsapp.name, type: "whatsAppApi", data: { accessToken: whatsapp, businessAccountId: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || "" } },
  ]), { mode: 0o600 });
  run("import:credentials", `--input=${join(tmp, "credentials.json")}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

const dir = join(here, "workflows");
run("import:workflow", "--separate", `--input=${dir}`);
for (const file of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
  const { id, name } = JSON.parse(readFileSync(join(dir, file), "utf8"));
  if (process.env.ORBYTE_N8N_ACTIVATE !== "false") run("publish:workflow", `--id=${id}`);
  console.log(`ready: ${name}`);
}
if (whatsapp === "not-configured") console.log("WHATSAPP_ACCESS_TOKEN is not set: messages are processed, but replies cannot reach WhatsApp until it is.");
