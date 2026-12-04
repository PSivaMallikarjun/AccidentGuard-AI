# AccidentGuard AI

A human-reviewed road incident response simulator with a React operator console
and Python API. It models a multi-agent workflow using deterministic specialist
agents for event integrity, incident triage, response planning, insurance intake,
and safety review.

## Safety and privacy scope

- The default data is synthetic. No live CCTV feed is connected.
- An authorized camera adapter accepts a signed, allowlisted **event metadata
  summary only**. The API does not open camera URLs or accept video/frame uploads.
- Face recognition, plate recognition, identity lookup, fault assessment, and
  insurance coverage decisions are not implemented.
- Agent outputs are advisory. A named operator and decision note are required
  before a response or insurance action can be recorded.
- Approvals, response coordination, and claim intake are simulator records only.
  No emergency responder, public authority, insurer, or external system is
  contacted.
- The local API has no user authentication and uses SQLite. Do not expose it to
  the public internet or use it for real incidents.

This prototype is **not an emergency service**. For a real pilot, obtain camera
owner authorization, conduct privacy/security/legal reviews, add identity and
role-based access, use secured persistent storage, establish retention and
incident-handling policies, and keep trained humans accountable for decisions.

## Workflows

1. Review synthetic sample events or add a manual report.
2. Run specialist agents to check event metadata quality and generate advisory
   triage, response, and insurance-intake recommendations.
3. Record an operator decision. The system writes a complete audit timeline and
   explicitly does not send the action externally.
4. Close a case with an operator and resolution note.

## Requirements

- Python 3.10–3.13
- Node.js 18+
- [uv](https://docs.astral.sh/uv/)

## Run locally (Windows PowerShell)

Open two terminals from the repository root.

### Python API

```powershell
uv sync
uv run uvicorn accidentguard_ai.api:app --reload --host 127.0.0.1 --port 8100
```

The API is at `http://127.0.0.1:8100`; interactive API documentation is at
`http://127.0.0.1:8100/docs`. On first startup, synthetic cases are created in
`.data/accidentguard.db`.

### React operator console

```powershell
cd frontend
npm install
npm run dev
```

Open `http://127.0.0.1:5174`. Vite proxies `/api` to the local backend.

## Authorized event-metadata adapter

The integration is disabled by default. Configure a random secret and explicit
source allowlist in the **backend environment** before enabling it:

```powershell
$env:ACCIDENTGUARD_INGEST_TOKEN = "replace-with-a-long-random-secret"
$env:ACCIDENTGUARD_AUTHORIZED_CAMERA_IDS = "CAMERA-ROAD-01,CAMERA-ROAD-02"
```

Send a bearer-authenticated `POST /api/integrations/camera-events` with
`source_id`, `event_type`, `severity`, `confidence`, `location_label`, and
`observed_at`. Unexpected fields (including media URLs) are rejected. Use coarse
location labels and do not include identifying details. This endpoint receives a
trusted event summary from an authorized upstream detector; it does not analyze
camera video.

Set `ACCIDENTGUARD_DATABASE_PATH` to choose a local database path. Set
`ACCIDENTGUARD_ALLOWED_ORIGINS` to a comma-separated list of trusted frontend
origins if required. The API intentionally has no production authentication or
authorization layer; do not make it publicly reachable.

## Tests and build

```powershell
uv sync --group dev
uv run python -m unittest discover -s tests -v
```

```powershell
cd frontend
npm install
npm run build
```

## Vercel deployment

The repository includes Vercel Services routing for the React frontend and
FastAPI backend on one domain. Vercel Services is currently in beta. The hosted
backend uses PostgreSQL; local development continues to use SQLite.

1. Import this repository into Vercel with the repository root as the project
   root.
2. Add a Neon Postgres database from Vercel Storage using the free tier. Ensure
   the deployment has a `DATABASE_URL` connection-string environment variable.
3. Add `ACCIDENTGUARD_OPERATOR_TOKEN` as a secret environment variable. Use a
   long, randomly generated value and deploy it to every environment you use.
   The console prompts operators for this token and keeps it only in the
   current browser session.
4. Deploy. The backend creates its schema and synthetic sample cases on first
   start. The `/api/health` endpoint is public; incident and dashboard routes
   require the operator token.

The shared token is only a demo access gate, not individual identity
verification; operator names in the audit timeline are self-reported. Do not
use real incident data, connect live cameras, or rely on this prototype for
emergency response. The camera adapter remains disabled unless separately
configured with an ingest token and authorized-source allowlist.
