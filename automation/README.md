# n8n automation

n8n is the delivery and orchestration layer only (see `docs/product/WORKFLOWS_N8N.md`). Academic rules live in NestJS.

| ID | n8n name | n8n id | Status |
|---|---|---|---|
| WF-N8N-01 | OrByte – Event notifications | `vRCD8o7cLMIxRTWL` | Built, **inactive**. Backend side done (outbox relay + internal API). |
| WF-N8N-03 | OrByte – Daily reminders | `NV2384da4lHdLsB0` | Built, **inactive**. Backend side done. |
| WF-N8N-04 | OrByte | `GZKq5my7x0Xbrqlr` | Built, **inactive**. Waits for the backend inbound endpoint. |
| WF-N8N-08 | OrByte – Errors | `glTKEGxeU7hZDOHl` | Built, **inactive**. Error workflow for all of the above. |

## How the backend and n8n talk

- **Backend → n8n (events).** Every business change writes an `outbox_events` row in the same transaction. `OutboxRelay` (apps/api/src/integrations) polls every 5 s when `N8N_EVENTS_WEBHOOK_URL` is set and POSTs `{eventId, eventType, occurredAt, institutionId}`: ids only, never student data. Headers: `x-orbyte-event-id`, `x-orbyte-timestamp` (unix seconds), `x-orbyte-signature: sha256=<hex HMAC-SHA256 of "<timestamp>.<body>" with N8N_SIGNING_SECRET>`. A 2xx marks the event dispatched. 408/429/5xx/network errors retry with backoff (15 s doubling, max 1 h, 8 tries). Other 4xx are permanent (no retry).
- **n8n → backend (internal API).** `/api/v1/internal/*` with `Authorization: Bearer <N8N_SERVICE_TOKEN>`. Returns 404 if no token is configured and 401 if the token is wrong.
  - `GET notifications/:eventId` → `{deliver, channel, recipient{name,email}, subject, text, url}`. The backend decides whether to send, to whom and what.
  - `POST notifications/:eventId/delivery` with `{channel: email|whatsapp, status: sent|failed|skipped, providerMessageId?, error?}` → recorded in the audit log.
  - `GET reminders/daily?date=YYYY-MM-DD` → `{reminders: [{recipient, subject, text, url, pending}]}`.

## Activation order (one time)
1. Backend `.env`: set `N8N_EVENTS_WEBHOOK_URL` (WF-N8N-01's production webhook URL, path `orbyte-events`), `N8N_SIGNING_SECRET` (≥ 32 chars) and `N8N_SERVICE_TOKEN` (≥ 32 chars).
2. n8n: create the Variable `ORBYTE_SIGNING_SECRET` (same value as `N8N_SIGNING_SECRET`). Create the credentials `OrByte backend service token` (Custom Auth, header `Authorization: Bearer <N8N_SERVICE_TOKEN>`) and `OrByte SMTP`.
3. Fill the "OrByte settings" placeholders (API base URL, sender) and the operator address in WF-N8N-08.
4. Publish **WF-N8N-08 first**, then set it as the Error workflow of 01, 03 and 04 (n8n refuses an unpublished error workflow).
5. Publish WF-N8N-01 and WF-N8N-03.

## WF-N8N-01 — Event notifications
- **Trigger:** Webhook `POST /webhook/orbyte-events`, responds through a node.
- **Nodes:** OrByte settings → Verify signature (Code: HMAC + 5-minute freshness) → Signature valid? → Accept event (202) → Fetch notification (3 retries) → Should deliver? → Email the faculty member (SMTP, 3 retries) → Report delivered / Report failed (error output).
- **Conditions:** an invalid or stale signature returns 401 and stops the run. `deliver: false` ends quietly.
- **Error handling:** an email failure is reported to the backend as `failed`. A backend fetch failure fails the run (→ WF-N8N-08). The outbox does not resend after a 202, so delivery is at most once per event.
- **Retention:** successful runs are not stored.
- **Tests:** a valid signed event sends one email and records `notification.sent`; a wrong signature gets 401 with no backend call; a 5-minute-old timestamp gets 401; an event type the backend does not notify on (deliver=false) sends nothing.

## WF-N8N-03 — Daily reminders
- **Trigger:** Schedule, cron `0 30 7 * * 1-6` (Mon–Sat 07:30, Asia/Kolkata).
- **Nodes:** OrByte settings → Fetch reminders (3 retries) → One item per faculty member (Split Out `data.reminders`) → Email the reminder (SMTP, 3 retries, continue on error).
- **Conditions:** no reminders means no items and nothing is sent. The backend lists classes from the last 7 days that ended without attendance, plus draft assessments.
- **Error handling:** one failed email doesn't stop the others. A failed fetch fails the run (→ WF-N8N-08).
- **Tests:** a faculty member with a missed class gets one email naming it; a faculty member with nothing pending gets none.

## WF-N8N-08 — Errors
- **Trigger:** Error Trigger (set as the Error workflow of every OrByte workflow).
- **Action:** emails the operator the workflow, failed node, error message and execution link.

The legacy prototype "FacultyFlow - WhatsApp assistant" (`aYxM1nn1kN6Y403P`) is inactive and superseded by WF-N8N-04. Archive it once OrByte is live.

---

## WF-N8N-04 — OrByte (WhatsApp inbound relay)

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
| Timeout | 15 s per backend call, 60 s per execution. |
| Retry | Backend call: 3 tries, 2 s apart. After the last failure, the sender gets the fixed "Nothing was saved" message. |
| Idempotency | Header `Idempotency-Key` = WhatsApp message id (`wamid…`). The backend must dedupe on it, so retries and Meta redeliveries never double-process. |
| Failure notification | The sender is told that nothing was saved. Operator alerting arrives with WF-N8N-08 (set it as this workflow's error workflow when it exists). |
| Data retention | Successful executions are not saved. Failed executions are saved for debugging and must be pruned per the retention policy. |
| What it must never do | Parse commands, match USNs, check authorization, compute attendance/marks, or write to the database. |

### Backend contract (to implement in NestJS, Phase 7)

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

### Setup before activation
1. Create the credentials `OrByte backend service token` and `OrByte WhatsApp Business` in n8n.
2. Replace the URL placeholder in "Forward to OrByte backend".
3. Deploy the backend endpoint above.
4. Deactivate the FacultyFlow prototype, because both workflows use the same WhatsApp trigger.
5. Activate.
