# Implementation Plan and Claude Code Operating Instructions

## 1. Development approach

Build incrementally as a modular monolith. Each phase must finish with working functionality, tests, documentation and owner review.

Claude Code is the primary coding agent, but it must not make unresolved product, security or visual-design decisions silently.

## 2. Suggested phases

### Phase 0 — Repository and product understanding
- Read every document in `docs/product/`.
- Summarize product vision and exclusions.
- Identify contradictions, missing decisions and dependencies.
- Propose architecture and repository structure.
- Ask the owner only the decisions that materially block implementation.

**Gate:** Owner approves the implementation plan.

### Phase 1 — Foundation
- Monorepo and tooling.
- Docker development environment.
- PostgreSQL and Prisma.
- NestJS API foundation.
- Next.js application shell.
- Authentication and faculty context.
- Logging, configuration and error handling.
- CI and test scaffolding.

**Gate:** Faculty can authenticate in local/staging environment; migrations and tests run reproducibly.

### Phase 2 — Academic context
- Institution/department/year/semester/section/subject data.
- Faculty assignments.
- Student records and enrollment.
- Timetable.
- Class-session model.

**Gate:** Authorized faculty sees only assigned academic context and the correct class roster.

### Phase 3 — Attendance
- Manual attendance grid.
- Abbreviated-USN ABSENT/PRESENT parser.
- Roster-scoped suffix matching.
- Preview and confirmation.
- Duplicate/unknown/ambiguous validation.
- Attendance register and correction audit.
- Excel export.

**Gate:** End-to-end attendance tests pass, including leading-zero and ambiguity cases.

### Phase 4 — Marks and student profiles
- Student directory.
- Student profile.
- Assessment configuration.
- Marks entry/import.
- Marks validation and history.
- Performance indicators.

**Gate:** Faculty can enter and retrieve correct marks with authorization and audit controls.

### Phase 5 — Syllabus and reports
- Syllabus extraction/review.
- Lesson plans.
- Class-session topic progress.
- Weighted syllabus progress.
- Reports and analytics.

**Gate:** Planned/actual progress is accurate and explainable.

### Phase 6 — Faculty productivity
- Excel Studio.
- Presentation Studio.
- Research Studio.
- Background job status and secure file storage.
- Generated history.

**Gate:** Generated outputs use real authorized data and are downloadable only by authorized users.

### Phase 7 — Integrations and automation
- Meta WhatsApp onboarding/webhook.
- Resend or approved email provider.
- n8n deployment and workflow exports.
- Delivery logs and error handling.
- Notification preferences.

**Gate:** Core academic workflows continue to work when n8n/provider services are unavailable.

### Phase 8 — Production readiness
- Security review.
- Tenant isolation tests.
- Load/performance tests.
- Backup/restore verification.
- Monitoring and alerting.
- Data retention/privacy review.
- Staging UAT and production deployment.

## 3. Claude Code mandatory working protocol

Before coding:
1. Read all product documents.
2. Inspect the existing repository and preserve working code.
3. Report current state and proposed changes.
4. Identify missing information.
5. Ask focused questions if an unresolved decision blocks safe implementation.
6. Do not ask questions already answered in the documentation.
7. Do not invent credentials, API keys, domains or Figma links.

During coding:
1. Work in small, reviewable tasks.
2. Keep frontend, backend, database and automation boundaries explicit.
3. Use migrations; do not manually mutate production databases.
4. Add tests with each feature.
5. Update API and architecture docs when contracts change.
6. Use environment variables/secrets manager for credentials.
7. Do not commit secrets.
8. Do not add dependencies without explaining why.
9. Do not silently change the selected stack.
10. Keep n8n workflows exported as version-controlled JSON with documentation.

After each task:
1. Run relevant tests, lint and type checks.
2. Summarize files changed.
3. Report commands and test results.
4. Identify known limitations.
5. Ask for approval before moving to a major next phase.

## 4. Frontend/Figma-specific protocol

Before frontend styling or detailed UI implementation, Claude Code must ask the owner focused questions based on `FRONTEND_SPEC.md`.

It must:
- Ask in small batches, maximum 3–5 related questions.
- Wait for answers.
- Record decisions in `FRONTEND_DECISIONS.md`.
- Ask whether the owner wants to create Figma designs first or wants wireframes prepared for approval.
- Request the Figma file/page or approved frame references.
- Use the configured Figma integration to inspect approved designs where available.
- Not invent colours, fonts, spacing, visual themes or layout styling.
- Build one approved screen or coherent screen group at a time.
- Compare implementation with the approved Figma design.
- Request owner review before extending a newly chosen design pattern across the application.

If Figma MCP is not connected or cannot access the selected file, report that limitation and ask the owner how to proceed. Do not pretend to have inspected the design.

## 5. Attendance-specific test cases

At minimum test:
- `006` matches full USN ending in `006`.
- Leading zero is preserved.
- ABSENT mode marks listed students absent and only roster complement present.
- PRESENT mode marks listed students present and only roster complement absent.
- Unknown suffix is flagged.
- Duplicate suffix is flagged.
- Ambiguous suffix requires full USN.
- Suffix from another section is not matched.
- Empty input does not silently mark everyone present or absent.
- Wrong session/subject is rejected.
- Unauthorized faculty is rejected.
- Duplicate submission is prevented.
- Confirmation is required.
- Retry/idempotency does not create duplicate records.
- Correction preserves prior value and actor/reason.

## 6. Definition of done

A feature is done only when:
- Requirements and acceptance criteria are met.
- Authorization is enforced server-side.
- Data model and migration are correct.
- Error/loading/empty/success states exist.
- Automated tests pass.
- API documentation is updated.
- Audit and logging requirements are met.
- No secrets are committed.
- Owner has reviewed the result where required.
