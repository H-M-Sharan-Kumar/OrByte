# Technology Stack and Platform Decisions

## 1. Architecture decision

Use a **TypeScript-first modular monolith** for the initial product. Keep the frontend, API and background workers logically separated, but avoid premature microservices.

Python is reserved for document/PDF processing where its ecosystem offers a clear advantage.

## 2. Languages

| Language | Use |
|---|---|
| TypeScript | Frontend, backend, shared contracts, workers, integration code |
| SQL | Database queries, migrations and reporting where needed |
| Python | PDF/document extraction and specialized document processing |
| JavaScript | Small n8n Code-node transformations only when built-in nodes are insufficient |

Do not introduce additional languages without a documented technical reason.

## 3. Recommended stack

| Layer | Choice | Responsibility |
|---|---|---|
| Web frontend | Next.js + React | Faculty application |
| Language | TypeScript | Type-safe frontend |
| Styling | Tailwind CSS | Implementation styling, based on owner-approved design |
| UI primitives | shadcn/ui | Accessible reusable components |
| Icons | Lucide | Icons |
| Backend | NestJS | API and business logic |
| API style | REST + OpenAPI | Frontend/backend contract |
| Database | PostgreSQL | Persistent academic/application data |
| ORM | Prisma | Schema, migrations and typed data access |
| Authentication | Better Auth, subject to compatibility/security review | Faculty identity and sessions |
| Validation | Zod on frontend/shared boundaries; NestJS DTO validation on API | Input validation |
| Background jobs | Redis + BullMQ | Long-running jobs and retries |
| Realtime | NestJS WebSockets when justified | Live job/status updates |
| Excel | ExcelJS | Workbook generation/import |
| PowerPoint | PptxGenJS | PPTX generation |
| PDF/document processing | Python service/worker | Extraction and document processing |
| AI | OpenAI API and/or Gemini API | Parsing, content generation and research assistance |
| File storage | S3-compatible object storage; AWS S3 recommended | Student images, uploads and generated outputs |
| WhatsApp | Meta WhatsApp Business Platform Cloud API | Official messaging |
| Email | Resend or institution-approved provider | Transactional email |
| Automation | n8n | Bounded external workflows |
| Testing | Jest + Supertest + Playwright | Unit, API and end-to-end tests |
| Repository | Git + GitHub | Version control and collaboration |
| Design | Figma + approved Figma MCP workflow | Design source of truth |
| Coding agent | Claude Code | Implementation, testing and repository maintenance |

## 4. Hosting recommendation

Suggested production direction:
- Frontend: Vercel initially, or AWS-hosted Next.js if operational consolidation is preferred.
- API and workers: AWS ECS Fargate.
- Database: Amazon RDS for PostgreSQL.
- Object storage: Amazon S3.
- Redis: Amazon ElastiCache.
- Secrets: AWS Secrets Manager.
- Logs/metrics: Amazon CloudWatch.
- DNS/WAF/CDN: Cloudflare or AWS-native equivalents.

Choose an AWS region based on data-residency, latency, availability and legal requirements. Mumbai (`ap-south-1`) is a reasonable candidate for an India-focused deployment, subject to service availability and compliance review.

For local development use Docker Compose for PostgreSQL, Redis and n8n where appropriate. Do not use production credentials locally.

## 5. Responsibility boundaries

### Next.js
- Renders the faculty UI.
- Calls the NestJS API.
- Handles client-side interaction and form state.
- Must not contain privileged provider secrets or authoritative business rules.

### NestJS
- Owns business rules and authorization.
- Validates attendance and marks.
- Performs database transactions.
- Publishes domain events/outbox records.
- Provides secure file references and job status.
- Owns WhatsApp webhook verification and academic command authorization.

### PostgreSQL
- Source of truth for academic and application records.
- Enforces relational constraints and indexes.
- Stores complete USNs, not only abbreviated suffixes.

### Redis + BullMQ
- Queues long-running Excel/PPT/PDF/research tasks.
- Handles job status and retry policies.
- Must not be the permanent source of truth.

### n8n
- Sends external notifications.
- Runs scheduled reminders.
- Orchestrates bounded integrations.
- Handles delivery retries and operational workflows.
- Must not own core academic rules or write attendance/marks directly.

### AI providers
Built with **Gemini** (`generateContent`, JSON output validated with zod) per D10. Model, base URL and key come from `GEMINI_MODEL`, `GEMINI_BASE_URL`, `GEMINI_API_KEY`. Scholarly search uses OpenAlex (no key).

- Interpret faculty text.
- Assist with content generation and research.
- Return structured proposals.
- Must not bypass deterministic backend validation or faculty confirmation for official academic changes.

## 6. Architecture pattern

```text
Next.js Faculty Web App
          |
          | HTTPS / REST
          v
      NestJS API
          |
    +-----+----------------------+
    |            |               |
    v            v               v
 PostgreSQL   Redis/BullMQ    Provider APIs
    |            |               |
    |            v               |
    |       Worker Processes      |
    |       - Excel               |
    |       - PPT                 |
    |       - PDF                 |
    |       - Research            |
    |                            |
    +---- Domain Events/Outbox ---+
                    |
                    v
                   n8n
                    |
          +---------+---------+
          |                   |
       WhatsApp              Email
```

## 7. Monorepo structure

```text
faculty-platform/
  apps/
    web/                    # Next.js
    api/                    # NestJS
    worker/                 # BullMQ workers (TypeScript)
  services/
    document-worker/        # Python PDF/document processing, if needed
  packages/
    database/               # Prisma schema/client/migrations
    contracts/              # Shared API schemas/types
    ui/                     # Shared frontend components
    config/                 # Shared lint/TypeScript configuration
  automation/
    workflows/              # Exported n8n workflow JSON
    README.md
  docs/
    product/
      PRD.md
      TECH_STACK.md
      API_SPEC.md
      DATABASE_MODEL.md
      FRONTEND_SPEC.md
      WORKFLOWS_N8N.md
      IMPLEMENTATION_PLAN.md
  infrastructure/
    docker/
    deployment/
  tests/
  .env.example
  docker-compose.yml
  README.md
```

## 8. Environment management

Use separate environments:
- Local development.
- Shared development/test.
- Staging.
- Production.

Keep secrets in environment-specific secret stores. `.env.example` contains names and descriptions only, never real credentials.

## 9. Decisions that must be validated before implementation

Claude Code must check current package compatibility and official documentation before pinning versions, especially for:
- Better Auth with the selected NestJS architecture.
- Prisma version and PostgreSQL support.
- Figma MCP tool availability and supported operations.
- Meta WhatsApp Cloud API onboarding and template rules.
- n8n deployment, webhook security and licensing/hosting requirements.

Do not silently replace a chosen technology. If a blocker is found, explain the evidence and ask the owner before changing the stack.

## 10. Phase 1 implementation notes (2026-12-16)

These are the versions verified and adopted in Phase 1, and where the build differs from the sections above. Each change keeps the chosen technology and only adjusts tooling around it.

| Area | Adopted | Why |
|---|---|---|
| Backend | NestJS 12.7 (ESM-only) | current stable |
| ORM | Prisma 7.10 with `@prisma/adapter-pg`; config in `prisma.config.ts` | Prisma 8 is still a release candidate |
| Auth | Better Auth 1.7 mounted in NestJS through `@thallesp/nestjs-better-auth` 2.8 | D13; global session guard, `@AllowAnonymous()` for public routes |
| Validation | Zod 4 with a small in-house `ZodPipe` | D9; `nestjs-zod` does not support Nest 12 yet |
| Tests | **Vitest + unplugin-swc + Supertest instead of Jest** | Nest 12 is ESM-only; this follows the official NestJS SWC/Vitest recipe |
| TypeScript | 6.x | the peer range of `nestjs-better-auth` (^5.9 or ^6) |
| Local DB without Docker | `embedded-postgres` 17 (`pnpm db:dev`), dev/test only | Docker Desktop's engine would not start on the development PC |
| Dev email | `SMTP_HOST=console` prints mail to the API log; refused in production | no Mailpit without Docker |
| Monorepo | pnpm workspaces only; no Turborepo yet | one app so far; add it when `apps/web` and the worker exist |
| Lint | not set up yet | add ESLint with `apps/web` |
