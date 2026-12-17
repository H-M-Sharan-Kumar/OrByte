-- D12 second isolation layer: PostgreSQL row-level security on every table with institution_id.
-- The API sets app.institution_id per connection checkout (src/prisma/client.ts). When it is unset (sign-in,
-- the importer, the outbox relay, n8n internal endpoints, migrations) rows are not filtered.
-- RLS does not apply to superusers or BYPASSRLS roles: production must connect as a plain owner role (DEPLOYMENT.md).

ALTER TABLE "academic_terms" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "academic_terms" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "academic_terms"
  USING (NULLIF(current_setting('app.institution_id', true), '') IS NULL OR "institution_id" = NULLIF(current_setting('app.institution_id', true), '')::uuid);

ALTER TABLE "ai_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_jobs" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ai_jobs"
  USING (NULLIF(current_setting('app.institution_id', true), '') IS NULL OR "institution_id" = NULLIF(current_setting('app.institution_id', true), '')::uuid);

ALTER TABLE "assessments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "assessments" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "assessments"
  USING (NULLIF(current_setting('app.institution_id', true), '') IS NULL OR "institution_id" = NULLIF(current_setting('app.institution_id', true), '')::uuid);

ALTER TABLE "attendance_records" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attendance_records" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "attendance_records"
  USING (NULLIF(current_setting('app.institution_id', true), '') IS NULL OR "institution_id" = NULLIF(current_setting('app.institution_id', true), '')::uuid);

ALTER TABLE "attendance_submissions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attendance_submissions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "attendance_submissions"
  USING (NULLIF(current_setting('app.institution_id', true), '') IS NULL OR "institution_id" = NULLIF(current_setting('app.institution_id', true), '')::uuid);

ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_logs" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "audit_logs"
  USING (NULLIF(current_setting('app.institution_id', true), '') IS NULL OR "institution_id" = NULLIF(current_setting('app.institution_id', true), '')::uuid);

ALTER TABLE "class_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "class_sessions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "class_sessions"
  USING (NULLIF(current_setting('app.institution_id', true), '') IS NULL OR "institution_id" = NULLIF(current_setting('app.institution_id', true), '')::uuid);

ALTER TABLE "departments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "departments" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "departments"
  USING (NULLIF(current_setting('app.institution_id', true), '') IS NULL OR "institution_id" = NULLIF(current_setting('app.institution_id', true), '')::uuid);

ALTER TABLE "faculty_profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "faculty_profiles" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "faculty_profiles"
  USING (NULLIF(current_setting('app.institution_id', true), '') IS NULL OR "institution_id" = NULLIF(current_setting('app.institution_id', true), '')::uuid);

ALTER TABLE "holidays" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "holidays" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "holidays"
  USING (NULLIF(current_setting('app.institution_id', true), '') IS NULL OR "institution_id" = NULLIF(current_setting('app.institution_id', true), '')::uuid);

ALTER TABLE "outbox_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "outbox_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "outbox_events"
  USING (NULLIF(current_setting('app.institution_id', true), '') IS NULL OR "institution_id" = NULLIF(current_setting('app.institution_id', true), '')::uuid);

ALTER TABLE "sections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sections" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "sections"
  USING (NULLIF(current_setting('app.institution_id', true), '') IS NULL OR "institution_id" = NULLIF(current_setting('app.institution_id', true), '')::uuid);

ALTER TABLE "student_marks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "student_marks" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "student_marks"
  USING (NULLIF(current_setting('app.institution_id', true), '') IS NULL OR "institution_id" = NULLIF(current_setting('app.institution_id', true), '')::uuid);

ALTER TABLE "students" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "students" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "students"
  USING (NULLIF(current_setting('app.institution_id', true), '') IS NULL OR "institution_id" = NULLIF(current_setting('app.institution_id', true), '')::uuid);

ALTER TABLE "subject_allocations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "subject_allocations" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "subject_allocations"
  USING (NULLIF(current_setting('app.institution_id', true), '') IS NULL OR "institution_id" = NULLIF(current_setting('app.institution_id', true), '')::uuid);

ALTER TABLE "subjects" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "subjects" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "subjects"
  USING (NULLIF(current_setting('app.institution_id', true), '') IS NULL OR "institution_id" = NULLIF(current_setting('app.institution_id', true), '')::uuid);

ALTER TABLE "syllabi" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "syllabi" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "syllabi"
  USING (NULLIF(current_setting('app.institution_id', true), '') IS NULL OR "institution_id" = NULLIF(current_setting('app.institution_id', true), '')::uuid);

ALTER TABLE "teaching_groups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "teaching_groups" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "teaching_groups"
  USING (NULLIF(current_setting('app.institution_id', true), '') IS NULL OR "institution_id" = NULLIF(current_setting('app.institution_id', true), '')::uuid);
