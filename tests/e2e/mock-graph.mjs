// TEST ONLY: a local stand-in for the WhatsApp Cloud API (Graph) so n8n can be exercised end to end
// without a Meta account. It is never used in production. Run: node tests/e2e/mock-graph.mjs [port]
import { createServer } from "node:http";

const port = Number(process.argv[2] || 5680);
const sent = [];
const uploads = [];
// JPEG magic bytes followed by filler; OrByte only checks the magic bytes and size.
const photo = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 7)]);
let failNext = 0;

const body = (req) => new Promise((r) => { const c = []; req.on("data", (d) => c.push(d)); req.on("end", () => r(Buffer.concat(c))); });
const json = (res, code, v) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(v)); };

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  if (url.pathname === "/_sent") return json(res, 200, { sent, uploads });
  if (url.pathname === "/_reset") { sent.length = 0; uploads.length = 0; return json(res, 200, {}); }
  if (url.pathname === "/_fail") { failNext = Number(url.searchParams.get("n") || 1); return json(res, 200, {}); }
  if (!(req.headers.authorization ?? "").startsWith("Bearer ")) return json(res, 401, { error: { message: "missing token" } });
  if (url.pathname.startsWith("/files/")) { res.writeHead(200, { "Content-Type": "image/jpeg" }); return res.end(photo); }
  const parts = url.pathname.split("/").filter(Boolean); // [version, id, edge?]
  if (req.method === "GET" && parts.length === 2) return json(res, 200, { id: parts[1], url: `http://localhost:${port}/files/${parts[1]}`, mime_type: "image/jpeg" });
  if (req.method === "POST" && parts[2] === "media") {
    const b = await body(req);
    uploads.push({ bytes: b.length, hasZip: b.includes(Buffer.from([0x50, 0x4b, 0x03, 0x04])), contentType: req.headers["content-type"] });
    return json(res, 200, { id: `media-${uploads.length}` });
  }
  if (req.method === "POST" && parts[2] === "messages") {
    const payload = JSON.parse((await body(req)).toString());
    if (failNext > 0) { failNext--; return json(res, 500, { error: { message: "simulated Graph outage" } }); }
    sent.push(payload);
    return json(res, 200, { messages: [{ id: `wamid.out.${sent.length}` }] });
  }
  json(res, 404, { error: { message: "not mocked" } });
}).listen(port, () => console.log(`mock Graph API on ${port}`));
