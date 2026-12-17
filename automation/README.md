# n8n automation

n8n is the delivery and orchestration layer only (see `docs/product/WORKFLOWS_N8N.md`). Academic rules live in NestJS.

All automation lives in **one n8n workflow, "OrByte"** (`evZwN1p39tHFkHaO`, built, **inactive**), with four separate sections. Each section has its own trigger and node group, and the node names are prefixed with the section number:

| Section | Trigger | Former ID |
|---|---|---|
| 1 · Event notifications | Webhook `POST /webhook/orbyte-events` | WF-N8N-01 |
| 2 · Daily reminders | Schedule Mon–Sat 07:30 IST | WF-N8N-03 |
| 3 · WhatsApp inbound relay | WhatsApp trigger | WF-N8N-04 |
| 4 · Error alerts | Error Trigger (fires on any failure in this workflow) | WF-N8N-08 |
| 5 · Uptime alerts | Schedule, every 5 minutes | (Phase 8 monitoring) |

The earlier separate workflows (`vRCD8o7cLMIxRTWL`, `NV2384da4lHdLsB0`, `glTKEGxeU7hZDOHl`, `GZKq5my7x0Xbrqlr`) are archived. The legacy prototype "FacultyFlow - WhatsApp assistant" (`aYxM1nn1kN6Y403P`) is inactive and superseded. Archive it once OrByte is live.

Trade-off of one workflow: publishing or deactivating affects all five sections together. Section 3 needs the WhatsApp Business credential and faculty phone numbers in the import (`faculty.csv` column `phone`); without them, disable the section 3 trigger node before publishing.

## How the backend and n8n talk

- **Backend → n8n (events).** Every business change writes an `outbox_events` row in the same transaction. `OutboxRelay` (apps/api/src/integrations) polls every 5 s when `N8N_EVENTS_WEBHOOK_URL` is set and POSTs `{eventId, eventType, occurredAt, institutionId}`: ids only, never student data. Headers: `x-orbyte-event-id`, `x-orbyte-timestamp` (unix seconds), `x-orbyte-signature: sha256=<hex HMAC-SHA256 of "<timestamp>.<body>" with N8N_SIGNING_SECRET>`. A 2xx marks the event dispatched. 408/429/5xx/network errors retry with backoff (15 s doubling, max 1 h, 8 tries). Other 4xx are permanent (no retry).
- **n8n → backend (internal API).** `/api/v1/internal/*` with `Authorization: Bearer <N8N_SERVICE_TOKEN>`. Returns 404 if no token is configured and 401 if the token is wrong.
  - `GET notifications/:eventId` → `{deliver, channel, recipient{name,email}, subject, text, url}`. The backend decides whether to send, to whom and what.
  - `POST notifications/:eventId/delivery` with `{channel: email|whatsapp, status: sent|failed|skipped, providerMessageId?, error?}` → recorded in the audit log.
  - `GET reminders/daily?date=YYYY-MM-DD` → `{reminders: [{recipient, subject, text, url, pending}]}`.

## Activation order (one time)
1. Backend `.env`: set `N8N_EVENTS_WEBHOOK_URL` (the production URL of section 1's webhook, path `orbyte-events`), `N8N_SIGNING_SECRET` (≥ 32 chars) and `N8N_SERVICE_TOKEN` (≥ 32 chars).
2. n8n: create the Variable `ORBYTE_SIGNING_SECRET` (same value as `N8N_SIGNING_SECRET`). Create the credentials `OrByte backend service token` (Custom Auth, header `Authorization: Bearer <N8N_SERVICE_TOKEN>`), `OrByte SMTP` and, for section 3, `OrByte WhatsApp Business`.
3. Fill the placeholders: API base URL and sender in "1 · Settings", "2 · Settings" and "3 · Normalize inbound message", plus the operator address in "4 · Email the operator".
4. Deactivate FacultyFlow before enabling section 3 (they share the WhatsApp trigger). If WhatsApp is not set up yet, disable "3 · WhatsApp inbound".
5. Fill in "5 · Settings" (public URL) and the sender and operator address in "5 · Email the operator".
6. Publish "OrByte".

## Section 1 · Event notifications
- **Trigger:** Webhook `POST /webhook/orbyte-events`, responds through a node.
- **Nodes:** OrByte settings → Verify signature (Code: HMAC + 5-minute freshness) → Signature valid? → Accept event (202) → Fetch notification (3 retries) → Should deliver? → Email the faculty member (SMTP, 3 retries) → Report delivered / Report failed (error output).
- **Conditions:** an invalid or stale signature returns 401 and stops the run. `deliver: false` ends quietly.
- **Error handling:** an email failure is reported to the backend as `failed`. A backend fetch failure fails the run (→ section 4). The outbox does not resend after a 202, so delivery is at most once per event.
- **Retention:** successful runs are not stored.
- **Tests:** a valid signed event sends one email and records `notification.sent`; a wrong signature gets 401 with no backend call; a 5-minute-old timestamp gets 401; an event type the backend does not notify on (deliver=false) sends nothing.

## Section 2 · Daily reminders
- **Trigger:** Schedule, cron `0 30 7 * * 1-6` (Mon–Sat 07:30, Asia/Kolkata).
- **Nodes:** OrByte settings → Fetch reminders (3 retries) → One item per faculty member (Split Out `data.reminders`) → Email the reminder (SMTP, 3 retries, continue on error).
- **Conditions:** no reminders means no items and nothing is sent. The backend lists classes from the last 7 days that ended without attendance, plus draft assessments.
- **Error handling:** one failed email doesn't stop the others. A failed fetch fails the run (→ section 4).
- **Tests:** a faculty member with a missed class gets one email naming it; a faculty member with nothing pending gets none.

## Section 4 · Error alerts
- **Trigger:** Error Trigger. n8n fires it automatically when any section of this workflow fails (production runs only).
- **Action:** emails the operator the workflow, failed node, error message and execution link.

---

## Section 5 · Uptime alerts

| Field | Value |
|---|---|
| Purpose | Tell the operator when OrByte stops answering, and when it recovers. |
| Trigger | Schedule, every 5 minutes (workflow timezone Asia/Kolkata). |
| Nodes | 5 · Settings (public URL) → 5 · Check OrByte is ready (HTTP GET `/api/v1/ready`, no auth) → 5 · Status changed? (Code) → 5 · Email the operator. |
| What it proves | The check goes through the public URL, so it covers the proxy, the web app, the API and the database (`/ready` runs `SELECT 1`). |
| Conditions | A failure counts only after 3 tries 5 s apart (10 s timeout each). The Code node keeps the last state in workflow static data and passes an item only when it changes: one "OrByte is DOWN" email, then one "OrByte is back up" email with the outage start time. |
| Retry | The email node tries 3 times; if it still fails, section 4 alerts. |
| Limits | Static data persists only in active (published) runs, so a manual test run always starts from "up". The probe runs inside n8n: if n8n itself is down, nothing alerts. Add an external free check (any uptime service on the same URL) once a public address exists. |
| Data | None: the response is `{status, checks}` only. |

## Section 3 · WhatsApp inbound relay

| Field | Value |
|---|---|
| Purpose | Relay inbound WhatsApp messages from faculty to the NestJS backend, and relay the backend's reply back to the sender. |
| Trigger | WhatsApp Trigger, field `messages`. Status updates are limited to `failed`. |
| Input schema | Meta Cloud API `messages` webhook value: `metadata.phone_number_id`, `messages[0].{id, from, type, text.body}`. |
| Auth (inbound) | Meta → n8n is verified by the WhatsApp Trigger node, using credential `WhatsApp OAuth account`. |
| Auth (to backend) | Templated custom auth credential `OrByte backend service token`, a scoped service token for `/api/v1/internal/whatsapp/*` only. |
| Auth (outbound) | Credential `OrByte WhatsApp Business` (WhatsApp API). **Must be created in n8n.** |
| Nodes | 1. WhatsApp inbound → 2. Normalize inbound message (Set) → 3. Is an inbound message? (IF) → 4. Forward to OrByte backend (HTTP POST) → 5. Backend returned a reply? (IF) → 6. Send backend reply (WhatsApp). The HTTP error output goes to 7. Send "service unavailable" (WhatsApp). |
| Conditions | Node 3: the message id and sender are non-empty, otherwise end silently (delivery-status events). Node 5: `data.reply.text` is non-empty, otherwise end (the backend chose not to reply). |
| Output | At most one WhatsApp text reply to the sender. |
| Timeout | 15 s per backend call, 180 s per execution. |
| Retry | Backend call: 3 tries, 2 s apart. After the last failure, the sender gets the fixed "Nothing was saved" message. |
| Idempotency | Header `Idempotency-Key` = WhatsApp message id (`wamid…`). The backend must dedupe on it, so retries and Meta redeliveries never double-process. |
| Failure notification | The sender is told that nothing was saved. The operator is alerted by section 4. |
| Data retention | Successful executions are not saved. Failed executions are saved for debugging and must be pruned per the retention policy. |
| What it must never do | Parse commands, match USNs, check authorization, compute attendance/marks, or write to the database. |

### Backend contract (built: `apps/api/src/integrations/whatsapp.module.ts`)

`POST /api/v1/internal/whatsapp/inbound`

Headers:
- `Idempotency-Key: <wamid>`
- service-token auth

Request:
```json
{ "source": "n8n:OrByte", "providerMessageId": "wamid…", "receivedAt": "ISO-8601", "event": { "metadata": {}, "contacts": [], "messages": [] } }
```

Response `200`:
```json
{ "data": { "reply": { "text": "Preview: 60 students, 4 absent … Reply CONFIRM to save." } } }
```

`reply` may be `null`, in which case nothing is sent. A repeated `Idempotency-Key` returns the original response.

Commands faculty can send (the backend parses them; n8n never does):
- `ABSENT: 006, 012` or `PRESENT: …` (3-character endings or full USNs) previews attendance for the class that started most recently today and still needs it. `ABSENT: NONE` means everyone is present.
- `CLASSES` lists today's classes; `2 ABSENT: 006` picks class 2.
- `CONFIRM` saves the latest preview through the same confirm path as the web app (audit and outbox included). `CANCEL` discards it.
- `HELP` lists the commands.

Unknown numbers get no reply. Replies carry USNs only, never student names. Each message is stored in `whatsapp_messages` with its reply (retention: see the DPDP item in DEPLOYMENT.md).

The backend owns all of the following:
- mapping the sender to faculty
- the command grammar (`ABSENT:` / `PRESENT:` suffix lists, full USNs)
- roster matching
- the preview → `CONFIRM` flow
- the transactional commit and audit

### Test cases
1. A text message from a mapped faculty number goes to the backend once, and the reply is delivered.
2. A delivery-status event (no `messages`) ends at node 3, with no backend call.
3. When the backend is down, 3 retries are followed by the "Nothing was saved" message, and no data is written.
4. When Meta redelivers the same `wamid`, the backend returns the cached response and no second preview or commit happens.
5. When the backend returns `reply: null`, no message is sent.
6. A non-text message (image) is forwarded. The backend decides the reply (e.g. "only text commands are supported").

See "Activation order" above.
