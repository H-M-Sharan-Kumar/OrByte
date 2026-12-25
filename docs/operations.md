# OrByte operations

All commands run from the project folder in PowerShell. Every `docker compose` command reads `.env` from that folder.

## What runs where

| Service | Image | Reachable at | Data |
|---|---|---|---|
| `db` | `postgres:18.7-alpine3.25` | inside the Docker network only | volume `orbyte_db-data` |
| `app` | built from `Dockerfile` (Node 22.24) | `127.0.0.1:3000` | none (stateless) |
| `n8n` | `n8nio/n8n:3.7.6` | `127.0.0.1:5678` | volume `orbyte_n8n-data` |

- **The database holds everything that matters:** accounts, students, timetables, attendance, marks, the original attendance photos and generated Excel files. Backing up the database backs up OrByte.
- **Postgres has no published port.** Only `app` and `n8n` can reach it, over the private `internal` network.
- **Ports are bound to 127.0.0.1 by default.** To publish them, put an https reverse proxy in front and set `APP_BIND` / `N8N_BIND`.
- **Every service restarts by itself** (`restart: unless-stopped`) and has a health check. `app` waits for a healthy `db`, and `n8n` waits for a healthy `app`.
- **Database migrations run automatically** each time `app` starts.

## First setup

1. Copy `.env.example` to `.env` and fill in `POSTGRES_PASSWORD`, `ORBYTE_SERVICE_TOKEN` and `N8N_ENCRYPTION_KEY`. Generate each value with:
   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
2. Start the stack:
   ```powershell
   docker compose up -d --build
   ```
3. Load the n8n workflow and its credentials. Run it again whenever `n8n/workflows/` or the WhatsApp token changes:
   ```powershell
   docker compose exec n8n node /orbyte-n8n/provision.mjs
   ```
4. Create a faculty login. It asks for the password, which must be at least 10 characters:
   ```powershell
   docker compose exec -it app node scripts/create-faculty.mjs --name "Dr. A" --email a@college.edu --whatsapp 919876543210
   ```
   Running it again with the same email resets that person's name, password and WhatsApp number.
5. Open http://localhost:3000 and sign in. Under **Academic Setup**, import the timetable and the student lists. Each import shows a preview before anything is saved.

## Start, stop and status

```powershell
docker compose up -d          # start (or apply .env / compose.yaml changes)
docker compose ps             # status and health
docker compose stop           # stop, keep containers and data
docker compose down           # remove containers, keep data volumes
```

Never run `docker compose down -v`: the `-v` flag deletes the data volumes.

## Logs

```powershell
docker compose logs -f app            # website, API, WhatsApp processing, photo reading
docker compose logs -f n8n
docker compose logs --since 1h db
```

Errors from WhatsApp delivery and n8n are also listed in the website under **Settings → Recent integration problems**.

## Backup

The database is the backup. Make one daily, and before every update:

```powershell
New-Item -ItemType Directory -Force backups | Out-Null
$f = "orbyte-$(Get-Date -Format yyyyMMdd-HHmm).dump"
docker compose exec db pg_dump -U orbyte -d orbyte -Fc -f /tmp/$f
docker compose cp db:/tmp/$f backups/$f
docker compose exec db rm /tmp/$f
```

Also store these somewhere safe, apart from the server:
- **`.env`, especially `N8N_ENCRYPTION_KEY`.** Without it, n8n's saved credentials cannot be decrypted.
- **The dump files in `backups/`.** That folder is ignored by git.

n8n needs no data backup of its own. The workflow is in git (`n8n/workflows/`), and `provision.mjs` recreates its credentials from `.env`. Only n8n's execution history would be lost.

## Restore

This replaces all OrByte data with the backup.

```powershell
$f = "orbyte-20261225-1900.dump"            # the file to restore
docker compose stop app n8n
docker compose cp backups/$f db:/tmp/$f
docker compose exec db pg_restore -U orbyte -d orbyte --clean --if-exists --no-owner /tmp/$f
docker compose exec db rm /tmp/$f
docker compose start app n8n
```

To restore onto a new machine: copy the project, `.env` and the dump, then run `docker compose up -d --build`, then the restore steps above, then `provision.mjs`.

## Updating

```powershell
# 1. Back up (see above)
git pull                                  # or copy in the new code
docker compose up -d --build              # rebuilds app; migrations run on start
docker compose exec n8n node /orbyte-n8n/provision.mjs   # only if n8n/workflows changed
```

- **Image versions are pinned** in `compose.yaml` and `Dockerfile`. To upgrade Postgres or n8n, change the tag, then back up, then run `up -d`.
- **A Postgres major version change** (18 → 19) needs a dump and restore, not just a new tag.

## Production on Railway (the current live setup)

- **App:** service `orbyte-app` in the Railway project for OrByte, built from the same `Dockerfile`. Deploy with:
  ```powershell
  railway up --service orbyte-app --ci
  ```
- **Database:** Railway Postgres. `DATABASE_URL` is provided by Railway.
- **Variables:** set with `railway variables --service orbyte-app --set "NAME=value"`:
  - `ORBYTE_SERVICE_TOKEN`
  - `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`
  - `GEMINI_API_KEY`, `GEMINI_MODEL`
  - `APP_URL`
- **Backups:** use Railway's Postgres backups, or run `pg_dump` against the database's public URL.
- **n8n:** n8n Cloud, workflow **Orbyte**. Its OrByte calls point to the Railway app URL.
  - The service token is currently typed into the 10 OrByte request nodes as an `Authorization` header. Moving it into an n8n "Header Auth" credential is safer.
  - The WhatsApp nodes use the **WhatsApp account** credential.

## WhatsApp activation

1. **Webhook.** In the Meta app, go to **Webhooks**, choose the **Whatsapp Business Account** object, and enter:
   - Callback URL: `<n8n address>/webhook/whatsapp`
   - Verify token: `WHATSAPP_VERIFY_TOKEN`

   Click **Verify and save**, then switch the **messages** field to **Subscribed**.
2. **Link the app to your WhatsApp business account.** In Graph API Explorer, send `POST <WHATSAPP_BUSINESS_ACCOUNT_ID>/subscribed_apps` with a token that has `whatsapp_business_management`. Check that `GET` on the same address lists the app.
3. **Allow each faculty number.** In Development mode, add each faculty WhatsApp number under **API Setup → To**. To allow everyone, switch the app to **Live** after Meta's review.
4. **Register the number in OrByte.** Each faculty account needs its WhatsApp number (step 4 of First setup). OrByte replies only to registered numbers.

## Health checks

```powershell
curl.exe -s http://localhost:3000/api/v1/health
curl.exe -s http://localhost:5678/healthz
```
