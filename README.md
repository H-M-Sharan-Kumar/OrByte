# OrByte

Faculty-first academic platform: attendance, marks, syllabus progress and reports for faculty, with WhatsApp and email automation.
The product specification lives in [docs/product](docs/product/README.md). Start with [PHASE_0_REVIEW.md](docs/product/PHASE_0_REVIEW.md), which records the approved architecture and decisions D1 to D16.

## Status

Phases 1 to 3 of the [roadmap](docs/product/PHASE_0_REVIEW.md#6-phased-roadmap) are done.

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

**Web app** (`apps/web`, Next.js), styled per [FRONTEND_DECISIONS.md](docs/product/FRONTEND_DECISIONS.md):
- sign in, forgot password and reset password
- the app shell (sidebar, or a top bar with a menu on small screens)
- a dashboard with today's classes
- attendance: pick a class by date, enter a short-USN list or tick the roster, check, submit, then correct with a reason inside the window
- the attendance register, with below-75% flags and an Excel download
- timetable: a week at a time, with holidays and attendance buttons
- students: search by USN or name; each student's section, batches and attendance in your classes
- marks: create an assessment (type, maximum, optional pass mark, decimals), enter or paste marks, save drafts, submit, then correct one student at a time with a reason; average, median and below-pass from the server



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

Operators load academic data from CSV files, one per entity. See [apps/api/prisma/demo-data](apps/api/prisma/demo-data) for the format.

```powershell
pnpm --filter @orbyte/api import:academic <folder> --institution <CODE>            # dry run: report only
pnpm --filter @orbyte/api import:academic <folder> --institution <CODE> --commit   # apply
```

The whole import runs in one transaction: if any row has an error, nothing is saved and the report lists the file and row. New faculty get a set-password email after the import commits.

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
