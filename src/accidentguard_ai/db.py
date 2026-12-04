import json
import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path

import psycopg
from psycopg.rows import dict_row


_DEFAULT_DB = Path(__file__).resolve().parents[2] / ".data" / "accidentguard.db"
DB_PATH = Path(os.environ.get("ACCIDENTGUARD_DATABASE_PATH", _DEFAULT_DB))
INTEGRITY_ERRORS = (sqlite3.IntegrityError, psycopg.IntegrityError)


class PostgresConnection:
    def __init__(self, connection):
        self.connection = connection

    def execute(self, query, parameters=()):
        return self.connection.execute(query.replace("?", "%s"), parameters)

    def executescript(self, script):
        for statement in script.split(";"):
            if statement.strip():
                self.connection.execute(statement)


def scalar(row):
    if isinstance(row, dict):
        return next(iter(row.values()))
    return row[0]


class ClosingConnection(sqlite3.Connection):
    def __exit__(self, exc_type, exc_value, traceback):
        try:
            return super().__exit__(exc_type, exc_value, traceback)
        finally:
            self.close()


@contextmanager
def connect():
    database_url = (
        os.environ.get("DATABASE_URL")
        or os.environ.get("POSTGRES_URL")
        or os.environ.get("POSTGRES_URL_NON_POOLING")
    )
    if database_url:
        raw_connection = psycopg.connect(
            database_url,
            row_factory=dict_row,
            connect_timeout=10,
        )
        connection = PostgresConnection(raw_connection)
    else:
        if os.environ.get("VERCEL"):
            raise RuntimeError("A hosted PostgreSQL DATABASE_URL is required on Vercel.")
        DB_PATH.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(DB_PATH, factory=ClosingConnection)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
    try:
        yield connection
        if isinstance(connection, PostgresConnection):
            connection.connection.commit()
        else:
            connection.commit()
    except Exception:
        if isinstance(connection, PostgresConnection):
            connection.connection.rollback()
        else:
            connection.rollback()
        raise
    finally:
        if isinstance(connection, PostgresConnection):
            connection.connection.close()
        else:
            connection.close()


def init_db():
    with connect() as connection:
        schema = """
            CREATE TABLE IF NOT EXISTS incidents (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                reference TEXT NOT NULL UNIQUE,
                source_kind TEXT NOT NULL CHECK(source_kind IN ('DEMO', 'MANUAL', 'AUTHORIZED_CAMERA')),
                source_id TEXT NOT NULL,
                event_type TEXT NOT NULL CHECK(event_type IN ('COLLISION', 'FIRE', 'MEDICAL', 'ROAD_HAZARD', 'FALSE_ALARM')),
                severity TEXT NOT NULL CHECK(severity IN ('LOW', 'MODERATE', 'HIGH', 'CRITICAL')),
                confidence REAL NOT NULL CHECK(confidence >= 0 AND confidence <= 1),
                location_label TEXT NOT NULL,
                observed_at TEXT NOT NULL,
                description TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'NEEDS_REVIEW'
                    CHECK(status IN ('NEEDS_REVIEW', 'REVIEWED', 'CLOSED')),
                analysis_json TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS audit_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                incident_id INTEGER NOT NULL REFERENCES incidents(id),
                event_type TEXT NOT NULL,
                actor TEXT NOT NULL,
                note TEXT NOT NULL,
                details_json TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_incidents_created ON incidents(created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_incidents_status ON incidents(status);
            CREATE INDEX IF NOT EXISTS idx_audit_incident ON audit_events(incident_id, created_at);
            CREATE UNIQUE INDEX IF NOT EXISTS idx_audit_unique_simulated_action
                ON audit_events(incident_id, event_type)
                WHERE event_type IN ('RESPONSE_APPROVED_SIMULATED', 'CLAIM_DRAFT_APPROVED_SIMULATED');
            """
        if isinstance(connection, PostgresConnection):
            schema = schema.replace("INTEGER PRIMARY KEY AUTOINCREMENT", "BIGSERIAL PRIMARY KEY")
            schema = schema.replace("incident_id INTEGER NOT NULL", "incident_id BIGINT NOT NULL")
        connection.executescript(schema)
        if isinstance(connection, PostgresConnection):
            connection.execute("SELECT pg_advisory_xact_lock(739201)")
        if scalar(connection.execute("SELECT COUNT(*) FROM incidents").fetchone()) == 0:
            seed_incidents(connection)


def seed_incidents(connection):
    from datetime import datetime, timedelta, timezone

    now = datetime.now(timezone.utc).replace(microsecond=0)
    samples = [
        ("AG-2401", "DEMO", "DEMO-NORTH-04", "COLLISION", "HIGH", 0.91, "North Ring Road · Junction 8", "Two vehicles stopped after a reported collision; lane obstruction possible."),
        ("AG-2402", "DEMO", "DEMO-EAST-02", "ROAD_HAZARD", "MODERATE", 0.78, "Eastern Expressway · Exit 14", "Stationary object reported near the shoulder; verify before roadside assistance."),
        ("AG-2403", "DEMO", "DEMO-SOUTH-07", "MEDICAL", "CRITICAL", 0.87, "South Connector · Service Road", "Possible medical emergency near a parked vehicle; event details are unverified."),
    ]
    for offset, sample in enumerate(samples):
        reference, source_kind, source_id, event_type, severity, confidence, location, description = sample
        observed_at = (now - timedelta(minutes=8 + offset * 11)).isoformat()
        created_at = (now - timedelta(minutes=5 + offset * 9)).isoformat()
        cursor = connection.execute(
            """INSERT INTO incidents(
                reference, source_kind, source_id, event_type, severity, confidence,
                location_label, observed_at, description, status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'NEEDS_REVIEW', ?, ?) RETURNING id""",
            (
                reference,
                source_kind,
                source_id,
                event_type,
                severity,
                confidence,
                location,
                observed_at,
                description,
                created_at,
                created_at,
            ),
        )
        add_audit_event(
            connection,
            scalar(cursor.fetchone()),
            "DEMO_EVENT_CREATED",
            "Demo system",
            "Synthetic sample incident created for simulator walkthrough.",
            {"source_kind": source_kind},
            created_at,
        )


def add_audit_event(connection, incident_id, event_type, actor, note, details, created_at):
    connection.execute(
        """INSERT INTO audit_events(incident_id, event_type, actor, note, details_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?)""",
        (
            incident_id,
            event_type,
            actor,
            note,
            json.dumps(details, separators=(",", ":"), sort_keys=True),
            created_at,
        ),
    )


def audit_row_to_dict(row):
    item = dict(row)
    item["details"] = json.loads(item.pop("details_json"))
    return item
