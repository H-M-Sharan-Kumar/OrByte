// Creates the faculty account, or resets its name/password/WhatsApp number if the email exists.
//   node scripts/create-faculty.mjs --name "Dr. A" --email a@college.edu --whatsapp 919876543210
// Plain Node + pg so it also runs inside the production image (railway ssh / docker compose exec).
// The password comes from FACULTY_PASSWORD or is asked for on the terminal; never a command-line argument.
// Hash format must match src/server/auth.ts hashPassword: scrypt$<salt b64>$<64-byte key b64>.
import { randomBytes, scrypt } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { parseArgs, promisify } from "node:util";
import pg from "pg";

const { values } = parseArgs({ options: { name: { type: "string" }, email: { type: "string" }, whatsapp: { type: "string" } } });
if (!values.name || !values.email) {
  console.error('Usage: node scripts/create-faculty.mjs --name "Name" --email you@college.edu [--whatsapp 919876543210]');
  process.exit(1);
}
const whatsapp = values.whatsapp?.replace(/\D/g, "") || null;
if (whatsapp && !/^\d{10,15}$/.test(whatsapp)) {
  console.error("WhatsApp number must include the country code, digits only, e.g. 919876543210");
  process.exit(1);
}
let password = process.env.FACULTY_PASSWORD;
if (!password) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  password = await rl.question("Password (at least 10 characters): ");
  rl.close();
}
if (password.length < 10) {
  console.error("Password must be at least 10 characters.");
  process.exit(1);
}
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");

const salt = randomBytes(16);
const key = await promisify(scrypt)(password, salt, 64);
const passwordHash = `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
const email = values.email.toLowerCase().trim();

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await client.query(
    `INSERT INTO faculty (name, email, password_hash, whatsapp_number) VALUES ($1, $2, $3, $4)
     ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name, password_hash = EXCLUDED.password_hash, whatsapp_number = EXCLUDED.whatsapp_number`,
    [values.name, email, passwordHash, whatsapp],
  );
  console.log(`Faculty account ready for ${email}${whatsapp ? `, WhatsApp ${whatsapp}` : ""}.`);
} finally {
  await client.end();
}
