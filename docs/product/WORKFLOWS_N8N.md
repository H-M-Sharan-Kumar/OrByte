# Application Workflows and n8n Automation Specification

## 1. Critical boundary

**NestJS is the application backend and authority for academic business logic. n8n is an automation/orchestration layer for bounded external tasks.**

If n8n is unavailable, faculty must still be able to:
- Log in.
- View timetable.
- Mark and retrieve attendance.
- Enter and retrieve marks.
- View student records.
- Update syllabus progress.

n8n must not be the primary database interface, authorization layer, attendance engine or marks engine.

## 2. Application workflows

### WF-APP-01: Faculty login
1. Faculty opens application.
2. Auth service validates credentials/session.
3. Backend resolves faculty and institution context.
4. Backend loads assigned subjects, sections and academic period.
5. Frontend opens dashboard.

### WF-APP-02: Open scheduled class
1. Faculty selects a timetable item.
2. Backend verifies faculty assignment.
3. Backend resolves subject, section, academic period and roster.
4. Backend returns or creates the class-session context according to policy.
5. Frontend opens class workspace with context preselected.

### WF-APP-03: Abbreviated-USN attendance
1. Faculty opens the class session.
2. Faculty chooses ABSENT or PRESENT mode.
3. Faculty enters suffixes, e.g. `006, 012, 066, 068`.
4. Parser extracts mode and suffixes.
5. Backend loads the enrolled roster for that class session.
6. Backend matches suffixes as strings, preserving leading zeroes.
7. Backend reports unknown, duplicate or ambiguous suffixes.
8. Backend calculates the complementary attendance statuses.
9. Frontend displays full USN, name and status for review.
10. Faculty confirms.
11. Backend revalidates and commits in a transaction.
12. Backend writes audit/outbox event.
13. Attendance register and analytics become available.
14. Optional n8n notification workflow is triggered.

### WF-APP-04: Manual attendance
1. Faculty opens session.
2. Backend returns roster.
3. Faculty sets statuses in the grid.
4. Backend validates roster and allowed statuses.
5. Frontend displays summary.
6. Faculty confirms.
7. Backend commits and audits.

### WF-APP-05: Marks entry
1. Faculty selects subject, section and assessment.
2. Backend verifies assignment and assessment window.
3. Backend loads eligible roster and marks.
4. Faculty enters/pastes/imports marks.
5. Backend validates values and maximum marks.
6. Faculty saves draft or submits.
7. Backend persists transactionally and records audit history.
8. Analytics and teacher-facing indicators refresh.

### WF-APP-06: Update syllabus progress
1. Faculty opens subject plan.
2. Selects class session/topic.
3. Records actual topics and status.
4. Backend validates assignment and plan version.
5. Backend saves progress.
6. Backend recalculates weighted completion and remaining plan.
7. Dashboard and reports refresh.

### WF-APP-07: Excel generation
1. Faculty chooses report type or enters a custom request.
2. Backend validates faculty scope and requested fields/filters.
3. Backend creates a job.
4. Worker queries authorized data and generates workbook.
5. File is stored in object storage.
6. Job status is updated.
7. Frontend shows completion and secure download.
8. Optional n8n workflow sends a completion notification.

### WF-APP-08: PPT generation
1. Faculty selects topic/subject/syllabus context and options.
2. Backend validates request.
3. AI creates an outline.
4. Faculty reviews/approves outline where configured.
5. Worker generates slides and diagrams/assets.
6. PPTX is stored.
7. Frontend provides preview/download.
8. Optional n8n notification is sent.

### WF-APP-09: Research
1. Faculty submits topic and research mode.
2. Backend creates research job.
3. Research service searches permitted sources.
4. System stores source metadata and citations.
5. AI prepares synthesis with source traceability.
6. Faculty reviews output.
7. Report is stored/exported.
8. Citations are not fabricated.

## 3. n8n workflow inventory

Use separate, named workflows. Do not create one giant automation.

| ID | Workflow | Trigger | Responsibility |
|---|---|---|---|
| WF-N8N-01 | Attendance notification | Backend outbox/webhook event | Send configured notification after attendance commit |
| WF-N8N-02 | Academic alert notification | Backend event | Deliver threshold-based alert already evaluated by backend |
| WF-N8N-03 | Daily faculty reminders | Schedule Trigger | Request pending tasks from backend and send reminders |
| WF-N8N-04 | WhatsApp inbound orchestration | Backend-verified event | Route permitted inbound message to attendance command flow |
| WF-N8N-05 | Attendance confirmation response | Backend event | Send result/confirmation message |
| WF-N8N-06 | Generated file ready | Job-completed event | Notify faculty that file is ready |
| WF-N8N-07 | Weekly academic summary | Schedule Trigger | Request authorized summary from backend and deliver it |
| WF-N8N-08 | Delivery retry/error | Error Trigger or queue event | Record and retry transient provider failures |
| WF-N8N-09 | Integration health check | Schedule Trigger | Check provider connection and report failure |

## 4. n8n workflow pattern

Example: attendance notification.

```text
Webhook Trigger
      |
Validate Event Shape
      |
HTTP Request: Fetch Authorized Notification Payload
      |
IF: Institution/Faculty Preferences Allow?
      | YES
      v
Switch: Channel
   |                 |
WhatsApp           Email
   |                 |
Provider Request   Provider Request
   |                 |
Check Result       Check Result
   |                 |
HTTP Request: Report Delivery Result to Backend
      |
End
```

### Required node use
- Webhook: backend-originated events.
- Schedule Trigger: reminders and health checks.
- HTTP Request: call secured backend/provider APIs.
- IF/Switch: explicit routing and conditions.
- Code: only for small transformations unavailable in standard nodes.
- Wait: only when a genuine human-response workflow is required.
- Error Trigger: centralized failure handling.

## 5. Workflow contracts

Every n8n workflow must document:
- Unique workflow ID and name.
- Business purpose.
- Trigger type.
- Expected input schema.
- Authentication method.
- Nodes and conditional branches.
- Expected output/result.
- Timeout.
- Retry policy.
- Idempotency strategy.
- Failure notification.
- Data retention/logging policy.
- Test cases.

## 6. Event payload examples

### Attendance committed
```json
{
  "eventId": "uuid",
  "eventType": "attendance.submitted",
  "occurredAt": "2026-12-16T10:00:00Z",
  "institutionId": "uuid",
  "classSessionId": "uuid",
  "facultyId": "uuid",
  "summary": {
    "total": 60,
    "present": 56,
    "absent": 4
  }
}
```

Do not put unnecessary student personal information in a generic event. n8n should fetch a purpose-limited notification payload from the backend when needed.

### Generated file completed
```json
{
  "eventId": "uuid",
  "eventType": "document.completed",
  "institutionId": "uuid",
  "facultyId": "uuid",
  "jobId": "uuid",
  "fileId": "uuid",
  "documentType": "EXCEL"
}
```

The file URL should not be permanently embedded in the event. The backend should provide an authorized short-lived download link or in-app route.

## 7. WhatsApp inbound safety

Preferred path:
1. Meta webhook reaches the NestJS webhook endpoint.
2. NestJS verifies the webhook and deduplicates the provider event.
3. NestJS resolves institution and faculty from the verified sender mapping.
4. Backend parses/validates the command or sends it to a parser service.
5. Attendance preview is produced.
6. Faculty confirmation is required.
7. Backend commits attendance.
8. n8n may deliver outbound response/notification.

Do not allow an arbitrary WhatsApp sender or an n8n workflow to write attendance directly.

Use official Meta WhatsApp Business Platform APIs and comply with current opt-in, template and messaging-window rules.

## 8. Reliability rules

- Use an outbox pattern so committed application changes and event publication remain consistent.
- All inbound provider webhooks must be deduplicated.
- Use idempotency keys for sends and backend commands where possible.
- Retry transient errors with bounded exponential backoff.
- Do not endlessly retry permanent errors such as invalid recipient or rejected template.
- Record provider message IDs and delivery statuses.
- Keep secrets in n8n credentials or a secret manager.
- Restrict n8n webhook endpoints and backend service credentials.
- Avoid sending sensitive academic details unless necessary and permitted.
- Ensure n8n execution data retention is appropriate for student data.
- Monitor failed executions and alert an operator.

## 9. What n8n must not do

- Decide who is authorized to mark attendance.
- Match abbreviated USNs against the authoritative roster.
- Calculate official attendance records independently.
- Write marks directly to PostgreSQL.
- Bypass faculty confirmation.
- Become the source of truth for student or academic data.
- Store long-lived student profiles as a second database.
- Contain all application business logic in Code nodes.
