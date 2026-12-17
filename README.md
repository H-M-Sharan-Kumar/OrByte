# OrByte

Faculty-first academic platform: attendance, marks, syllabus progress and reports for faculty, with WhatsApp and email automation.
The product specification lives in [docs/product](docs/product/README.md). Start with [PHASE_0_REVIEW.md](docs/product/PHASE_0_REVIEW.md), which records the approved architecture and decisions D1 to D16.

## Status

Phases 1 to 6 of the [roadmap](docs/product/PHASE_0_REVIEW.md#6-phased-roadmap) are done, plus the n8n integration (Phase 7, except the WhatsApp inbound endpoint). Phase 8 production setup is in place (images, hardening, tenant-isolation tests); the go-live checklist in [DEPLOYMENT.md](docs/product/DEPLOYMENT.md#7-before-go-live-owner-sign-off) lists what is still open.

**Phase 1, foundation:**
- NestJS 12 API with Prisma 7 on PostgreSQL 17
- Better Auth email/password sign-in, with no public sign-up
- health checks, tests and CI

**Phase 2, academic context:**
- terms, sections, batches and elective groups, students and enrollments, subjects, allocations, timetable, holidays
- lazily created class sessions
- an operator CSV import with a dry run
- faculty APIs: academic context, timetable, class sessions, roster, calendar, students; each faculty sees only their own groups

**Phase 3, attendance:**
- short-USN entry (`ABSENT: 006, 012`) and full-USN entry, checked against the class roster
- a saved preview, then an explicit, repeat-safe confirm
- corrections with a reason inside a window (D2), keeping the full history
- the register, absentees, low-attendance analytics and an Excel export
- an audit log and outbox events

**Phase 4, marks:** assessments, drafts with optimistic revisions, paste import, submit, corrections with history, analytics.

**Phase 5, syllabus and reports:**
- the approved syllabus per subject, loaded by the operator import (`syllabus.csv`; AI extraction waits for decision D10)
- topics taught per class session (completed or partly done), audited
- a teaching plan computed from the timetable: planned date per topic, a forecast for unfinished topics, hours behind, an at-risk flag and a plain explanation; progress is weighted by hours
- a reports catalog with Excel exports: attendance register, assessment marks, syllabus progress (generated on request; no job queue yet)

**Phase 6, AI Studio** (Gemini, decision D10; set `GEMINI_API_KEY` to turn the AI steps on):
- Excel: four workbook templates over real records (attendance summary, absentees, low attendance, attendance and marks). AI only turns a plain request into a template and filters, which the faculty checks before building.
- Presentations: AI drafts an outline (optionally from a class's syllabus or a research search); the faculty edits it; OrByte builds the PPTX with speaker notes in a light or navy style.
- Research: paper search through OpenAlex, peer-reviewed vs preprint labels, and an AI summary that may cite only the papers found (anything else is rejected). References on research slides come from the search results, never from the model.
- Student names and records are never put in a prompt; an e2e test checks every prompt.
- Jobs run in the API process and are kept as history with their files (no queue or object storage yet).

**Automation:** a signed outbox relay to n8n and an internal API for it. The n8n side is described in [automation/README.md](automation/README.md).

**Web app** (`apps/web`, Next.js), styled per [FRONTEND_DECISIONS.md](docs/product/FRONTEND_DECISIONS.md):
- sign in, forgot password and reset password
- the app shell (sidebar, or a top bar with a menu on small screens)
- a dashboard with today's classes
- attendance: pick a class by date, enter a short-USN list or tick the roster, check, submit, then correct with a reason inside the window
- the attendance register, with below-75% flags and an Excel download
- timetable: a week at a time, with holidays and attendance buttons
- students: search by USN or name; each student's section, batches and attendance in your classes
- marks: create an assessment (type, maximum, optional pass mark, decimals), enter or paste marks, save drafts, submit, then correct one student at a time with a reason; average, median and below-pass from the server
- syllabus: progress per class against the plan, and each class's teaching plan topic by topic; record topics taught on a class's attendance page
- reports: pick a class or assessment and download Excel
- AI Studio: workbooks, slide outlines to review and build, paper search with summaries, and the files generated



## Run locally

Requires Node 22+ and pnpm 12.

```powershell
pnpm install
Copy-Item .env.example apps/api/.env   # then set BETTER_AUTH_SECRET (32+ random chars)
```

Database, either way:
- Docker: `pnpm db:up` starts Postgres, Redis and Mailpit.
- No Docker: `pnpm db:dev` starts an embedded PostgreSQL 17 on port 5432. Leave it running. Set `SMTP_HOST=console` in `apps/api/.env` to have emails printed to the API log.

```powershell
pnpm --filter @orbyte/api exec prisma migrate deploy
pnpm db:seed      # demo institution, faculty@demo.orbyte.local (password: SEED_FACULTY_PASSWORD) and synthetic academic data
pnpm dev          # API on http://localhost:3000/api/v1, web app on http://localhost:3001
```

Try it:

```powershell
curl http://localhost:3000/api/v1/health
```

Sign in with `POST /api/v1/auth/sign-in/email`, then call `GET /api/v1/faculty/me` with the returned cookie.

## Importing institution data

Operators load academic data from CSV files, one per entity (including `syllabus.csv`: subject, unit, unit_title, topic, hours; re-imports keep topics matched by unit and title). See [apps/api/prisma/demo-data](apps/api/prisma/demo-data) for the format.

```powershell
pnpm --filter @orbyte/api import:academic <folder> --institution <CODE>            # dry run: report only
pnpm --filter @orbyte/api import:academic <folder> --institution <CODE> --commit   # apply
```

The whole import runs in one transaction: if any row has an error, nothing is saved and the report lists the file and row. New faculty get a set-password email after the import commits.

## Production

See [docs/product/DEPLOYMENT.md](docs/product/DEPLOYMENT.md). In short: `docker compose -f compose.prod.yml --env-file .env.production up -d --build` builds the `api`, `web` and `migrate` images from the root `Dockerfile`, migrates, then starts the stack.

## Checks

```powershell
pnpm typecheck; pnpm test; pnpm test:e2e; pnpm build
```

`test:e2e` needs the database running and migrated.

## Layout

| Path | What |
|---|---|
| `apps/api` | NestJS API (modular monolith), Prisma schema and migrations |
| `automation` | n8n workflow contracts (n8n only relays; all academic logic stays in the API) |
| `docs/product` | Product spec, kept current as the project evolves |
