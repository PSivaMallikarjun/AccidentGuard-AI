import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from accidentguard_ai import db
from accidentguard_ai.api import app


class AccidentGuardApiTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        db.DB_PATH = Path(self.temp_dir.name) / "test.db"
        self.client_context = TestClient(app)
        self.client = self.client_context.__enter__()

    def tearDown(self):
        self.client_context.__exit__(None, None, None)
        self.temp_dir.cleanup()

    def test_seed_dashboard_and_specialist_review_are_advisory(self):
        dashboard = self.client.get("/api/dashboard")
        self.assertEqual(dashboard.status_code, 200)
        self.assertEqual(dashboard.json()["total"], 3)
        incident = self.client.get("/api/incidents").json()[0]

        review = self.client.post(f"/api/incidents/{incident['id']}/analyze")
        self.assertEqual(review.status_code, 200)
        self.assertEqual(len(review.json()["agents"]), 5)
        self.assertTrue(review.json()["integrity_passed"])
        self.assertIn("operator must approve", review.json()["decision_boundary"])

        detail = self.client.get(f"/api/incidents/{incident['id']}")
        self.assertEqual(len(detail.json()["timeline"]), 2)
        self.assertIsNotNone(detail.json()["analysis"])

    def test_operator_routes_require_a_configured_shared_token(self):
        with patch.dict(os.environ, {"ACCIDENTGUARD_OPERATOR_TOKEN": "operator-test-secret"}):
            self.assertEqual(self.client.get("/api/dashboard").status_code, 401)
            self.assertEqual(
                self.client.get(
                    "/api/dashboard",
                    headers={"Authorization": "Bearer incorrect"},
                ).status_code,
                401,
            )
            accepted = self.client.get(
                "/api/dashboard",
                headers={"Authorization": "Bearer operator-test-secret"},
            )
            self.assertEqual(accepted.status_code, 200)

        with patch.dict(os.environ, {"ACCIDENTGUARD_OPERATOR_TOKEN": "", "VERCEL": "1"}):
            unavailable = self.client.get("/api/dashboard")
            self.assertEqual(unavailable.status_code, 503)

    def test_vercel_runtime_never_falls_back_to_ephemeral_sqlite(self):
        with patch.dict(
            os.environ,
            {
                "VERCEL": "1",
                "DATABASE_URL": "",
                "POSTGRES_URL": "",
                "POSTGRES_URL_NON_POOLING": "",
            },
        ):
            with self.assertRaisesRegex(RuntimeError, "PostgreSQL DATABASE_URL"):
                with db.connect():
                    pass

    def test_human_approval_required_and_actions_are_simulated(self):
        incident = self.client.get("/api/incidents").json()[0]
        decision = {
            "operator_name": "Demo Operator",
            "decision_note": "Reviewed event metadata and approved simulator action.",
            "approved": True,
        }
        not_reviewed = self.client.post(
            f"/api/incidents/{incident['id']}/actions/RESPONDER_NOTIFICATION",
            json=decision,
        )
        self.assertEqual(not_reviewed.status_code, 409)

        self.client.post(f"/api/incidents/{incident['id']}/analyze")
        approved = self.client.post(
            f"/api/incidents/{incident['id']}/actions/RESPONDER_NOTIFICATION",
            json=decision,
        )
        self.assertEqual(approved.status_code, 200)
        self.assertIn("No responder was contacted", approved.json()["message"])
        duplicate = self.client.post(
            f"/api/incidents/{incident['id']}/actions/RESPONDER_NOTIFICATION",
            json=decision,
        )
        self.assertEqual(duplicate.status_code, 409)
        timeline = self.client.get(f"/api/incidents/{incident['id']}").json()["timeline"]
        response_action = next(entry for entry in timeline if entry["event_type"] == "RESPONSE_APPROVED_SIMULATED")
        self.assertFalse(response_action["details"]["external_delivery"])

    def test_low_confidence_holds_actions_and_false_alarm_is_blocked(self):
        low_confidence = {
            "event_type": "COLLISION",
            "severity": "HIGH",
            "confidence": 0.3,
            "location_label": "Demo Road · Junction 2",
            "observed_at": "2026-12-04T00:00:00Z",
            "description": "A low confidence sample event for hold testing.",
        }
        created = self.client.post("/api/incidents", json=low_confidence)
        self.assertEqual(created.status_code, 201)
        review = self.client.post(f"/api/incidents/{created.json()['id']}/analyze")
        self.assertFalse(review.json()["integrity_passed"])
        blocked = self.client.post(
            f"/api/incidents/{created.json()['id']}/actions/INSURANCE_CLAIM_DRAFT",
            json={
                "operator_name": "Demo Operator",
                "decision_note": "Review attempted with low confidence evidence.",
                "approved": True,
            },
        )
        self.assertEqual(blocked.status_code, 409)

        false_alarm = self.client.post(
            "/api/incidents",
            json={
                "event_type": "FALSE_ALARM",
                "severity": "LOW",
                "confidence": 0.95,
                "location_label": "Demo Road · Junction 9",
                "observed_at": "2026-12-04T03:00:00Z",
                "description": "Synthetic false alarm for responder guardrail.",
            },
        ).json()
        self.client.post(f"/api/incidents/{false_alarm['id']}/analyze")
        rejected = self.client.post(
            f"/api/incidents/{false_alarm['id']}/actions/RESPONDER_NOTIFICATION",
            json={
                "operator_name": "Demo Operator",
                "decision_note": "Reviewed false alarm report and attempted response action.",
                "approved": True,
            },
        )
        self.assertEqual(rejected.status_code, 409)

    def test_camera_ingest_requires_token_allowlist_and_metadata_only(self):
        payload = {
            "source_id": "AUTHORIZED-CAM-01",
            "event_type": "ROAD_HAZARD",
            "severity": "MODERATE",
            "confidence": 0.8,
            "location_label": "Demo Highway · Camera Sector 1",
            "observed_at": "2026-12-04T03:00:00Z",
        }
        disabled = self.client.post("/api/integrations/camera-events", json=payload)
        self.assertEqual(disabled.status_code, 503)

        environment = {
            "ACCIDENTGUARD_INGEST_TOKEN": "unit-test-secret",
            "ACCIDENTGUARD_AUTHORIZED_CAMERA_IDS": "AUTHORIZED-CAM-01",
        }
        with patch.dict(os.environ, environment):
            unauthorized = self.client.post(
                "/api/integrations/camera-events",
                json=payload,
                headers={"Authorization": "Bearer wrong"},
            )
            self.assertEqual(unauthorized.status_code, 401)

            accepted = self.client.post(
                "/api/integrations/camera-events",
                json=payload,
                headers={"Authorization": "Bearer unit-test-secret"},
            )
            self.assertEqual(accepted.status_code, 201)
            self.assertEqual(accepted.json()["source_kind"], "AUTHORIZED_CAMERA")

            arbitrary_source = {**payload, "source_id": "UNLISTED-CAM"}
            rejected_source = self.client.post(
                "/api/integrations/camera-events",
                json=arbitrary_source,
                headers={"Authorization": "Bearer unit-test-secret"},
            )
            self.assertEqual(rejected_source.status_code, 403)

            with_media_url = {**payload, "media_url": "https://example.test/frame.jpg"}
            rejected_media = self.client.post(
                "/api/integrations/camera-events",
                json=with_media_url,
                headers={"Authorization": "Bearer unit-test-secret"},
            )
            self.assertEqual(rejected_media.status_code, 422)

    def test_close_incident_requires_audited_operator(self):
        incident = self.client.get("/api/incidents").json()[0]
        missing_note = self.client.post(
            f"/api/incidents/{incident['id']}/close",
            json={"operator_name": "Operator", "resolution_note": "short"},
        )
        self.assertEqual(missing_note.status_code, 422)

        closed = self.client.post(
            f"/api/incidents/{incident['id']}/close",
            json={
                "operator_name": "Demo Operator",
                "resolution_note": "Reviewed synthetic event; no further simulator action needed.",
            },
        )
        self.assertEqual(closed.status_code, 200)
        detail = self.client.get(f"/api/incidents/{incident['id']}")
        self.assertEqual(detail.json()["status"], "CLOSED")
        self.assertEqual(detail.json()["timeline"][-1]["event_type"], "INCIDENT_CLOSED")


if __name__ == "__main__":
    unittest.main()
