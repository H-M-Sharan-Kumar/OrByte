# API Specification
## Faculty Academic Productivity Platform

**API style:** REST, JSON, versioned under `/api/v1`  
**Backend:** NestJS  
**Database access:** Prisma  
**Contract:** Generate and maintain OpenAPI documentation from the implementation.

This is an initial endpoint contract. Claude Code must reconcile it with the final database model and produce complete DTO schemas before implementation.

---

## 1. API conventions

### Base path
`/api/v1`

### Authentication
Use secure server-managed sessions/cookies or the selected Better Auth integration. Do not store long-lived authentication secrets in browser local storage.

### Standard response
Successful single-resource response:
```json
{
  "data": {},
  "meta": {
    "requestId": "request-id"
  }
}
```

Collection response:
```json
{
  "data": [],
  "meta": {
    "page": 1,
    "pageSize": 25,
    "total": 100,
    "requestId": "request-id"
  }
}
```

Error response:
```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "The request could not be processed.",
    "details": [],
    "requestId": "request-id"
  }
}
```

Use appropriate HTTP status codes. Do not expose stack traces, SQL errors, secrets or internal provider responses.

### Common rules
- Validate all inputs on the server.
- Enforce institution and faculty scope on every protected request.
- Use pagination for collections.
- Use ISO 8601 timestamps and explicit timezone handling.
- Use decimal/integer-safe representation for marks as appropriate.
- Preserve leading zeroes in USN suffixes.
- Use idempotency keys for operations that may be retried.
- Use optimistic concurrency/version checks for sensitive edits where useful.
- Never trust institution, faculty, section or student IDs supplied by the client without authorization checks.

## 2. Authentication and faculty

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/auth/session` | Current session and faculty context |
| POST | `/auth/logout` | End session |
| POST | `/auth/forgot-password` | Start password recovery |
| POST | `/auth/reset-password` | Complete password recovery |
| GET | `/faculty/me` | Get faculty profile |
| PATCH | `/faculty/me` | Update permitted profile fields |
| GET | `/faculty/me/academic-context` | Assigned academic year, semester, subjects and sections |
| GET | `/faculty/me/permissions` | Current effective permissions |

Authentication-specific endpoints may be delegated to Better Auth, but the application must expose a consistent frontend integration.

## 3. Dashboard

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/dashboard/summary` | Overview cards and pending counts |
| GET | `/dashboard/today` | Today's timetable/classes |
| GET | `/dashboard/attention` | Evidence-based academic indicators |
| GET | `/dashboard/recent-activity` | Recent faculty actions |
| GET | `/dashboard/upcoming-tasks` | Deadlines and pending tasks |

Dashboard data must be derived from authorized academic records. Do not create a separate, inconsistent copy of academic truth.

## 4. Academic configuration and assignments

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/academic-years` | List available academic years |
| GET | `/semesters` | List available semesters |
| GET | `/departments` | List authorized departments |
| GET | `/sections` | List assigned sections |
| GET | `/subjects` | List assigned subjects |
| GET | `/subject-assignments` | Faculty subject/section assignments |
| GET | `/academic-calendar` | Calendar, holidays and key dates |

These are primarily read endpoints for the faculty application. Institution configuration writes may be performed by a controlled setup process or internal admin interface.

## 5. Timetable and class sessions

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/timetable` | Retrieve timetable with filters |
| GET | `/timetable/today` | Today's scheduled classes |
| GET | `/class-sessions` | Search class sessions |
| POST | `/class-sessions` | Create permitted extra session |
| GET | `/class-sessions/:sessionId` | Session details |
| PATCH | `/class-sessions/:sessionId/status` | Update session status |
| GET | `/class-sessions/:sessionId/roster` | Enrolled roster for session |

The roster endpoint must resolve the correct academic period and section enrollment.

## 6. Attendance

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/attendance/parse` | Parse abbreviated-USN or structured text into a preview proposal |
| POST | `/class-sessions/:sessionId/attendance/preview` | Validate and preview attendance |
| POST | `/class-sessions/:sessionId/attendance/confirm` | Commit confirmed attendance |
| GET | `/class-sessions/:sessionId/attendance` | Retrieve attendance for a session |
| PATCH | `/attendance/:attendanceRecordId` | Correct a record under policy |
| POST | `/attendance/:attendanceRecordId/correction-request` | Request a correction if approval is required |
| GET | `/attendance/register` | Historical attendance register |
| GET | `/attendance/absentees` | Absentee list |
| GET | `/attendance/analytics` | Attendance metrics |
| POST | `/attendance/imports` | Start attendance import |
| GET | `/attendance/imports/:jobId` | Import job status |

### Attendance parse request
```json
{
  "sessionId": "class-session-id",
  "mode": "ABSENT",
  "text": "ABSENT: 006, 012, 066, 068"
}
```

### Parse/preview response
```json
{
  "data": {
    "sessionId": "class-session-id",
    "mode": "ABSENT",
    "matched": [
      {
        "studentId": "student-id",
        "fullUsn": "3BR25AI006",
        "studentName": "Student Example",
        "status": "ABSENT"
      }
    ],
    "unmatchedSuffixes": [],
    "duplicateSuffixes": [],
    "ambiguousSuffixes": [],
    "summary": {
      "total": 60,
      "present": 56,
      "absent": 4
    },
    "requiresConfirmation": true
  }
}
```

### Attendance confirmation request
```json
{
  "previewId": "short-lived-server-preview-id",
  "idempotencyKey": "unique-client-generated-key",
  "confirmation": true
}
```

The server must revalidate the preview/session/roster before committing. Do not trust client-calculated totals or client-supplied student statuses without validation.

### Abbreviated USN rules
- `006` is a string, not an integer.
- Match against the selected class roster only.
- Full USN and student ID are canonical.
- If suffix match is ambiguous, require full USN.
- Unknown and duplicate suffixes must be returned as explicit validation results.
- The backend determines the complement set for PRESENT/ABSENT mode.

## 7. Students

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/students` | Search/filter authorized student roster |
| GET | `/students/:studentId` | Student overview |
| GET | `/students/:studentId/attendance` | Student attendance history |
| GET | `/students/:studentId/marks` | Student marks |
| GET | `/students/:studentId/assignments` | Assignment records |
| GET | `/students/:studentId/activities` | Activities and verification |
| GET | `/students/:studentId/academic-history` | Historical academic data |
| POST | `/students/imports` | Start authorized student import |
| GET | `/students/imports/:jobId` | Import status and errors |

Student IDs in paths must be checked against the faculty's authorized scope.

## 8. Marks and assessments

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/assessments` | List configured assessments |
| GET | `/assessments/:assessmentId` | Assessment details |
| GET | `/assessments/:assessmentId/marks` | Marks grid |
| PUT | `/assessments/:assessmentId/marks/draft` | Save marks draft |
| POST | `/assessments/:assessmentId/marks/submit` | Submit marks |
| POST | `/assessments/:assessmentId/marks/import` | Import marks |
| GET | `/assessments/:assessmentId/analytics` | Assessment analytics |
| POST | `/marks/:markId/correction-requests` | Request correction |
| GET | `/marks/:markId/history` | Audit/history |

Validate maximum marks, assessment status, eligible roster and configured precision. The server computes averages and indicators using configured rules.

## 9. Syllabus and lesson planning

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/syllabus` | List assigned approved syllabi |
| GET | `/syllabus/:syllabusId` | Syllabus details |
| POST | `/syllabus/:syllabusId/extract` | Start document extraction |
| POST | `/syllabus/:syllabusId/review` | Approve/reject extracted structure |
| GET | `/teaching-plans` | List teaching plans |
| GET | `/teaching-plans/:planId` | Plan details |
| PATCH | `/class-sessions/:sessionId/topics` | Record actual topics taught |
| GET | `/syllabus/progress` | Progress summary |

## 10. Student activities

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/activity-categories` | List categories |
| GET | `/student-activities` | Search permitted activity records |
| POST | `/student-activities` | Create faculty-managed activity |
| PATCH | `/student-activities/:activityId` | Update activity |
| POST | `/student-activities/:activityId/verify` | Verify/reject activity |
| GET | `/student-activities/:activityId` | Activity details |

## 11. AI Studio and generated files

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/ai/excel-jobs` | Request Excel generation |
| POST | `/ai/presentation-jobs` | Request PPT generation |
| POST | `/ai/research-jobs` | Request research task |
| GET | `/ai/jobs/:jobId` | Job status |
| GET | `/ai/jobs` | Faculty generation history |
| POST | `/ai/jobs/:jobId/cancel` | Cancel if supported |
| GET | `/files/:fileId/download` | Authorized file download |
| GET | `/ai/saved-projects` | Saved outputs/projects |

Long-running work should return `202 Accepted` with a job ID. Use a secure download route or short-lived signed URL after authorization.

## 12. WhatsApp integration

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/integrations/whatsapp/status` | Connection status |
| POST | `/integrations/whatsapp/onboarding` | Start supported onboarding |
| POST | `/integrations/whatsapp/test` | Send authorized test message |
| GET | `/integrations/whatsapp/messages` | Message history |
| GET | `/integrations/whatsapp/attendance-history` | WhatsApp attendance history |
| GET | `/webhooks/whatsapp` | Meta webhook verification challenge |
| POST | `/webhooks/whatsapp` | Receive Meta webhook events |

Verify Meta webhook signatures/authenticity as required by the current API. Deduplicate inbound events. Do not expose access tokens to the browser.

## 13. Reports and notifications

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/reports/catalog` | Available reports |
| POST | `/reports/jobs` | Generate report |
| GET | `/reports/jobs/:jobId` | Report status |
| GET | `/notifications` | In-app notifications |
| PATCH | `/notifications/:notificationId/read` | Mark read |
| GET | `/notification-preferences` | Read preferences |
| PATCH | `/notification-preferences` | Update preferences |

## 14. Audit and operational endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/audit/my-activity` | Faculty-visible activity history |
| GET | `/health` | Liveness |
| GET | `/ready` | Readiness including critical dependencies |

Do not expose institution-wide audit data to ordinary faculty.

## 15. API implementation requirements

Claude Code must:
1. Produce OpenAPI documentation.
2. Generate typed frontend API clients or shared contracts.
3. Add DTO/schema validation.
4. Add authorization tests for every protected resource family.
5. Add integration tests for attendance and marks transactions.
6. Add idempotency and webhook replay tests.
7. Keep API errors consistent.
8. Document pagination, sorting and filtering.
9. Avoid returning unnecessary student personal data.
