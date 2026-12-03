from datetime import datetime, timezone


AGENT_NAMES = (
    "Event Integrity Agent",
    "Road Incident Triage Agent",
    "Response Planning Agent",
    "Insurance Intake Agent",
    "Safety Review Agent",
)


def evaluate_event(event):
    """Run deterministic, explainable specialist checks; never call external services."""
    confidence = event["confidence"]
    age_seconds = max(
        0,
        (
            datetime.now(timezone.utc)
            - datetime.fromisoformat(event["observed_at"].replace("Z", "+00:00"))
        ).total_seconds(),
    )
    age_minutes = round(age_seconds / 60, 1)

    integrity_findings = []
    if confidence < 0.55:
        integrity_findings.append("Detection confidence is below the review threshold.")
    if age_minutes > 30:
        integrity_findings.append("Event metadata is older than 30 minutes.")
    integrity_passed = not integrity_findings

    severity_by_type = {
        "COLLISION": "HIGH",
        "FIRE": "CRITICAL",
        "MEDICAL": "CRITICAL",
        "ROAD_HAZARD": "MODERATE",
        "FALSE_ALARM": "LOW",
    }
    proposed_severity = severity_by_type[event["event_type"]]
    if confidence < 0.7 and proposed_severity in ("HIGH", "CRITICAL"):
        proposed_severity = "MODERATE"

    if event["event_type"] == "FALSE_ALARM":
        response_recommendation = "Do not notify responders; verify and document the false-alarm report."
    elif event["event_type"] == "ROAD_HAZARD":
        response_recommendation = "Operator should verify location and consider traffic control or roadside assistance."
    else:
        response_recommendation = "Operator should verify the event and choose the appropriate local response."

    if not integrity_passed:
        response_recommendation = (
            "Hold external response. Resolve the evidence-quality warning before deciding."
        )

    claim_recommendation = (
        "Prepare a draft intake checklist after operator verification; do not determine coverage or liability."
        if event["event_type"] in ("COLLISION", "FIRE")
        else "No insurance claim draft recommended for this event type."
    )

    recommendations = []
    if event["event_type"] in ("COLLISION", "FIRE", "MEDICAL"):
        recommendations.extend(
            [
                {"kind": "EMERGENCY_SERVICES", "label": "Emergency services", "approval_required": True},
                {"kind": "TRAFFIC_CONTROL", "label": "Traffic control", "approval_required": True},
            ]
        )
    if event["event_type"] in ("COLLISION", "ROAD_HAZARD"):
        recommendations.append(
            {"kind": "ROADSIDE_ASSISTANCE", "label": "Roadside assistance", "approval_required": True}
        )
    if event["event_type"] in ("COLLISION", "FIRE"):
        recommendations.append(
            {"kind": "INSURER_INTAKE_DRAFT", "label": "Insurance intake draft", "approval_required": True}
        )

    return {
        "agents": [
            {
                "name": AGENT_NAMES[0],
                "status": "REVIEWED",
                "summary": "Validated event metadata and recency; no video or biometric data was processed.",
                "findings": integrity_findings,
                "confidence": confidence,
                "age_minutes": age_minutes,
            },
            {
                "name": AGENT_NAMES[1],
                "status": "REVIEWED",
                "summary": f"Classified event as {event['event_type'].replace('_', ' ').lower()} with proposed {proposed_severity.lower()} priority.",
                "findings": ["Classification is advisory and requires operator verification."],
                "proposed_severity": proposed_severity,
            },
            {
                "name": AGENT_NAMES[2],
                "status": "WAITING_FOR_HUMAN",
                "summary": response_recommendation,
                "findings": ["No responder or public authority was contacted."],
            },
            {
                "name": AGENT_NAMES[3],
                "status": "DRAFT_ONLY",
                "summary": claim_recommendation,
                "findings": ["No insurer, policy registry, or claims system was contacted."],
            },
            {
                "name": AGENT_NAMES[4],
                "status": "GUARDRAILS_PASSED" if integrity_passed else "HOLD",
                "summary": "Human authorization is required for every external action.",
                "findings": integrity_findings
                or [
                    "No face recognition or license-plate recognition.",
                    "No automated dispatch, claim submission, coverage, or fault decision.",
                ],
            },
        ],
        "proposed_severity": proposed_severity,
        "integrity_passed": integrity_passed,
        "response_recommendation": response_recommendation,
        "claim_recommendation": claim_recommendation,
        "recommendations": recommendations,
        "decision_boundary": "Recommendations are advisory. A named operator must approve each simulated action.",
    }
