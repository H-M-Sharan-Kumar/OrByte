# n8n automation

n8n is the delivery and orchestration layer only (see `docs/product/WORKFLOWS_N8N.md`). Academic rules live in NestJS.

| ID | n8n name | n8n id | Status |
|---|---|---|---|
| WF-N8N-04 | OrByte | `GZKq5my7x0Xbrqlr` | Built, **inactive**. Waits for the backend endpoint. |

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
