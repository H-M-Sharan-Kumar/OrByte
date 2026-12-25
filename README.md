<p align="center"><img src="src/assets/orbyte-mark.png" alt="OrByte logo" width="96"></p>

<h1 align="center">OrByte</h1>

<p align="center"><a href="https://orbyte-app-production.up.railway.app"><b>Live site: orbyte-app-production.up.railway.app</b></a></p>

**A faculty workspace for attendance, academic marks, student records, timetables and Excel reports, usable from the website and from WhatsApp.**

Both channels work on the same data: attendance marked on WhatsApp shows up on the website immediately, and the other way round.

![OrByte dashboard](docs/screenshots/dashboard.png)

## Features

- **Attendance, three ways.** Mark each student, type the USNs of absentees, or upload a photo of the paper attendance sheet.
- **Paper sheet reading.** Gemini (or Claude) reads the photo and shows a preview. Nothing is saved until the faculty member checks it and confirms, and the original photo is always kept.
- **Timetable aware.** Each section's timetable is imported, and today's classes are offered when recording attendance. A scheduled class only counts once it has been recorded. Cancelled and rescheduled classes are kept apart, and there's a staff-wise view too.
- **Academic marks.** Internal assessments, assignments, practicals and semester exams, with maximum-mark checks.
- **Student records.** Search by name, full USN or the last digits, with attendance and marks per student.
- **Excel reports.** The same workbook is available as a download on the website, or sent as a `.xlsx` document on WhatsApp.
- **WhatsApp assistant.** A numbered menu for marking, editing and viewing attendance, entering marks, looking up students and requesting reports. It only answers registered faculty numbers.
- **Dashboard.** Attendance rate, 14-day trends, attendance by section, today's classes and recent activity.

## Screenshots

| Attendance | Excel reports |
|---|---|
| ![Attendance](docs/screenshots/attendance.png) | ![Excel reports](docs/screenshots/reports.png) |

<p align="center"><img src="docs/screenshots/mobile.png" alt="OrByte on a phone" width="300"></p>

## How it fits together

```
WhatsApp ──► Meta Cloud API ──► n8n workflow "Orbyte" ──► OrByte API ──► PostgreSQL
                                                              ▲
Browser ──────────────────────────────────────────────────────┘
```

- **OrByte (Next.js)** holds the rules and the data. It decides every WhatsApp reply and stores every record.
- **n8n** only passes WhatsApp messages to OrByte and delivers the replies and documents back. It stores no academic data.
- **PostgreSQL** holds everything, including the original attendance photos and generated Excel files.

| Part | Built with |
|---|---|
| Website and API | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4 |
| Database | PostgreSQL 18 with Drizzle ORM |
| Automation | n8n, WhatsApp Cloud API |
| Sheet reading | Google Gemini, or Anthropic Claude |
| Excel | ExcelJS |
| Tests | Vitest against a real embedded PostgreSQL |
| Deployment | Docker Compose, or Railway |

## Quick start with Docker

You need Docker Desktop.

```powershell
git clone https://github.com/H-M-Sharan-Kumar/OrByte.git
cd OrByte
Copy-Item .env.example .env
```

Fill in the three required values in `.env`: `POSTGRES_PASSWORD`, `ORBYTE_SERVICE_TOKEN` and `N8N_ENCRYPTION_KEY`. Generate each one with:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Then start everything, load the n8n workflow and create your login:

```powershell
docker compose up -d --build
docker compose exec n8n node /orbyte-n8n/provision.mjs
docker compose exec -it app node scripts/create-faculty.mjs --name "Your Name" --email you@college.edu --whatsapp 919876543210
```

Open http://localhost:3000 for OrByte and http://localhost:5678 for n8n. Under **Academic Setup**, add the academic year, sections, subjects and student lists. Each import shows a preview before anything is saved.

## Development without Docker

```powershell
npm ci
npm run db:local      # embedded PostgreSQL on port 5433 (keep it running)
npm run db:migrate
npm run dev           # http://localhost:3000
npm test              # 42 tests against a throwaway database
```

Local settings go in `.env.local`, which is never committed.

## Configuration

Every setting is listed in [`.env.example`](.env.example). The optional ones:

| Variable | What it turns on |
|---|---|
| `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_ACCESS_TOKEN` | The WhatsApp assistant |
| `GEMINI_API_KEY` (or `ANTHROPIC_API_KEY`) | Reading photos of paper attendance sheets |

Without them, the website works fully. Only WhatsApp and photo reading stay off.

## Project layout

```
src/app/         pages and the /api/v1 routes
src/server/      business rules: attendance, marks, timetable, reports, WhatsApp
src/db/          database schema
drizzle/         database migrations (run automatically on start)
n8n/             the n8n workflow and its setup script
scripts/         command-line tools (create a faculty login, migrate)
tests/           Vitest tests
docs/            operations guide and screenshots
```

## Documentation

[docs/operations.md](docs/operations.md) covers starting and stopping, logs, backup and restore, updating, deploying to Railway, and activating WhatsApp with Meta.

## License

OrByte is released under the [MIT License](LICENSE).
