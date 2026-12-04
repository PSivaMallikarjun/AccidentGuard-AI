import json
import os
import secrets
from datetime import datetime, timezone
from typing import Literal

from fastapi import Depends, FastAPI, Header, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ConfigDict, Field

from accidentguard_ai import db
from accidentguard_ai.agents import evaluate_event


app = FastAPI(title="AccidentGuard AI · Response Simulator", version="0.1.0")
allowed_origins = [
    origin.strip()
    for origin in os.environ.get(
        "ACCIDENTGUARD_ALLOWED_ORIGINS", "http://127.0.0.1:5174,http://localhost:5174"
    ).split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Authorization", "Content-Type"],
)


def run():
    import uvicorn

    uvicorn.run("accidentguard_ai.api:app", host="127.0.0.1", port=8000, reload=False)


EventType = Literal["COLLISION", "FIRE", "MEDICAL", "ROAD_HAZARD", "FALSE_ALARM"]
Severity = Literal["LOW", "MODERATE", "HIGH", "CRITICAL"]


class IncidentCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    event_type: EventType
    severity: Severity
    confidence: float = Field(ge=0, le=1)
    location_label: str = Field(min_length=3, max_length=160)
    observed_at: datetime
    description: str = Field(min_length=8, max_length=500)


class CameraEvent(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source_id: str = Field(min_length=2, max_length=80, pattern=r"^[A-Za-z0-9._:-]+$")
    event_type: EventType
    severity: Severity
    confidence: float = Field(ge=0, le=1)
    location_label: str = Field(min_length=3, max_length=160)
    observed_at: datetime


class HumanApproval(BaseModel):
    model_config = ConfigDict(extra="forbid")

    operator_name: str = Field(min_length=2, max_length=80)
    decision_note: str = Field(min_length=8, max_length=500)
    approved: bool


class CloseIncident(BaseModel):
    model_config = ConfigDict(extra="forbid")

    operator_name: str = Field(min_length=2, max_length=80)
    resolution_note: str = Field(min_length=8, max_length=500)


def now_utc():
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def row_dict(row):
    return dict(row) if row is not None else None


def get_incident(connection, incident_id):
    row = connection.execute("SELECT * FROM incidents WHERE id = ?", (incident_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Incident not found.")
    return row


def require_operator_access(authorization: str | None = Header(default=None)):
    expected = os.environ.get("ACCIDENTGUARD_OPERATOR_TOKEN")
    if not expected:
        if os.environ.get("VERCEL"):
            raise HTTPException(
                status_code=503,
                detail="Operator access is not configured for this deployment.",
            )
        return True
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Operator access token required.")
    supplied = authorization.removeprefix("Bearer ").strip()
    if not secrets.compare_digest(supplied, expected):
        raise HTTPException(status_code=401, detail="Invalid operator access token.")
    return True


def record_incident(connection, source_kind, source_id, payload):
    now = now_utc()
    reference = f"AG-{secrets.token_hex(3).upper()}"
    observed_at = payload.observed_at
    if observed_at.tzinfo is None:
        observed_at = observed_at.replace(tzinfo=timezone.utc)
    try:
        cursor = connection.execute(
            """INSERT INTO incidents(
                reference, source_kind, source_id, event_type, severity, confidence,
                location_label, observed_at, description, status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'NEEDS_REVIEW', ?, ?) RETURNING id""",
            (
                reference,
                source_kind,
                source_id,
                payload.event_type,
                payload.severity,
                payload.confidence,
                payload.location_label.strip(),
                observed_at.astimezone(timezone.utc).isoformat(),
                getattr(
                    payload,
                    "description",
                    f"Authorized source reported a {payload.event_type.lower().replace('_', ' ')} event.",
                ),
                now,
                now,
            ),
        )
    except db.INTEGRITY_ERRORS as error:
        raise HTTPException(status_code=409, detail="Could not register incident.") from error
    incident_id = db.scalar(cursor.fetchone())
    db.add_audit_event(
        connection,
        incident_id,
        "INCIDENT_RECEIVED",
        "System",
        f"Incident metadata received from {source_kind.lower()} source.",
        {"source_kind": source_kind, "source_id": source_id},
        now,
    )
    return row_dict(get_incident(connection, incident_id))


def require_camera_ingest_token(authorization: str | None = Header(default=None)):
    expected = os.environ.get("ACCIDENTGUARD_INGEST_TOKEN")
    if not expected:
        raise HTTPException(
            status_code=503,
            detail="Authorized camera ingestion is disabled until an ingest token is configured.",
        )
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Bearer token required.")
    supplied = authorization.removeprefix("Bearer ").strip()
    if not secrets.compare_digest(supplied, expected):
        raise HTTPException(status_code=401, detail="Invalid ingest token.")
    return True


def require_authorized_camera(source_id):
    allowed_sources = {
        value.strip()
        for value in os.environ.get("ACCIDENTGUARD_AUTHORIZED_CAMERA_IDS", "").split(",")
        if value.strip()
    }
    if source_id not in allowed_sources:
        raise HTTPException(status_code=403, detail="Camera source is not on the authorized source allowlist.")


@app.on_event("startup")
def startup():
    db.init_db()


@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "service": "accidentguard-response-simulator",
        "operator_auth_required": bool(os.environ.get("ACCIDENTGUARD_OPERATOR_TOKEN") or os.environ.get("VERCEL")),
        "operator_auth_configured": bool(os.environ.get("ACCIDENTGUARD_OPERATOR_TOKEN")),
    }


@app.get("/api/dashboard")
def dashboard(_authorized=Depends(require_operator_access)):
    with db.connect() as connection:
        summary = connection.execute(
            """SELECT COUNT(*) AS total,
                      SUM(CASE WHEN status = 'NEEDS_REVIEW' THEN 1 ELSE 0 END) AS needs_review,
                      SUM(CASE WHEN status = 'REVIEWED' THEN 1 ELSE 0 END) AS reviewed,
                      SUM(CASE WHEN status = 'CLOSED' THEN 1 ELSE 0 END) AS closed,
                      SUM(CASE WHEN severity IN ('HIGH', 'CRITICAL') AND status != 'CLOSED' THEN 1 ELSE 0 END) AS high_priority
               FROM incidents"""
        ).fetchone()
        recent = connection.execute(
            "SELECT * FROM incidents ORDER BY created_at DESC LIMIT 8"
        ).fetchall()
        action_count = connection.execute(
            """SELECT COUNT(*) FROM audit_events
               WHERE event_type IN ('RESPONSE_APPROVED_SIMULATED', 'CLAIM_DRAFT_APPROVED_SIMULATED')"""
        ).fetchone()
    return {
        **{key: summary[key] or 0 for key in ("total", "needs_review", "reviewed", "closed", "high_priority")},
        "simulated_approvals": db.scalar(action_count),
        "recent_incidents": [row_dict(row) for row in recent],
        "system_mode": "SIMULATOR",
    }


@app.get("/api/incidents")
def list_incidents(
    status: Literal["NEEDS_REVIEW", "REVIEWED", "CLOSED"] | None = None,
    event_type: EventType | None = None,
    query: str = Query(default="", max_length=120),
    _authorized=Depends(require_operator_access),
):
    clauses = ["(reference LIKE ? OR location_label LIKE ? OR description LIKE ?)"]
    like = f"%{query}%"
    parameters: list[object] = [like, like, like]
    if status:
        clauses.append("status = ?")
        parameters.append(status)
    if event_type:
        clauses.append("event_type = ?")
        parameters.append(event_type)
    with db.connect() as connection:
        rows = connection.execute(
            f"SELECT * FROM incidents WHERE {' AND '.join(clauses)} ORDER BY created_at DESC",
            parameters,
        ).fetchall()
    return [row_dict(row) for row in rows]


@app.post("/api/incidents", status_code=201)
def create_incident(payload: IncidentCreate, _authorized=Depends(require_operator_access)):
    with db.connect() as connection:
        return record_incident(connection, "MANUAL", "OPERATOR-ENTRY", payload)


@app.post("/api/integrations/camera-events", status_code=201)
def ingest_authorized_camera_event(
    payload: CameraEvent,
    _authorized=Depends(require_camera_ingest_token),
):
    require_authorized_camera(payload.source_id)
    with db.connect() as connection:
        return record_incident(connection, "AUTHORIZED_CAMERA", payload.source_id, payload)


@app.get("/api/incidents/{incident_id}")
def incident_detail(incident_id: int, _authorized=Depends(require_operator_access)):
    with db.connect() as connection:
        incident = get_incident(connection, incident_id)
        audit = connection.execute(
            "SELECT * FROM audit_events WHERE incident_id = ? ORDER BY created_at, id",
            (incident_id,),
        ).fetchall()
    item = row_dict(incident)
    item["analysis"] = json.loads(item.pop("analysis_json")) if item["analysis_json"] else None
    item["timeline"] = [db.audit_row_to_dict(row) for row in audit]
    return item


@app.post("/api/incidents/{incident_id}/analyze")
def analyze_incident(incident_id: int, _authorized=Depends(require_operator_access)):
    with db.connect() as connection:
        incident = get_incident(connection, incident_id)
        if incident["status"] == "CLOSED":
            raise HTTPException(status_code=409, detail="Closed incidents cannot be analyzed.")
        event = row_dict(incident)
        analysis = evaluate_event(event)
        now = now_utc()
        connection.execute(
            "UPDATE incidents SET analysis_json = ?, updated_at = ? WHERE id = ?",
            (json.dumps(analysis, separators=(",", ":"), sort_keys=True), now, incident_id),
        )
        db.add_audit_event(
            connection,
            incident_id,
            "SPECIALIST_REVIEW_COMPLETED",
            "Response orchestration",
            "Deterministic specialist checks completed; external actions remain gated.",
            {
                "agents": [agent["name"] for agent in analysis["agents"]],
                "integrity_passed": analysis["integrity_passed"],
                "proposed_severity": analysis["proposed_severity"],
            },
            now,
        )
    return analysis


@app.post("/api/incidents/{incident_id}/actions/{action_kind}")
def approve_action(
    incident_id: int,
    action_kind: str,
    approval: HumanApproval,
    _authorized=Depends(require_operator_access),
):
    action_kind = action_kind.upper()
    if action_kind not in ("RESPONDER_NOTIFICATION", "INSURANCE_CLAIM_DRAFT"):
        raise HTTPException(status_code=404, detail="Unsupported action type.")
    with db.connect() as connection:
        incident = get_incident(connection, incident_id)
        if incident["status"] == "CLOSED":
            raise HTTPException(status_code=409, detail="Closed incidents cannot receive actions.")
        if not incident["analysis_json"]:
            raise HTTPException(status_code=409, detail="Run specialist review before approving an action.")
        analysis = json.loads(incident["analysis_json"])
        if not analysis["integrity_passed"]:
            raise HTTPException(status_code=409, detail="Evidence-quality hold must be cleared before approval.")
        if not approval.approved:
            now = now_utc()
            db.add_audit_event(
                connection,
                incident_id,
                f"{action_kind}_DECLINED",
                approval.operator_name.strip(),
                approval.decision_note.strip(),
                {"action_kind": action_kind},
                now,
            )
            return {"status": "DECLINED", "message": "Action declined and recorded; no external system was contacted."}

        if action_kind == "RESPONDER_NOTIFICATION":
            if incident["event_type"] == "FALSE_ALARM":
                raise HTTPException(status_code=409, detail="False-alarm incidents cannot receive a responder action.")
            if incident["event_type"] == "ROAD_HAZARD":
                action_status = "SIMULATED_TRAFFIC_ASSISTANCE"
            else:
                action_status = "SIMULATED_RESPONDER_NOTIFICATION"
            event_name = "RESPONSE_APPROVED_SIMULATED"
            message = "Human-approved responder workflow simulated. No responder was contacted."
        else:
            if incident["event_type"] not in ("COLLISION", "FIRE"):
                raise HTTPException(status_code=409, detail="This event type is not eligible for an insurance intake draft.")
            action_status = "SIMULATED_CLAIM_DRAFT"
            event_name = "CLAIM_DRAFT_APPROVED_SIMULATED"
            message = "Human-approved claim intake draft simulated. No insurer was contacted and no claim was filed."

        now = now_utc()
        try:
            db.add_audit_event(
                connection,
                incident_id,
                event_name,
                approval.operator_name.strip(),
                approval.decision_note.strip(),
                {"action_kind": action_kind, "result": action_status, "external_delivery": False},
                now,
            )
        except db.INTEGRITY_ERRORS as error:
            raise HTTPException(status_code=409, detail="This simulated action was already approved for the incident.") from error
        connection.execute(
            "UPDATE incidents SET status = 'REVIEWED', updated_at = ? WHERE id = ?",
            (now, incident_id),
        )
    return {"status": action_status, "message": message}


@app.post("/api/incidents/{incident_id}/close")
def close_incident(
    incident_id: int,
    closure: CloseIncident,
    _authorized=Depends(require_operator_access),
):
    with db.connect() as connection:
        incident = get_incident(connection, incident_id)
        if incident["status"] == "CLOSED":
            raise HTTPException(status_code=409, detail="Incident is already closed.")
        now = now_utc()
        connection.execute(
            "UPDATE incidents SET status = 'CLOSED', updated_at = ? WHERE id = ?",
            (now, incident_id),
        )
        db.add_audit_event(
            connection,
            incident_id,
            "INCIDENT_CLOSED",
            closure.operator_name.strip(),
            closure.resolution_note.strip(),
            {"status": "CLOSED"},
            now,
        )
    return {"status": "CLOSED", "message": "Incident closed and audit entry recorded."}
