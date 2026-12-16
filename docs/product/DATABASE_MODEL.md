# Database Model and Data Rules

## 1. Principles

- PostgreSQL is the source of truth.
- Complete USN and immutable student ID are canonical identifiers.
- Abbreviated USN suffixes are lookup conveniences only.
- Academic records must retain academic year/semester context.
- Institution isolation is mandatory, even if the first deployment serves one college.
- Attendance and marks changes must be auditable.
- Avoid storing derived values as authoritative data when they can be safely computed or cached.

## 2. Main domains and entities

### Institution and academic structure
- `institutions`
- `departments`
- `academic_years`
- `semesters`
- `sections`
- `classrooms`
- `academic_calendars`
- `holidays`

### Identity and faculty
- `users`
- `faculty_profiles`
- `faculty_subject_assignments`
- `faculty_section_assignments`
- `sessions` / authentication tables managed by the auth integration
- `roles` and `permissions` as needed

### Students and enrollment
- `students`
- `student_enrollments`
- `student_contacts` where required and permitted
- `student_activity_records`
- `activity_evidence`

### Subjects and timetable
- `subjects`
- `subject_allocations`
- `timetable_entries`
- `class_sessions`
- `class_session_topics`
- `timetable_changes`

### Attendance
- `attendance_records`
- `attendance_submissions`
- `attendance_corrections`
- `attendance_import_jobs`

### Marks
- `assessments`
- `assessment_components`
- `student_marks`
- `mark_correction_requests`
- `mark_history`

### Syllabus and planning
- `syllabi`
- `syllabus_units`
- `syllabus_topics`
- `teaching_plans`
- `lesson_plan_items`

### Integrations and notifications
- `integration_connections`
- `whatsapp_messages`
- `message_templates`
- `notifications`
- `notification_preferences`
- `communication_logs`
- `webhook_events`

### Files, jobs and audit
- `files`
- `background_jobs`
- `audit_logs`
- `outbox_events`
- `import_jobs`

## 3. Important relationships

- Institution has many departments, academic years, users and students.
- Department has many subjects and sections.
- Academic year has semesters and enrollments.
- Student has many enrollments over time.
- Faculty has many subject/section assignments.
- Subject allocation connects subject, faculty, section and academic period.
- Timetable entry creates/defines expected class sessions.
- Class session belongs to one subject, section, faculty and academic period.
- Attendance submission belongs to a class session and submitting faculty.
- Attendance records belong to a class session and student.
- Assessment belongs to subject, section and academic period.
- Student mark belongs to assessment and student.
- Syllabus belongs to subject and academic period/version.
- Lesson plan items/topics connect to class sessions.
- Generated files/jobs belong to the requesting faculty and institution.

## 4. USN storage and suffix matching

Store:
- `students.id`: immutable UUID primary key.
- `students.usn`: complete normalized USN, e.g. `3BR25AI006`.
- Optional derived/search field `usn_suffix`: `006`, if useful for indexed matching.

Rules:
- `usn` must be unique within the institution, or globally if institutional policy guarantees global uniqueness.
- `usn_suffix` is a string of exactly three characters where the institution's USN format applies.
- Preserve leading zeroes.
- Do not make `usn_suffix` unique.
- Match suffixes only inside the roster for the selected class session.
- If multiple roster entries match one suffix, require complete USN.
- Validate the USN pattern using institution-configurable rules rather than hardcoding `3BR25AI` for every institution.

## 5. Attendance data rules

A class session should have at most one active finalized attendance submission unless policy explicitly supports multiple sessions/subgroups.

Suggested fields:
- `attendance_submissions.id`
- `institution_id`
- `class_session_id`
- `submitted_by_faculty_id`
- `input_mode` (`MANUAL`, `ABSENT_SUFFIX_LIST`, `PRESENT_SUFFIX_LIST`, `EXCEL`, `WHATSAPP`)
- `source_reference`
- `status` (`DRAFT`, `PREVIEWED`, `SUBMITTED`, `LOCKED`, `CORRECTED`)
- `submitted_at`
- `confirmed_at`
- `idempotency_key`

Suggested attendance record fields:
- `id`
- `institution_id`
- `class_session_id`
- `student_id`
- `status` (institution-configured enum, initially `PRESENT`, `ABSENT`, optionally `LATE`, `EXCUSED`)
- `created_by`
- `updated_by`
- timestamps
- version/audit reference

Add a unique constraint on `(class_session_id, student_id)` for the active attendance record model. Corrections should preserve prior values in an audit/history table.

## 6. Marks data rules

Assessment configuration must store:
- Assessment name/type.
- Subject and section.
- Academic year/semester.
- Maximum marks.
- Weighting/formula if configured.
- Entry window/status.
- Publication/locking state.

Student marks must be validated against assessment configuration. Do not hardcode IA count, maximum marks or pass thresholds.

## 7. Tenant and authorization boundaries

Every tenant-owned row must be scoped by `institution_id` directly or through a strongly enforced parent relationship.

Every request must also validate faculty assignment to the relevant subject/section/student record.

Use database constraints and, where appropriate, PostgreSQL row-level security as defense in depth. Do not rely solely on hiding frontend controls.

## 8. Data retention and audit

Audit at least:
- Attendance create/update/correction.
- Marks create/update/correction/submission.
- Syllabus approval/progress updates.
- Student activity verification.
- Integration connection changes.
- Sensitive file access where required.

Audit records should capture actor, institution, action, target, timestamp, reason where required, and safe before/after values. Avoid storing secrets or unnecessary sensitive payloads.

## 9. Implemented schema (updated 2026-12-16)

The authoritative schema is `apps/api/prisma/schema.prisma`. It differs from §2 as decided in PHASE_0_REVIEW.md:

- **Terms:** `academic_years` and `semesters` are merged into `academic_terms`, e.g. "2026-27 Odd", with dates and `is_current`. A section carries its `semester_number`.
- **Teaching groups (D4):** `teaching_groups` has three kinds:
  - `SECTION`: the roster is the section's active enrollments.
  - `BATCH`: a lab subgroup of one section; the roster is its explicit members.
  - `ELECTIVE`: crosses sections; the roster is its explicit members.

  Members are stored in `teaching_group_members`. Attendance suffix matching runs only inside the session's teaching-group roster.
- **Allocations:** `subject_allocations` (subject, faculty, teaching group, term) is the only faculty-assignment table. `faculty_subject_assignments` and `faculty_section_assignments` are dropped.
- **Timetable and sessions:**
  - `timetable_entries` are weekly slots.
  - Expected sessions are computed from them, minus `holidays`, inside the term dates.
  - `class_sessions` rows are created lazily, idempotent on (allocation, date, start time), when the faculty opens one. They are `SCHEDULED` (from a slot) or `EXTRA`.
- **Students:** `students.usn` is the canonical identifier, unique per institution. `usn_suffix` (the last 3 characters) is indexed but never unique.
- **Not built yet:** `academic_calendars` (term dates and holidays cover it for now), `classrooms` (the room is free text on the timetable entry) and `timetable_changes`.
