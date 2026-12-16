# Product Requirements Document (PRD)
## Faculty Academic Productivity & Operations Platform

**Version:** 1.0  
**Status:** Initial product baseline  
**Primary user:** College faculty / subject teachers  
**Product type:** Faculty-first SaaS web application

---

## 1. Product vision

Build one integrated academic workspace that reduces the administrative workload of college teachers. Faculty should be able to manage their classes, attendance, student academic records, marks, syllabus progress, reports, presentations and research from one application.

**Core principle: enter information once and reuse it throughout the academic workflow.**

Examples:
- Submitted attendance updates the attendance register, student academic record, attendance analytics and relevant teacher-facing alerts.
- Entered marks update assessment records, performance analytics and relevant teacher-facing alerts.
- Updated lesson progress updates syllabus completion and the teaching plan.
- Reports use authorized, real database records rather than manually recreated or AI-invented data.

## 2. Problem statement

Teachers commonly manage academic work across disconnected spreadsheets, registers, documents and communication channels. This creates duplicate data entry, manual calculations, inconsistent records and time-consuming report preparation.

The platform centralizes faculty-facing academic operations and adds task-specific AI productivity tools.

## 3. Product scope and exclusions

### 3.1 In scope
- Faculty authentication and workspace.
- Faculty profile and assigned academic context.
- Dashboard and timetable.
- Subject and section access.
- Class-session management.
- Attendance through manual, abbreviated-USN text and future WhatsApp channels.
- Student directory and student academic profiles.
- IA, semester, assignment and practical marks.
- Syllabus and lesson progress.
- Student activity records managed by faculty.
- Excel generation/import/export.
- PowerPoint generation.
- Academic research assistance.
- WhatsApp Business integration.
- Reports, notifications, audit history and settings.
- Institution-level configuration and faculty/student data provisioning through a controlled setup process or internal administrative interface.

### 3.2 Out of scope for initial release
- Student login or student dashboard.
- Proctor login or proctor dashboard.
- Parent login.
- Student self-service portal.
- A separate proctor case-management workspace.
- Unofficial automation of personal WhatsApp accounts.
- AI independently writing official attendance or marks without backend validation and faculty confirmation.

Student records remain first-class data entities because faculty need to manage attendance, marks, profiles and activities.

## 4. Users and permissions

### Primary user: Faculty
A faculty member can:
- View only their assigned subjects, sections, timetable and relevant student rosters.
- Take and correct attendance according to institutional policy.
- Enter and manage marks for assigned subjects/sections.
- View relevant student academic profiles.
- Update syllabus and lesson progress for assigned subjects.
- Manage permitted student activity records.
- Generate reports and productivity outputs.
- Connect/use institution-configured integrations where authorized.

### Internal institution configuration
The initial product may use a controlled onboarding/admin process to configure:
- Institution and departments.
- Academic years and semesters.
- Sections and subjects.
- Faculty accounts and assignments.
- Student records and enrollments.
- Timetable and academic calendar.
- Syllabus and grading/attendance policies.
- Institution WhatsApp integration.

This configuration process is not a reason to build a student or proctor-facing application.

## 5. Core product modules

1. Authentication and faculty workspace.
2. Dashboard.
3. My timetable and classes.
4. Attendance.
5. Student directory and profiles.
6. Marks and assessments.
7. Syllabus planner and lesson progress.
8. Student activities.
9. Excel Studio.
10. Presentation Studio.
11. Research Studio.
12. WhatsApp integration.
13. Reports and analytics.
14. Notifications and settings.
15. Audit and file management.

## 6. Application entry and onboarding flow

1. Faculty opens the application.
2. Faculty signs in using institution-provisioned credentials.
3. Authentication service verifies identity.
4. Backend loads faculty profile and authorization context.
5. Backend resolves institution, department, academic year, semester, assigned subjects, sections and timetable.
6. Frontend displays the faculty dashboard.
7. On first login, faculty verifies profile/contact details and notification preferences.
8. Faculty does not manually create their subject or section assignments; these are provisioned through institution setup.

Public unrestricted signup is not required.

## 7. Dashboard requirements

The dashboard should help faculty answer:
- What classes do I have today?
- What academic work is pending?
- Which students need attention?
- What can I do quickly?

### Dashboard components
1. Header: institution identity, academic year/semester context, global search, notifications, help and profile.
2. Welcome area: faculty name, current date and department.
3. Overview cards:
   - Classes scheduled today.
   - Classes completed.
   - Attendance pending.
   - Marks/assessments pending.
   - Syllabus completion.
   - Students requiring academic attention.
4. Today's timetable:
   - Start/end time.
   - Subject and subject code.
   - Section.
   - Classroom, if configured.
   - Class/attendance status.
   - Open class and take-attendance actions.
5. Quick actions:
   - Take attendance.
   - Enter marks.
   - Update syllabus.
   - Generate Excel.
   - Create PPT.
   - Research topic.
   - Open student directory.
6. Student academic overview:
   - Photo/avatar.
   - Full USN.
   - Student name.
   - Attendance percentage.
   - Relevant IA average.
   - Evidence-based attention status.
7. Academic insights:
   - Attendance trend.
   - Assessment performance.
   - Subject averages.
   - Syllabus progress.
8. Recent activity:
   - Attendance submissions.
   - Marks updates.
   - Syllabus updates.
   - Generated files.
9. Upcoming work:
   - Assessments and deadlines.
   - Upcoming classes.
   - Pending teacher tasks.

Dashboard cards and charts must be based on actual authorized data. Avoid unsupported predictions or stigmatizing labels.

## 8. Timetable and class-session workflow

A scheduled timetable entry provides the expected class context. When a teacher opens a scheduled class, the system should preselect:
- Institution.
- Academic year and semester.
- Subject.
- Section.
- Faculty.
- Date/time.
- Classroom, if available.

Each actual lecture must have a class-session record. A class session connects the timetable entry, teacher, subject, section, date, attendance and actual syllabus topics taught.

Class statuses should be configurable but normally include scheduled, conducted, cancelled, rescheduled and extra session.

Attendance and syllabus progress are separate records linked to the same class session.

## 9. Attendance module

### 9.1 Supported modes
- Manual student list/grid.
- Abbreviated-USN text entry.
- Excel import, subject to validation.
- Official WhatsApp Business channel in a later integration phase.

### 9.2 Attendance workflow
1. Faculty opens a scheduled class or selects subject, section and valid date/session.
2. System loads the enrolled roster for that section and academic period.
3. Faculty chooses an attendance input mode.
4. Faculty supplies present or absent identifiers.
5. Parser extracts the mode and suffix list.
6. Backend matches identifiers only against the selected enrolled roster.
7. Backend validates unknown, duplicate and ambiguous identifiers.
8. System calculates attendance statuses and totals.
9. Frontend displays a preview with full USNs, student names and statuses.
10. Faculty edits if needed and confirms.
11. Backend commits attendance transactionally and writes audit history.
12. Attendance register, relevant student records and analytics are updated.

### 9.3 Abbreviated USN requirement
Example full USN: `3BR25AI006`.

The last three digits (`006`) are a convenience suffix. Faculty may enter:
```text
ABSENT:
006, 012, 066, 068
```
Interpretation: listed students are absent; all other enrolled students in the selected class roster are present.

Faculty may alternatively enter:
```text
PRESENT:
001, 002, 003, 004
```
Interpretation: listed students are present; all other enrolled students in the selected class roster are absent.

Default mode should be **ABSENT list**, because it is often faster to list only students who are missing.

The complete USN and immutable student database ID remain canonical. The suffix is not a globally unique identifier and must never be used as the database primary key.

### 9.4 Matching and validation rules
- Match only against students enrolled in the selected section for the selected academic period.
- Preserve leading zeroes: `006` must not become `6`.
- Normalize harmless separators and whitespace.
- Reject duplicate suffixes in one submission.
- Report unknown suffixes; do not silently ignore them.
- If more than one enrolled student matches a suffix, require the complete USN to disambiguate.
- If the submitted suffix matches a student from another section only, report that it is not in the selected roster; do not mark that student.
- Prevent accidental duplicate attendance submission for the same class session.
- Respect attendance locking and correction policy.
- Require teacher review/confirmation before saving.
- Preserve previous values and actor/reason in audit history for corrections.
- Do not infer attendance for students outside the selected roster.

### 9.5 Attendance views
- Take Attendance.
- Attendance Register.
- Absentee List.
- Attendance Analytics/Reports.

Student row fields:
- Photo or initials avatar.
- Full USN.
- Student name.
- Attendance status.
- Optional previous attendance context, if authorized and useful.

## 10. Student directory and profile

### Directory
Support table and grid views, with table as the efficient default.

Search/filter by:
- Full USN.
- Name.
- Section.
- Subject enrollment.
- Academic period.
- Configurable academic indicators.

Suggested table columns:
- Photo/avatar.
- Full USN.
- Student name.
- Section.
- Attendance percentage.
- Relevant IA average.
- Academic attention indicator.
- Actions.

### Student profile
Use a complete profile with tabs:
1. Overview.
2. Attendance.
3. Marks.
4. Assignments.
5. Activities.
6. Academic history.

Overview may show:
- Photo/avatar.
- Full name and USN.
- Department, section and semester.
- Attendance summary.
- Assessment summary.
- Recent verified activities.

Only show personal data necessary for faculty work. Apply field-level access restrictions where appropriate.

## 11. Marks and assessments

Support configurable assessment components:
- IA 1, IA 2, IA 3.
- Semester examination marks/results.
- Assignments.
- Quizzes.
- Practical/lab marks.
- Institution- or subject-specific components.

Workflow:
1. Faculty selects assigned subject and section.
2. Selects assessment and academic period.
3. System loads eligible students.
4. Faculty enters marks, pastes tabular data or imports an approved template.
5. Backend validates maximum marks, allowed precision, enrollment and assessment status.
6. Faculty saves draft or submits.
7. Authorized workflow controls publication/locking and corrections.
8. Analytics are recalculated from saved records.

Do not assume a universal IA formula or pass threshold. Institution/assessment configuration defines maximum marks, weightings and thresholds.

## 12. Syllabus planner

- Upload or access approved syllabus documents.
- Extract units, topics, subtopics, learning objectives and suggested teaching hours.
- Require faculty review/approval before extracted content becomes an approved syllabus.
- Create date-wise teaching plans using timetable, academic calendar, teaching load and topic hours.
- Record planned versus actual teaching.
- Support completed, partially completed, not conducted, rescheduled and extra teaching statuses.
- Recalculate remaining plan when sessions change.
- Calculate progress using approved topic weights or teaching hours, not a simple count of topics.
- Significant official timetable changes require the appropriate approval process.

## 13. Student activities

Faculty may view, record or verify relevant activities according to permissions:
- Projects.
- Hackathons.
- Workshops.
- Certifications.
- Internships.
- Publications.
- Competitions.
- Sports/cultural activities.
- Leadership and volunteering.

Store evidence references and verification status. Do not create student self-service workflows in the initial scope.

## 14. AI Studio

### 14.1 Excel Studio
Generate:
- Daily/monthly/semester attendance.
- Subject-wise attendance.
- Absentee lists.
- Low-attendance reports.
- IA and semester marks sheets.
- Assignment/practical marks.
- Consolidated performance reports.
- Custom filtered workbooks from natural-language requests.

Rules:
- Retrieve real authorized data from backend services.
- Never fabricate student records or marks.
- Validate requested columns and filters.
- Generate through background jobs for larger workbooks.
- Provide preview/download and generation history.
- Use ExcelJS initially.

### 14.2 Presentation Studio
Generate PPTX from:
- Subject/unit/topic.
- Approved syllabus context.
- Uploaded PDF.
- Research paper.
- Faculty prompt.

Workflow:
Prompt/context → outline → teacher review → slide content → diagrams/assets → PPTX generation → preview/download.

Include configurable slide count, theme selection, speaker notes and references. Teacher reviews the result. Use PptxGenJS initially.

### 14.3 Research Studio
Support:
- Topic research.
- Scholarly paper discovery.
- Literature review.
- Paper summaries.
- Methodology comparison.
- Research-gap exploration.
- Citation-backed reports.
- Research-paper-to-PPT workflow.

Use permitted scholarly sources/APIs and web search. Distinguish peer-reviewed publications from preprints. Never fabricate citations or claim a source was reviewed when it was not.

## 15. WhatsApp integration

Use the official Meta WhatsApp Business Platform/Cloud API. Do not automate personal WhatsApp accounts.

Initial model:
- Institution-owned WhatsApp Business account and number.
- Faculty sender numbers verified and mapped to faculty accounts.
- Institution connection configured through a secure onboarding process.
- Backend verifies webhook authenticity, resolves sender/institution, authorizes action and processes messages.
- Attendance is previewed and confirmed before saving.
- Outbound notifications follow current WhatsApp consent, template and messaging-window rules.

The teacher UI should show connection status, enabled capabilities, message/attendance history and integration errors. Do not expose tokens in frontend code.

## 16. Notifications and reports

Notification channels:
- In-app.
- Email.
- WhatsApp where enabled and permitted.

Events may include:
- Attendance submission.
- Attendance shortage threshold.
- Marks submission or publication.
- Assessment deadline.
- Syllabus progress issue.
- Generated file ready.
- Timetable change.

Preferences and institution policies control delivery. Avoid duplicate or excessive messages.

Reports:
- Attendance.
- Marks and assessments.
- Student performance.
- Syllabus progress.
- Assignments.
- Academic summary.

All reports must respect faculty authorization and support preview/export where relevant.

## 17. Non-functional requirements

### Security and privacy
- Institution-level tenant isolation.
- Faculty/resource-level authorization.
- Backend authorization on every protected operation.
- Secure authentication and session handling.
- Rate limiting and request validation.
- Secure file upload and download.
- Secrets in a secrets manager, not source code.
- Encryption in transit and appropriate encryption at rest.
- Audit logs for academic changes.
- Backup and restore testing.
- Retention and deletion policies.
- Review applicable Indian data-protection requirements before production.

### Reliability
- Transactional attendance/marks writes.
- Idempotency for webhook and background-job events.
- Retry only transient failures.
- Dead-letter/error visibility for failed jobs.
- Do not lose academic writes if n8n or an external provider is unavailable.

### Accessibility and usability
- Keyboard-friendly attendance and marks tables.
- Clear loading, empty, success and error states.
- Responsive desktop/tablet layouts.
- Accessible labels and status indicators; do not rely on colour alone.

## 18. Success criteria

A faculty member can:
1. Sign in and see assigned academic context.
2. View today's timetable.
3. Open a class session.
4. Mark attendance using manual controls or abbreviated USN text.
5. Review and confirm attendance.
6. Retrieve attendance register and reports.
7. Open a student profile using full USN or name.
8. Enter and review marks.
9. Track syllabus progress.
10. Generate a real-data Excel report.
11. Generate a PPT.
12. Conduct citation-backed research.
13. Use institution-configured WhatsApp attendance/notifications when enabled.

## 19. Acceptance principle

A module is not complete merely because its screen exists. It is complete only when the end-to-end workflow works, permissions are enforced, data is persisted correctly, errors are handled, audit requirements are met and automated tests pass.
