# OrByte deployment runbook

Phase 8 (production readiness). This covers what is built; the checklist at the end lists what still blocks a real launch.

## 1. What runs

| Service | Image target | Port | Notes |
|---|---|---|---|
| PostgreSQL 17 | `postgres:17-alpine` (or a managed database, e.g. RDS in `ap-south-1`) | 5432 | The only stateful service. |
| migrate | `Dockerfile` target `migrate` | – | Runs `prisma migrate deploy`, then exits. Run it before each new API version. |
| api | `Dockerfile` target `api` | 3000 | NestJS. Health: `GET /api/v1/health` (process up), `GET /api/v1/ready` (database reachable). |
| web | `Dockerfile` target `web` | 3001 | Next.js. Proxies `/api/v1/*` to the API, so the browser sees one origin and cookies stay first-party. |
| n8n | self-hosted (D14) | – | See `automation/README.md`. |

Only `web` is exposed. Put a TLS-terminating proxy or load balancer in front of it. The API is reachable only from `web` and from n8n (internal API with a service token).

`API_ORIGIN` (where `web` forwards API calls) is fixed at **build** time, because Next.js bakes rewrites into the build. The default is `http://api:3000`, matching `compose.prod.yml`.

## 2. Configuration

Copy `.env.example` to `.env.production` on the server (never commit it) and set:

- `NODE_ENV=production`. In production the API refuses to start unless `API_BASE_URL` and `WEB_APP_URL` use `https://`, and refuses `SMTP_HOST=console`.
- `API_BASE_URL` and `WEB_APP_URL`: the public `https://` address (the same host, since `web` proxies the API). `TRUSTED_ORIGINS`: the same.
- `BETTER_AUTH_SECRET`: 32+ random characters, unique per environment.
- `TRUSTED_PROXIES`: the address range of the proxies in front of the API (the `web` containers' network, the load balancer), so login rate limits see the real client IP.
- `SMTP_*`, `MAIL_FROM`: a real mail provider.
- Optional: `N8N_*` (automation), `GEMINI_API_KEY` (AI Studio).
- `POSTGRES_PASSWORD` (the database superuser, used only by the postgres container itself) and `APP_DB_PASSWORD` (the `orbyte_app` login that migrations and the API use) for `compose.prod.yml`. Use URL-safe characters: the password goes into a connection URL.

Generate secrets with: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`

## 3. Deploy

Single host (staging UAT, or a small production):

```powershell
docker compose -f compose.prod.yml --env-file .env.production up -d --build
```

Compose starts PostgreSQL, runs `migrate`, then starts `api` only if the migration succeeded, then `web`.

Then load the institution, the first time only. Mount the CSV folder into the `api` container at `/data/institution`, then run:

```powershell
docker compose -f compose.prod.yml exec api node --import @swc-node/register/esm-register scripts/import-academic.ts /data/institution --institution <CODE>            # dry run
docker compose -f compose.prod.yml exec api node --import @swc-node/register/esm-register scripts/import-academic.ts /data/institution --institution <CODE> --commit   # apply
```

Each new faculty member gets a set-password email.

Upgrades: build the new images, run `migrate`, then replace `api` and `web`. Migrations are forward-only, so take a backup first (§4).

## 4. Backups and the restore drill

Nightly backup, keeping 14 days:

```powershell
docker compose -f compose.prod.yml exec -T postgres pg_dump -U orbyte -Fc orbyte > orbyte-$(Get-Date -Format yyyyMMdd).dump
```

Store the dumps off the host, encrypted, in India (DPDP). With a managed database, use its automated backups plus point-in-time recovery instead.

**Restore drill** (do it before launch and every term). Restore into a scratch database, never over production:

```powershell
docker compose -f compose.prod.yml exec -T postgres createdb -U orbyte orbyte_restore
docker compose -f compose.prod.yml exec -T postgres pg_restore -U orbyte -d orbyte_restore --no-owner < orbyte-YYYYMMDD.dump
docker compose -f compose.prod.yml exec -T postgres psql -U orbyte -d orbyte_restore -c "select count(*) from attendance_records; select count(*) from student_marks;"
```

Compare the counts with production, then drop `orbyte_restore`. Write down the date and how long the restore took.

## 5. Monitoring

- Uptime: section 5 of the OrByte n8n workflow checks `/api/v1/ready` through the public URL every 5 minutes and emails the operator once when it fails 3 tries in a row, and once when it recovers (`automation/README.md`). Because that check runs in n8n, also point one external uptime service at the same URL, so an n8n outage does not hide an OrByte outage.
- Every response carries `x-request-id`. Error responses log the same id, so a faculty member's error message can be found in the API log.
- n8n failures email the operator (section 4 of the OrByte workflow).
- The `ai_jobs` and `outbox_events` tables show stuck work: jobs or events that stay unfinished.

## 6. Built-in protections

- Sign-in: 10 attempts a minute per IP; password-reset emails: 3 a minute per IP. Other auth routes: 100 per 10 seconds (Better Auth, production only).
- AI Studio: 40 AI requests an hour per faculty member.
- API responses: `nosniff`, `DENY` framing, `no-referrer`, `no-store`; no `x-powered-by`.
- Containers run as the unprivileged `node` user.
- Tenant isolation, two layers (D12):
  1. Every query is scoped to the signed-in faculty member's institution and allocations. `test/tenancy.e2e-spec.ts` checks that 14 read routes and 6 write routes return 404 across institutions, even when the two institutions share subject codes and USNs.
  2. PostgreSQL row-level security on the 18 tables that carry `institution_id`. Each request stamps its database connection with the faculty member's institution, so a query that forgot the institution filter still sees only that institution's rows, and writes into another institution are refused. Sign-in, the importer, the outbox relay and n8n's internal endpoints run unstamped and see all rows. `test/rls.e2e-spec.ts` covers the stamp and the policies; CI also reruns the whole e2e suite as a non-superuser so the policies are enforced on every route.
  - **RLS never applies to a superuser.** `compose.prod.yml` therefore creates a plain owner role, `orbyte_app` (`deploy/postgres-init.sh`), and both migrations and the API connect as it. With a managed database, create the same kind of role (owner of the database and the `public` schema, not superuser, no BYPASSRLS) and use it in `DATABASE_URL`. The init script runs only on an empty volume; for an existing database, run its three statements once by hand and reassign table ownership with `REASSIGN OWNED BY orbyte TO orbyte_app`.
  - Not covered by RLS: child tables without an `institution_id` column (for example enrollments, timetable entries, record versions); they are reached only through their scoped parents.

The rate limits are kept in memory per process. With more than one API instance, move them to Redis.

## 7. Before go-live (owner sign-off)

| Item | Status |
|---|---|
| Tenant isolation test suite | Done (app-level scope, D12) |
| PostgreSQL row-level security as a second layer (D12) | Done (needs the non-superuser `orbyte_app` login in production) |
| Load test (target: a whole department taking attendance in the same 10 minutes) | **Not done** |
| Restore drill on the real host | **Not done** (procedure in §4) |
| Uptime alerting | Built (n8n section 5); needs the public URL, SMTP credential and publishing. Add an external check too (§5). |
| DPDP privacy review and retention policy (students may be under 18) | **Owner / legal** |
| n8n licence check for multi-institution use | **Owner / legal** |
| n8n moved from n8n Cloud to self-hosted in India (D14) | **Not done** |
| AI: Gemini processes prompts outside India. Prompts carry no student data (checked by a test), only subject, topic and request text. | Owner to accept |
| Staging UAT with real faculty | **Not done** |
| Hosting choice and registry (D14: AWS `ap-south-1`) | Owner |
