# Phase 0 Review — Architecture, Gaps and Plan

**Status:** Recommendations D2–D16 **approved by the owner on 2026-12-16** ("approve the recommendations"). The spec files have been updated to match. D10 provider: **Gemini**, chosen during Phase 6 under the owner's "do not ask any permission" instruction (2026-12-17) because it has a free API tier; switching providers means changing `apps/api/src/ai/gemini.ts` only. Frontend design direction is recorded in FRONTEND_DECISIONS.md.
**Date:** 2026-12-16
**Inputs:** README, PRD, TECH_STACK, API_SPEC, DATABASE_MODEL, FRONTEND_SPEC, WORKFLOWS_N8N, IMPLEMENTATION_PLAN.

This document records what Phase 0 found. It does not replace the specification. When the owner decides something, the decision goes into the relevant spec file and the item here is marked resolved.

---

## 1. Product understanding

The product is a single-tenant-today, multi-tenant-ready workspace for **faculty only**. Institution data (structure, students, timetable, assignments) is provisioned by an operator, not by faculty. Faculty use that context to run four daily loops: **class session → attendance**, **assessment → marks**, **session → syllabus progress**, and **records → reports/exports**. On top of this sit three AI productivity studios (Excel, PPT, Research) and two delivery channels (email, official WhatsApp). The guiding rule is "enter once, reuse everywhere": attendance, marks and topic progress are written once into PostgreSQL by NestJS; dashboards, profiles, reports, exports and notifications are all read models of those records. AI and n8n never write academic truth. They only propose (AI) or deliver (n8n).

---

## 2. Contradictions between documents

| # | Where | Contradiction | Proposed resolution |
|---|---|---|---|
| C1 | API §6 | `POST /attendance/parse` returns a full preview but no `previewId`. `POST …/attendance/preview` also previews. `confirm` needs a `previewId`. It is unclear which endpoint creates it. | Merge into a single `POST /class-sessions/:id/attendance/preview`. It accepts either `{text}` or `{statuses[]}`, persists an `attendance_submissions` row with status `PREVIEWED` and returns `previewId`. Keep `/attendance/parse` only as a stateless helper for live input feedback, or drop it. |
| C2 | PRD §9.2 step 10, FRONTEND §6 vs API §6 | Faculty may "correct individual status" in the preview, but `confirm` sends only `previewId`. Those edits would be lost. | Any edit creates a new preview revision, so `confirm` always commits exactly what was last previewed. |
| C3 | API parse request | `mode: "ABSENT"` is sent as a field, and the text also contains an `ABSENT:` header. A conflict (field ABSENT, text `PRESENT:`) is undefined. | The text header wins only if the field is absent. If both are present and disagree, return `VALIDATION_ERROR`. Never guess. |
| C4 | PRD §9.4, DB §4 vs FRONTEND §6 | An ambiguous suffix "requires complete USN", yet the UI must explain that "only the last three digits are accepted". | The parser accepts 3-digit suffixes **and** full USNs in the same list. |
| C5 | DB §2 vs API §7, PRD §10 | Assignments are a nav item, a profile tab and the `/students/:id/assignments` endpoint, but there is no assignment entity. Only `assessments` exists. | Model assignments as an assessment `type = ASSIGNMENT`. No separate table. *(D6)* |
| C6 | PRD §4, §6 vs API §7 | Faculty never provision data, yet `POST /students/imports` sits in the faculty API. | Move student/structure imports to the operator provisioning path. *(D3)* |
| C7 | WORKFLOWS §3 (WF-N8N-04) vs WORKFLOWS §1, §7 | WF-N8N-04 routes inbound WhatsApp to the attendance flow through n8n. §7 says NestJS receives, verifies and parses inbound messages, and §1 says attendance must work when n8n is down. | Inbound WhatsApp stays entirely in NestJS. WF-N8N-04 is removed. *(D8)* |
| C8 | IMPLEMENTATION_PLAN Phase 1 vs Phase 7 | Phase 1 ships forgot/reset password, which needs email. The email provider is scheduled for Phase 7. | Add a minimal mailer in Phase 1: console/Mailpit locally, the approved provider in staging. |
| C9 | Phase 5 vs Phase 6 | Phase 5 reports use `POST /reports/jobs`, but BullMQ, S3 and secure file download only arrive in Phase 6. Phase 3 also has "Excel export". | Move the jobs + files + storage infrastructure to the start of Phase 5. Phase 3 register export streams synchronously (small file, no job). |
| C10 | Phase 3 vs Phase 7 | Audit + outbox events are written in Phase 3, but nothing consumes outbox until Phase 7. | This is fine and intended. Create `outbox_events` and write to it from Phase 3 so no history is missing when the relay ships. |
| C11 | TECH_STACK §3 | "Zod on frontend/shared" plus "NestJS DTO validation on API" means two schema systems for one contract, which will drift. | Use Zod as the single source of truth in `packages/contracts`, used by NestJS (e.g. `nestjs-zod`) and by OpenAPI generation. *(D9; this deviates slightly from the stated stack, so it needs approval.)* |
| C12 | DB §2 | `faculty_subject_assignments`, `faculty_section_assignments` and `subject_allocations` overlap. | Keep only `subject_allocations` (subject × section/batch × faculty × academic period). |
| C13 | DB §2 | `attendance_corrections`, `mark_history`, `mark_correction_requests` and `audit_logs` overlap in purpose. | Keep `audit_logs` for the generic trail. Keep row versions (`attendance_record_versions`, `mark_versions`) for exact prior values. Keep `*_correction_requests` only if an approval workflow exists *(D2)*. |
| C14 | README | The docs should live in `/docs/product/` of the repo. They currently live in OneDrive, and `D:\OrByte` is empty. | *(D1)* |
| C15 | FRONTEND §13 Q12 | Asks whether ABSENT is the default mode, but PRD §9.3 already says so. | Treated as answered. It will not be asked again. |

---

## 3. Missing requirements

**Academic model**
- **Electives and lab batches.** A roster is defined as "students enrolled in the selected section". Open/professional electives span sections, and practical/lab classes are split into batches. Without a batch/subgroup entity, suffix matching against "the section" gives wrong results. *(D4)*
- **"Semester" is overloaded.** It can mean the institutional term (odd/even of an academic year) or the student's semester number (1–8). The model must separate `academic_terms` from `section.semester_number`.
- **Attendance statuses beyond PRESENT/ABSENT.** OD (on duty), medical and excused statuses are common. How do they count toward the percentage? *(D5)*
- **Attendance percentage definition.** Is it per subject or overall? Are cancelled and extra sessions included? Which date range applies?
- **The "requires attention" rule is undefined.** It needs institution-configured thresholds, e.g. attendance < X% or IA average < Y. Until defined, the dashboard card has nothing evidence-based to show.
- **Locking windows.** When does attendance lock (same day, N days)? When does a marks entry window close?
- **Outcome-based education (CO/PO mapping, NBA accreditation)** is not mentioned. Assessment components may need CO tagging per question. This must be confirmed as in or out of scope, because adding it later changes the marks schema. *(D16)*

**Roles and approvals**
- Several flows require an approver that does not exist: attendance correction requests, marks correction requests, marks publication/locking, and "significant timetable changes require approval". The only role in v1 is faculty. *(D2)*

**Provisioning**
- Who loads institutions, students, timetables and photos, and in what format? There is no import template, validation report or update semantics (e.g. a student changes section mid-semester). *(D3)*
- Student photos have no source, consent or storage rule.

**Auth**
- Credential delivery is undefined: an invite link, or a temporary password?
- Institutional SSO (Google Workspace / Microsoft) is not mentioned. *(D13)*
- MFA is not mentioned.
- Session lifetime is undefined.

**API gaps**
- n8n needs **internal, service-authenticated endpoints** that are missing from API_SPEC:
  - the notification payload for an event
  - delivery-result reporting
  - daily pending tasks (WF-03)
  - the weekly summary (WF-07)
  - integration health (WF-09)
  - workflow-failure reporting
- No endpoints exist for the per-faculty WhatsApp sender mapping.
- First-login profile verification has no endpoint. It could be `PATCH /faculty/me` plus a `profileVerifiedAt` flag.

**Notifications**
- Recipients are never stated. Faculty only, or also students and parents? This drives WhatsApp opt-in, templates and DPDP consent. *(D7)*

**AI**
- Provider: Gemini (resolved 2026-12-17, see the status line). *(D10)*
- What data may leave the system? "Custom Excel from natural language" must not send student records to the model. The model should only translate the request into a whitelisted query spec, which the backend then executes.
- Research Studio sources are not named, e.g. OpenAlex, Crossref, Semantic Scholar, arXiv, plus which web-search provider.
- PPT "theme selection" is a visual-identity decision and belongs to the owner.

**Non-functional**
- The timezone rule is undefined (IST; academic *dates* stored as local dates, not UTC instants).
- Concrete targets are missing: max roster size, concurrent users, RPO/RTO, retention periods.

---

## 4. Technical risks

| Risk | Why it matters | Mitigation |
|---|---|---|
| **Better Auth + NestJS** | Better Auth is framework-agnostic, but NestJS integration relies on a community adapter. Running it in Next.js instead would split auth authority from business authority. | Phase 1 starts with a time-boxed spike: Better Auth mounted inside NestJS, Next.js calls the API through same-origin rewrites. If the spike fails, report the evidence and ask before switching (TECH_STACK §9). |
| **Cross-origin cookies** (Vercel frontend + AWS API) | Third-party cookie restrictions break sessions across separate domains. | Use one registrable domain, either `app.` + `api.` subdomains or a Next.js `/api` rewrite. |
| **Prisma + PostgreSQL RLS** | RLS needs a per-transaction `set_config`. It is easy to bypass accidentally with pooled connections. | v1 uses a mandatory application-level tenant scope (Prisma client extension + isolation tests). Add RLS as defence in depth in Phase 8. *(D12)* |
| **Suffix ambiguity is real** | Repeaters, lateral entries and mixed electives can share a suffix inside one roster. | Full-USN fallback (C4) plus tests. |
| **Duplicate notifications** | The outbox relay retries, n8n node retries and WF-N8N-08 can all resend the same event. | `eventId` is the dedup key end to end. The backend stores delivery state per `(eventId, channel, recipient)` and rejects repeats. |
| **Student data in n8n execution logs** | By default n8n stores full execution payloads. | Save successful executions: none. Save errors only, with short pruning. Keep payloads purpose-limited (IDs + counts). |
| **n8n licence** | The Sustainable Use License restricts offering n8n itself as a service. A SaaS sold to multiple institutions must be checked. | Legal check before production (TECH_STACK §9). |
| **WhatsApp Cloud API rules** | Business verification, template approval, the 24-hour window and per-message pricing all apply. Confirmation-by-reply must happen inside the window. | NestJS sends conversational replies inside the faculty-initiated window. Templates are needed only for proactive notifications. |
| **India DPDP Act + Rules** | Student personal data, and photos especially. Some first-year students may be under 18. | Privacy review before production, data minimisation in AI/n8n payloads, and a retention policy. |
| **Python worker adds a runtime** | A second language, queue client and deployment exist only for PDF extraction. | Defer it. Try TypeScript text extraction and/or the AI provider's native PDF input first. *(D11)* |
| **Frontend blocked on design** | The spec forbids inventing visual style, but the app shell is in Phase 1. | Run backend-first phases while the design is produced. *(D15)* |
| **Figma access** | The shared link is a Figma **Sites** community file (`/site/`). The Figma connector could not open it. | The owner duplicates the file into their own drafts and shares a `/design/` link the connected account can open. |

---

## 5. Proposed architecture

### 5.1 Runtime components

```mermaid
flowchart LR
  W[Next.js faculty app] -- HTTPS REST, session cookie --> A
  subgraph Core["Core — must work without n8n"]
    A[NestJS API<br/>modular monolith]
    WK[Worker process<br/>same codebase, BullMQ]
    PG[(PostgreSQL<br/>source of truth)]
    R[(Redis<br/>queues only)]
    S3[(S3 files)]
  end
  N[n8n<br/>bounded delivery]
  META[Meta WhatsApp Cloud API]
  MAIL[Email provider]
  AI[AI provider]
  SCH[Scholarly APIs]

  A -- Prisma transactions --> PG
  A -- enqueue --> R --> WK
  WK --> PG
  WK --> S3
  WK --> AI
  WK --> SCH
  A -- signed URLs --> S3
  META -- webhook, signature verified --> A
  A -- conversational replies --> META
  WK -- outbox relay, HMAC-signed --> N
  N -- service token, /internal/* --> A
  N --> META
  N --> MAIL
```

### 5.2 NestJS modules

| Module | Owns | Depends on |
|---|---|---|
| `auth` | Better Auth, sessions | — |
| `tenancy` | Request context (institution, faculty), scope guards | auth |
| `academic-structure` | Institutions, departments, terms, sections, batches, subjects, allocations, calendar | tenancy |
| `students` | Students, enrollments, profile read models | academic-structure |
| `timetable` | Timetable entries, class sessions, status changes | academic-structure |
| `attendance` | Parser, preview revisions, commit, corrections, register, analytics | timetable, students |
| `assessments` | Assessment config, marks draft/submit/lock, versions, analytics | academic-structure, students |
| `syllabus` | Syllabi, topics, teaching plans, session topics, weighted progress | timetable |
| `activities` | Activity records, verification, evidence | students, files |
| `files` | Upload/download, signed URLs | tenancy |
| `jobs` | Job records, status, cancellation | files |
| `ai-studio` | Excel/PPT/Research orchestration and prompt contracts | jobs, domain modules (read only) |
| `reports` | Report catalog and report jobs | jobs, domain modules (read only) |
| `notifications` | In-app notifications, preferences, delivery log | outbox |
| `integrations/whatsapp` | Webhook verify/dedupe, sender mapping, command → attendance preview | attendance |
| `audit` | Append-only audit log | — |
| `outbox` | Transactional event write + relay | — |
| `internal` | Service-token endpoints for n8n (purpose-limited payloads) | notifications, reports |

**Communication rules**
1. A module calls another module's exported service, never its tables.
2. A committing transaction writes the business rows, `audit_logs` and `outbox_events` together. Nothing slow happens inside the request.
3. The outbox relay (worker) dispatches events:
   - to internal BullMQ consumers (in-app notifications, alert evaluation)
   - to n8n through an HMAC-signed webhook, only when external delivery is needed
4. n8n has no database credentials. It uses purpose-limited `/internal/*` reads plus a delivery-result write-back.
5. Workers run the same codebase from a different entrypoint (`apps/worker`), so domain code is shared, not duplicated.

### 5.3 n8n workflow inventory (revised)

Common rules for every workflow:
- The first node after a Webhook verifies the HMAC.
- No workflow ever touches PostgreSQL.
- Every workflow reports its result to the backend.
- The shared error workflow is WF-N8N-08.

| ID | Trigger | Nodes | Conditions | Actions | Error handling |
|---|---|---|---|---|---|
| **WF-N8N-01 Attendance submitted notice** | Webhook `attendance.submitted` | Webhook → verify HMAC → IF valid shape → HTTP GET `/internal/notifications/payload/:eventId` → Switch channel → Email / WhatsApp template → HTTP POST `/internal/deliveries` | Payload `deliver:false` → end. Channel disabled → skip branch. | Notify the faculty member | 4xx: report `FAILED_PERMANENT`, no retry. 5xx/timeout: node retry ×3 with backoff, then `FAILED_TRANSIENT` → WF-08. |
| **WF-N8N-02 Academic alert** | Webhook `academic.alert_raised` (the backend has already evaluated the threshold) | Same pattern as 01 | Same | Deliver the alert to the faculty member | Same as 01 |
| **WF-N8N-03 Daily faculty reminder** | Schedule, 07:30 IST, working days | Schedule → HTTP GET `/internal/reminders/daily` (backend returns only opted-in faculty with pending items) → Split in Batches → Switch channel → send → POST result | Empty list → end | Reminder digest | Per-item failures are reported individually and the batch continues |
| **WF-N8N-06 Generated file ready** | Webhook `document.completed` | Same pattern as 01. The message carries an in-app link, never a file URL. | Preference off → end | Notify the faculty member | Same as 01 |
| **WF-N8N-07 Weekly summary** | Schedule, Monday 08:00 IST | Schedule → HTTP GET `/internal/summaries/weekly` → batches → email → POST result | Opted-out faculty are excluded by the backend | Weekly email | Same as 03 |
| **WF-N8N-08 Delivery retry / error** | Error Trigger (all workflows) | Error Trigger → HTTP POST `/internal/ops/workflow-failures` → IF retryable and attempts < N → Execute Workflow (original) | Permanent error or max attempts → end | Record the failure and alert the operator | Has no error workflow of its own (no loops) |
| **WF-N8N-09 Integration health** | Schedule, every 15 min | Schedule → HTTP GET `/internal/integrations/health` (the backend checks Meta/email with its own credentials, so no provider tokens are duplicated in n8n) → IF degraded → email ops | Healthy → end | Alert the operator | Backend unreachable is itself an alert |

**WF-N8N-04 (inbound WhatsApp): kept as a thin relay, owner request 2026-12-16.** It is built in n8n as "OrByte" (`GZKq5my7x0Xbrqlr`) and is inactive. It forwards the raw event to NestJS with `Idempotency-Key` = message id and sends back the backend's reply. It does no parsing, matching or writes. The contract is in `automation/README.md`. Trade-off: WhatsApp attendance depends on n8n being up, but web attendance does not.

**Removed:** WF-N8N-05 (attendance confirmation reply). The backend's reply is returned through WF-N8N-04 instead.

### 5.4 Existing n8n instance (inspected 2026-12-16, read-only)

- **Instance:** n8n Cloud. n8n Cloud stores data outside India, which affects D14 and data residency for student data. Self-hosting in `ap-south-1` is still the recommendation for production. The cloud instance is fine for development with synthetic data only.
- **Credentials:** one, the `WhatsApp OAuth account` (a WhatsApp Trigger credential).
- **Workflow:** one, "FacultyFlow - WhatsApp assistant (attendance, marks, absentees)" (`aYxM1nn1kN6Y403P`). It has 20 nodes, is **inactive** and was last edited 2026-12-10. It is a prototype against an earlier "FacultyFlow" API, and it conflicts with WORKFLOWS_N8N §1, §7 and §9:
  - Inbound WhatsApp is received by n8n, not NestJS, so there is no backend-side signature verification or event dedupe.
  - Command parsing, USN suffix matching (`endsWith`, any length ≥ 3), the roster complement ("REST PRESENT") and marks validation all run in Code nodes.
  - Attendance and marks are written directly through a shared bot login, with **no preview or faculty confirmation**.
  - Authorization is a hard-coded sender allowlist in a Set node, and the base URL is a temporary tunnel.
  - There is no error workflow and no idempotency, so a repeated webhook could write twice.

  **Plan:** leave it untouched and inactive. It is useful as a record of the command syntax faculty liked: `ATT <course> P<n> ABSENT …`, `MARKS … USN=marks|AB`, `ABSENTEES`. That grammar should be reimplemented in the NestJS attendance parser (D8). Archive the workflow once the NestJS WhatsApp flow ships, with owner approval at that time.

---

## 6. Phased roadmap (adjusted)

| Phase | Scope | Gate |
|---|---|---|
| **0** | This review → owner decisions → spec files updated → `FRONTEND_DECISIONS.md` started | Owner approves |
| **1 Foundation** | pnpm + Turborepo monorepo, Docker Compose (Postgres, Redis, Mailpit), NestJS skeleton (config, requestId logging, error envelope, `/health`, `/ready`), Prisma, `packages/contracts`, **Better Auth spike → auth**, tenancy guard, minimal mailer, GitHub Actions CI. Frontend per D15. | Faculty authenticates locally. Migrations and tests are reproducible. |
| **2 Academic context** | Structure, terms, sections + batches, subjects, allocations, students/enrollments, timetable, calendar, class sessions (lazy creation + computed expected sessions), **operator import CLI with dry-run report**, synthetic seed data | Faculty sees only their allocations and the correct rosters |
| **3 Attendance** | Parser (suffix + full USN), preview revisions, idempotent commit, lock/correction per D2, register, absentees, analytics, sync Excel export, audit + outbox writes | All IMPLEMENTATION_PLAN §5 cases pass, plus the C1–C4 cases |
| **4 Marks + students** | Assessment config (assignments as a type), marks grid, paste/import preview, draft/submit/lock, versions, directory, profile tabs, attention indicators | Correct marks with authorization, audit and concurrency tests |
| **5 Jobs, files, syllabus, reports** | BullMQ worker, S3 + signed URLs, files module, syllabus (manual first, AI extraction behind review), teaching plans, weighted progress, report catalog/jobs | Planned vs actual progress is explainable. Files are downloadable only by authorized users. |
| **6 AI studios** | Excel (templates first, then NL → whitelisted query spec), PPT (outline review → PptxGenJS), Research (named scholarly APIs, citation verification) | No fabricated data or citations, and no student PII sent to AI |
| **7 Integrations** | Outbox relay, self-hosted n8n with workflows as JSON in `automation/workflows`, email, WhatsApp onboarding, webhook, sender mapping, command flow | Core flows pass with n8n and providers stopped. Webhook replay tests pass. |
| **8 Production** | RLS, tenant-isolation suite, load tests, backup/restore drill, monitoring, DPDP review, n8n licence check, staging UAT | Owner sign-off |

**Frontend track (parallel, design-gated):** design questions → Figma frames → screen groups in this order:
1. Login + app shell
2. Attendance
3. Dashboard
4. Students
5. Marks
6. The remaining screens

Each group needs owner review before its pattern spreads to other screens.

---

## 7. Decisions (approved 2026-12-16)

Where the recommendation was phrased as a question, the approved v1 answer is:
- **D4:** support batches and elective groups.
- **D5:** PRESENT/ABSENT only.
- **D13:** no SSO in v1.
- **D16:** OBE out of v1.
- **D8:** amended by the owner. WF-N8N-04 is kept as a thin relay (§5.3).

| ID | Decision | Approved recommendation |
|---|---|---|
| D1 | Repository location | **Resolved 2026-12-16:** `github.com/H-M-Sharan-Kumar/OrByte`, cloned at `D:\OrByte`. The specs now live in `docs/product/`, and the OneDrive copy is retired. |
| D2 | Who approves corrections, marks locking/publication and timetable changes when faculty is the only role | v1: faculty self-correct inside a configurable window, with a mandatory reason and full audit. After lock, only an operator can unlock. An HOD role comes later. |
| D3 | How institution data is provisioned | v1: an operator-run import CLI (CSV/XLSX templates) with a dry-run validation report. Remove `/students/imports` from the faculty API. |
| D4 | Whether electives and lab batches exist | If yes, the roster comes from the subject allocation (section, batch or elective group) |
| D5 | Attendance statuses | PRESENT / ABSENT only, or also OD/EXCUSED? If so, how do they count toward the percentage? |
| D6 | Assignments | An assessment type, with no separate entity |
| D7 | Notification recipients | Faculty only in v1 |
| D8 | WhatsApp inbound | Entirely in NestJS, including conversational replies. n8n handles proactive notifications only. |
| D9 | Validation | Zod as the single schema source |
| D10 | AI provider + data rule | One provider to start. Student records are never sent to the model. |
| D11 | Python document worker | Defer it |
| D12 | Tenant isolation | App-level scope now, RLS in Phase 8 (RLS added 2026-12-17: see DEPLOYMENT.md §6) |
| D13 | Auth method | Better Auth inside NestJS, email + password via invite links. Is institutional SSO needed? |
| D14 | Hosting | AWS `ap-south-1` incl. self-hosted n8n. Frontend on Vercel or AWS under the same domain. Finalise in Phase 8. |
| D15 | Frontend before Figma is ready | Backend phases 1–3 first. Wire UI only for approved screens, with no placeholder styling. |
| D16 | OBE / CO-PO mapping | In or out for v1? |
