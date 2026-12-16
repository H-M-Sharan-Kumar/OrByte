# OrByte

Faculty-first academic platform: attendance, marks, syllabus progress and reports for faculty, with WhatsApp and email automation.
The product specification lives in [docs/product](docs/product/README.md). Start with [PHASE_0_REVIEW.md](docs/product/PHASE_0_REVIEW.md), which records the approved architecture and decisions D1 to D16.

## Status

Phase 1 (foundation) of the [roadmap](docs/product/PHASE_0_REVIEW.md#6-phased-roadmap) is done:
- NestJS 12 API with Prisma 7 on PostgreSQL 17
- Better Auth email/password sign-in, with no public sign-up
- the faculty profile endpoints
- health checks
- unit and end-to-end tests, and CI

The web app is waiting on the design direction (FRONTEND_SPEC; decision D15).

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
pnpm db:seed      # demo institution + faculty@demo.orbyte.local (password: SEED_FACULTY_PASSWORD)
pnpm dev          # API on http://localhost:3000/api/v1
```

Try it:

```powershell
curl http://localhost:3000/api/v1/health
```

Sign in with `POST /api/v1/auth/sign-in/email`, then call `GET /api/v1/faculty/me` with the returned cookie.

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
