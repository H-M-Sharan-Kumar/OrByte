# OrByte

A faculty workspace for attendance, academic marks, student records, timetables and Excel reports. Faculty can use it from the website or from WhatsApp, and both work on the same data.

- **Website and API:** Next.js (`src/`), PostgreSQL through Drizzle (`src/db`, `drizzle/`).
- **WhatsApp:** Meta Cloud API → n8n workflow "Orbyte" (`n8n/`) → OrByte API. n8n only passes messages along; OrByte decides every reply and stores every record.
- **Attendance photos:** read with Gemini (`GEMINI_API_KEY`) or Claude (`ANTHROPIC_API_KEY`). A reading is only a preview: nothing is saved until the faculty member checks it and confirms. The original photo is always kept.
- **Excel:** built by the API (ExcelJS), downloaded on the website or sent as a `.xlsx` document on WhatsApp.

## Quick start (Docker)

```powershell
Copy-Item .env.example .env      # then fill in the three required secrets
docker compose up -d --build
docker compose exec n8n node /orbyte-n8n/provision.mjs
docker compose exec -it app node scripts/create-faculty.mjs --name "Your Name" --email you@college.edu --whatsapp 919876543210
```

Open http://localhost:3000 for the website and http://localhost:5678 for n8n.

See [docs/operations.md](docs/operations.md) for setup, logs, backups, restoring, updates, production on Railway and WhatsApp activation.

## Development without Docker

```powershell
npm ci
npm run db:local      # embedded Postgres on port 5433 (separate terminal)
npm run db:migrate
npm run dev
npm test              # vitest against a throwaway embedded Postgres
```

`.env.local` holds local settings (`DATABASE_URL`, `ORBYTE_SERVICE_TOKEN`, …) and is never committed.
