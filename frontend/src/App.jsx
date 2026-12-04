import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Bell,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Clock3,
  FileCheck2,
  FileText,
  Filter,
  Fingerprint,
  Flame,
  HeartPulse,
  History,
  LayoutDashboard,
  ListFilter,
  LockKeyhole,
  MapPin,
  MessageSquareText,
  MoreHorizontal,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  Siren,
  TriangleAlert,
  Users,
  VideoOff,
  X,
} from "lucide-react";

const API_BASE = import.meta.env.VITE_API_URL || "";
const OPERATOR_TOKEN_KEY = "accidentguard_operator_token";
const EVENT_TYPES = ["COLLISION", "FIRE", "MEDICAL", "ROAD_HAZARD", "FALSE_ALARM"];
const SEVERITIES = ["LOW", "MODERATE", "HIGH", "CRITICAL"];

async function request(path, options = {}) {
  const token = sessionStorage.getItem(OPERATOR_TOKEN_KEY);
  const response = await fetch(`${API_BASE}/api${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.detail || `Request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return body;
}

const titleCase = (value = "") =>
  value.toLowerCase().replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
const formatTime = (value) =>
  new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
const relativeTime = (value) => {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 60000));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
};

function OperatorConsole() {
  const [page, setPage] = useState("overview");
  const [dashboard, setDashboard] = useState(null);
  const [incidents, setIncidents] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [filter, setFilter] = useState("ALL");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [dialog, setDialog] = useState("");

  const loadWorkspace = useCallback(async () => {
    setError("");
    try {
      const [metrics, items] = await Promise.all([request("/dashboard"), request("/incidents")]);
      setDashboard(metrics);
      setIncidents(items);
      if (selectedId && items.some((item) => item.id === selectedId)) {
        setDetail(await request(`/incidents/${selectedId}`));
      } else if (items.length && !selectedId) {
        setSelectedId(items[0].id);
      }
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  }, [selectedId]);

  useEffect(() => { loadWorkspace(); }, [loadWorkspace]);
  useEffect(() => {
    if (!selectedId) { setDetail(null); return; }
    request(`/incidents/${selectedId}`).then(setDetail).catch((loadError) => setError(loadError.message));
  }, [selectedId]);
  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(""), 3800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const filteredIncidents = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return incidents.filter((incident) => {
      const byStatus = filter === "ALL" || incident.status === filter;
      const byQuery = !needle || [
        incident.reference, incident.location_label, incident.description, incident.event_type,
      ].join(" ").toLowerCase().includes(needle);
      return byStatus && byQuery;
    });
  }, [incidents, filter, query]);

  async function perform(action, message) {
    setBusy(true);
    setError("");
    try {
      const result = await action();
      await loadWorkspace();
      if (selectedId) setDetail(await request(`/incidents/${selectedId}`));
      if (message) setToast(message);
      return result;
    } catch (actionError) {
      setError(actionError.message);
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function analyzeIncident(incidentId) {
    await perform(() => request(`/incidents/${incidentId}/analyze`, { method: "POST" }), "Specialist review completed. Operator approval is still required.");
  }

  async function submitHumanDecision(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const incidentId = Number(dialog.split(":")[1]);
    const actionKind = dialog.split(":")[2];
    const approved = data.get("approved") === "yes";
    await perform(
      () => request(`/incidents/${incidentId}/actions/${actionKind}`, {
        method: "POST",
        body: JSON.stringify({
          operator_name: data.get("operator_name"),
          decision_note: data.get("decision_note"),
          approved,
        }),
      }),
      approved ? "Approval recorded as a simulation only. No external service was contacted." : "Decision recorded. No external service was contacted.",
    );
    setDialog("");
  }

  async function submitManualIncident(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const now = new Date();
    await perform(
      () => request("/incidents", {
        method: "POST",
        body: JSON.stringify({
          event_type: data.get("event_type"),
          severity: data.get("severity"),
          confidence: Number(data.get("confidence")),
          location_label: data.get("location_label"),
          observed_at: now.toISOString(),
          description: data.get("description"),
        }),
      }),
      "Incident added to the review queue.",
    );
    setDialog("");
  }

  const currentPageLabel = {
    overview: "Operations overview",
    incidents: "Incident queue",
    agents: "Agent activity",
    privacy: "Privacy & integrations",
  }[page];

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark"><ShieldAlert size={20} strokeWidth={2.2} /></div>
          <div className="brand-copy">Accident<span>Guard</span><small>RESPONSE OPERATIONS</small></div>
        </div>
        <div className="workspace-card">
          <div className="workspace-icon">AG</div>
          <div className="workspace-label"><strong>Metro Operations</strong><small>Demo workspace</small></div>
          <ChevronDown size={15} />
        </div>
        <div className="side-label">OPERATIONS</div>
        <nav>
          <NavButton active={page === "overview"} icon={LayoutDashboard} label="Overview" onClick={() => setPage("overview")} />
          <NavButton active={page === "incidents"} icon={AlertOctagon} label="Incident queue" badge={dashboard?.needs_review} onClick={() => setPage("incidents")} />
          <NavButton active={page === "agents"} icon={Activity} label="Agent activity" onClick={() => setPage("agents")} />
        </nav>
        <div className="side-label integrations-label">GOVERNANCE</div>
        <nav><NavButton active={page === "privacy"} icon={LockKeyhole} label="Privacy & integrations" onClick={() => setPage("privacy")} /></nav>
        <div className="sidebar-spacer" />
        <div className="help-card"><div className="help-icon"><CircleHelp size={16} /></div><div><strong>Response playbook</strong><small>Review operating guidelines</small></div><ChevronRight size={14} /></div>
        <div className="operator-card"><div className="operator-avatar">OP</div><div><strong>Duty operator</strong><small>Local simulator</small></div><MoreHorizontal size={17} /></div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="breadcrumbs"><span>Metro Operations</span><ChevronRight size={13} /><strong>{currentPageLabel}</strong></div>
          <div className="top-actions"><span className="sandbox"><i /> SIMULATION MODE</span><span className="top-divider" /><div className="feed-indicator"><span className="pulse-dot" /> Demo event feed</div><button className="icon-btn" aria-label="Notifications"><Bell size={17} /><i /></button><div className="operator-avatar top-operator">OP</div></div>
        </header>

        <section className="content">
          {error && <div className="error-banner"><TriangleAlert size={16} /><span>{error}</span><button aria-label="Dismiss error" onClick={() => setError("")}><X size={15} /></button></div>}
          {loading && !dashboard ? <div className="loading"><RefreshCw className="spin" size={20} /> Loading response workspace…</div> : (
            <>
              {page === "overview" && <Overview dashboard={dashboard} incidents={incidents} onOpen={(id) => { setSelectedId(id); setPage("incidents"); }} onPage={setPage} onCreate={() => setDialog("new")} onAnalyze={analyzeIncident} busy={busy} />}
              {page === "incidents" && <IncidentQueue incidents={filteredIncidents} allCount={incidents.length} selectedId={selectedId} filter={filter} setFilter={setFilter} query={query} setQuery={setQuery} onSelect={setSelectedId} onCreate={() => setDialog("new")} />}
              {page === "agents" && <AgentActivity incidents={incidents} onOpen={(id) => { setSelectedId(id); setPage("incidents"); }} />}
              {page === "privacy" && <PrivacyPage />}
            </>
          )}
        </section>
        <footer className="footer"><span>ACCIDENTGUARD · INCIDENT RESPONSE SIMULATOR</span><span><LockKeyhole size={12} /> No raw video, facial recognition, or live dispatch</span></footer>
      </main>

      {page === "incidents" && detail && <IncidentDrawer
        incident={detail}
        busy={busy}
        onClose={() => setSelectedId(null)}
        onAnalyze={() => analyzeIncident(detail.id)}
        onApprove={(kind) => setDialog(`approve:${detail.id}:${kind}`)}
        onCloseIncident={() => setDialog(`close:${detail.id}`)}
        onRefresh={loadWorkspace}
        onError={setError}
        onSuccess={setToast}
      />}
      {dialog === "new" && <Dialog title="Log an incident" subtitle="Create a manual report for operator review." onClose={() => setDialog("")}><ManualIncidentForm busy={busy} onSubmit={submitManualIncident} /></Dialog>}
      {dialog.startsWith("approve:") && <Dialog title={dialog.split(":")[2] === "RESPONDER_NOTIFICATION" ? "Review response action" : "Review insurance intake draft"} subtitle="A human decision is required. The action is simulated and will not contact external systems." onClose={() => setDialog("")}><ApprovalForm busy={busy} onSubmit={submitHumanDecision} /></Dialog>}
      {dialog.startsWith("close:") && <Dialog title="Close incident" subtitle="Record the operator and resolution note in the audit timeline." onClose={() => setDialog("")}><CloseIncidentForm incidentId={Number(dialog.split(":")[1])} busy={busy} onRefresh={loadWorkspace} onClose={() => setDialog("")} onError={setError} onSuccess={setToast} /></Dialog>}
      {toast && <div className="toast"><Check size={16} />{toast}</div>}
    </div>
  );
}

function NavButton({ active, icon: Icon, label, badge, onClick }) {
  return <button className={`nav-button ${active ? "active" : ""}`} onClick={onClick}><Icon size={17} strokeWidth={1.8} /><span>{label}</span>{badge > 0 && <em>{badge}</em>}</button>;
}

function PageTitle({ eyebrow, title, description, actions }) {
  return <div className="page-title"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{description}</p></div>{actions && <div className="title-actions">{actions}</div>}</div>;
}

function Button({ children, icon: Icon, variant = "primary", ...props }) {
  return <button className={`button ${variant}`} {...props}>{Icon && <Icon size={15} />}{children}</button>;
}

function Overview({ dashboard, incidents, onOpen, onPage, onCreate, onAnalyze, busy }) {
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  return <>
    <PageTitle eyebrow="RESPONSE CENTER / TODAY" title={`${greeting}, Operator`} description="Review event signals, coordinate next steps, and keep every action accountable." actions={<><Button variant="secondary" icon={History} onClick={() => onPage("agents")}>Activity log</Button><Button icon={Plus} onClick={onCreate}>Log incident</Button></>} />
    <div className="safety-banner"><div className="safety-icon"><Shield size={17} /></div><div><strong>Human-reviewed simulation</strong><span>Agent findings are advisory. Responder and insurer actions require an identified operator and are simulated only.</span></div><button onClick={() => onPage("privacy")}>Safety controls <ArrowRight size={14} /></button></div>
    <div className="metric-grid">
      <Metric label="Awaiting review" value={dashboard?.needs_review ?? 0} icon={AlertTriangle} tone="amber" foot="Operator review required" />
      <Metric label="High priority" value={dashboard?.high_priority ?? 0} icon={Siren} tone="red" foot="Verify promptly; no auto-dispatch" />
      <Metric label="Reviewed today" value={dashboard?.reviewed ?? 0} icon={FileCheck2} tone="green" foot="Human-reviewed cases" />
      <Metric label="Simulated approvals" value={dashboard?.simulated_approvals ?? 0} icon={Activity} tone="blue" foot="No external actions sent" />
    </div>
    <div className="overview-grid">
      <section className="card incident-summary">
        <div className="card-heading"><div><h2>Priority incident queue</h2><p>Latest signals requiring operator attention</p></div><button className="link-button" onClick={() => onPage("incidents")}>Full queue <ArrowRight size={14} /></button></div>
        <div className="priority-list">{incidents.slice(0, 4).map((incident) => <IncidentRow key={incident.id} incident={incident} onClick={() => onOpen(incident.id)} />)}
          {!incidents.length && <Empty title="Queue is clear" message="New reports will appear here for review." />}
        </div>
      </section>
      <section className="card agent-summary">
        <div className="card-heading"><div><h2>Agent coordination</h2><p>Specialists work in sequence, with guardrails</p></div><button className="icon-button" aria-label="Agent info"><CircleHelp size={15} /></button></div>
        <div className="agent-stack">
          <AgentMini icon={Shield} title="Event integrity" sub="Metadata quality & recency" color="teal" />
          <AgentMini icon={Activity} title="Incident triage" sub="Classification & advisory priority" color="blue" />
          <AgentMini icon={Siren} title="Response planning" sub="Waits for operator decision" color="red" waiting />
          <AgentMini icon={FileText} title="Insurance intake" sub="Draft checklist only" color="violet" />
        </div>
        <button className="full-link" onClick={() => onPage("agents")}>View agent audit <ArrowRight size={14} /></button>
      </section>
    </div>
    <section className="card signal-panel">
      <div className="card-heading"><div><h2>Signal environment</h2><p>Source metadata only · no live video is available in this simulator</p></div><span className="demo-label"><i /> DEMO FEED</span></div>
      <div className="signal-content">
        <div className="map-placeholder">
          <div className="map-water" /><div className="map-road road-a" /><div className="map-road road-b" /><div className="map-road road-c" /><div className="map-road road-d" />
          <div className="map-park park-a" /><div className="map-park park-b" />
          {incidents.slice(0, 3).map((item, index) => <button key={item.id} className={`map-marker marker-${index}`} aria-label={`Open ${item.reference}`} onClick={() => onOpen(item.id)}><span>{index === 0 ? <AlertTriangle size={13} /> : <MapPin size={13} />}</span></button>)}
          <div className="map-label label-one">NORTH RING RD</div><div className="map-label label-two">CENTRAL DISTRICT</div><div className="map-label label-three">EAST EXPRESSWAY</div>
          <div className="map-map-note"><MapPin size={12} /> Illustrative area view</div>
        </div>
        <div className="signal-aside">
          <div className="signal-count"><span>EVENT SIGNALS</span><strong>{incidents.length.toString().padStart(2, "0")}</strong><small>In the local demo queue</small></div>
          <div className="signal-divider" />
          <div className="signal-source"><div><Radio size={15} /></div><span><strong>Authorized source adapter</strong><small>Not configured · allowlist required</small></span><i className="offline-dot" /></div>
          <div className="signal-source"><div className="gray-icon"><VideoOff size={15} /></div><span><strong>Video frames</strong><small>Never stored or displayed</small></span><i className="offline-dot" /></div>
          <button className="outline-wide" onClick={() => onPage("privacy")}>Configure integration boundary <ArrowRight size={14} /></button>
        </div>
      </div>
    </section>
  </>;
}

function Metric({ label, value, icon: Icon, tone, foot }) {
  return <div className="metric-card"><div className={`metric-icon ${tone}`}><Icon size={17} /></div><div className="metric-label">{label}</div><strong className="metric-value">{value}</strong><small>{foot}</small></div>;
}

function AgentMini({ icon: Icon, title, sub, color, waiting }) {
  return <div className="agent-mini"><div className={`agent-mini-icon ${color}`}><Icon size={15} /></div><div><strong>{title}</strong><small>{sub}</small></div><span className={`agent-state ${waiting ? "waiting" : ""}`}>{waiting ? "GATED" : "READY"}</span></div>;
}

function IncidentRow({ incident, onClick }) {
  const icon = incident.event_type === "FIRE" ? Flame : incident.event_type === "MEDICAL" ? HeartPulse : incident.event_type === "ROAD_HAZARD" ? TriangleAlert : AlertOctagon;
  const Icon = icon;
  return <button className="incident-row" onClick={onClick}><div className={`incident-type-icon ${incident.event_type.toLowerCase()}`}><Icon size={16} /></div><div className="incident-row-main"><div><strong>{titleCase(incident.event_type)}</strong><span className={`severity ${incident.severity.toLowerCase()}`}><i />{incident.severity.toLowerCase()}</span></div><small><MapPin size={11} />{incident.location_label}</small><small className="incident-description">{incident.description}</small></div><div className="incident-row-meta"><span>{relativeTime(incident.observed_at)}</span><ArrowRight size={14} /></div></button>;
}

function IncidentQueue({ incidents, allCount, selectedId, filter, setFilter, query, setQuery, onSelect, onCreate }) {
  const filters = ["ALL", "NEEDS_REVIEW", "REVIEWED", "CLOSED"];
  return <>
    <PageTitle eyebrow="OPERATIONS / CASE MANAGEMENT" title="Incident queue" description="Review, triage, and document incident reports. External response always needs a human decision." actions={<Button icon={Plus} onClick={onCreate}>Log incident</Button>} />
    <div className="queue-summary"><div><strong>{allCount}</strong><span>total incidents</span></div><div><strong className="amber-text">{incidents.filter((item) => item.status === "NEEDS_REVIEW").length}</strong><span>need review</span></div><div><strong className="red-text">{incidents.filter((item) => ["HIGH", "CRITICAL"].includes(item.severity) && item.status !== "CLOSED").length}</strong><span>priority signals</span></div><div className="queue-note"><LockKeyhole size={14} /> No automatic dispatch or claims</div></div>
    <div className="queue-layout">
      <section className="card queue-card">
        <div className="queue-toolbar"><label className="searchbox"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search reference, road, event..." /><kbd>⌘ K</kbd></label><button className="icon-filter" aria-label="Filters"><ListFilter size={16} /></button></div>
        <div className="filter-tabs">{filters.map((item) => <button className={filter === item ? "selected" : ""} key={item} onClick={() => setFilter(item)}>{item === "ALL" ? "All incidents" : titleCase(item)}{item === "ALL" && <span>{allCount}</span>}</button>)}</div>
        <div className="queue-list">{incidents.map((incident) => <button key={incident.id} className={`queue-item ${selectedId === incident.id ? "selected" : ""}`} onClick={() => onSelect(incident.id)}><div className="queue-item-top"><strong>{incident.reference}</strong><SeverityBadge value={incident.severity} /></div><div className="queue-item-type">{titleCase(incident.event_type)}<span>·</span>{incident.source_kind === "DEMO" ? "Demo signal" : titleCase(incident.source_kind)}</div><div className="queue-item-location"><MapPin size={12} />{incident.location_label}</div><div className="queue-item-bottom"><span>{relativeTime(incident.observed_at)}</span><StatusBadge value={incident.status} /></div></button>)}
          {!incidents.length && <Empty title="No incidents match" message="Try adjusting the filters or log a new report." />}
        </div>
      </section>
      <div className="queue-detail-hint"><div className="hint-icon"><MessageSquareText size={18} /></div><strong>Select an incident</strong><span>Choose an item from the queue to view the evidence summary, specialist findings, and approval controls.</span></div>
    </div>
  </>;
}

function IncidentDrawer({ incident, busy, onClose, onAnalyze, onApprove, onCloseIncident, onRefresh, onError, onSuccess }) {
  const analysis = incident.analysis;
  const isClosed = incident.status === "CLOSED";
  const canAct = analysis?.integrity_passed && !isClosed;
  return <div className="drawer-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><aside className="incident-drawer">
    <header className="drawer-header"><div><span className="eyebrow">INCIDENT CASE</span><h2>{incident.reference}</h2></div><button className="icon-btn" onClick={onClose} aria-label="Close incident"><X size={17} /></button></header>
    <div className="drawer-scroll">
      <div className="drawer-title-row"><div><SeverityBadge value={incident.severity} /><StatusBadge value={incident.status} /></div><span>{relativeTime(incident.observed_at)}</span></div>
      <h3 className="drawer-event-title">{titleCase(incident.event_type)} signal</h3>
      <p className="drawer-description">{incident.description}</p>
      <div className="evidence-grid"><div><span>LOCATION LABEL</span><strong><MapPin size={13} />{incident.location_label}</strong></div><div><span>EVENT SOURCE</span><strong><Camera size={13} />{incident.source_kind === "DEMO" ? "Synthetic demo" : `${titleCase(incident.source_kind)} · ${incident.source_id}`}</strong></div><div><span>OBSERVED</span><strong><Clock3 size={13} />{formatTime(incident.observed_at)}</strong></div><div><span>DETECTION CONFIDENCE</span><strong>{Math.round(incident.confidence * 100)}% <span className="confidence-track"><i style={{ width: `${incident.confidence * 100}%` }} /></span></strong></div></div>
      <div className="no-video-note"><VideoOff size={15} /><span><strong>No video attached or retained</strong> This review uses event metadata only. No plate or face identification is performed.</span></div>
      <section className="drawer-section"><div className="section-title"><h4>Specialist review</h4>{analysis && <span><Check size={12} /> COMPLETE</span>}</div>
        {!analysis ? <div className="run-analysis-card"><div className="run-icon"><Activity size={17} /></div><div><strong>Run the specialist agents</strong><small>Integrity, triage, response planning, insurance intake, and safety checks.</small></div><Button disabled={busy || isClosed} onClick={onAnalyze} icon={Activity}>Review event</Button></div> : <>
          <div className="proposed-severity"><div><span>ADVISORY PRIORITY</span><strong><SeverityBadge value={analysis.proposed_severity} /></strong></div><p>{analysis.decision_boundary}</p></div>
          <div className="agent-results">{analysis.agents.map((agent) => <AgentResult key={agent.name} agent={agent} />)}</div>
        </>}
      </section>
      <section className="drawer-section"><div className="section-title"><h4>Human-approved actions</h4><span className="approval-required"><LockKeyhole size={12} /> OPERATOR REQUIRED</span></div>
        <p className="section-description">Nothing is sent to emergency responders or insurers from this simulator.</p>
        {analysis?.recommendations?.some((item) => item.kind === "EMERGENCY_SERVICES" || item.kind === "TRAFFIC_CONTROL" || item.kind === "ROADSIDE_ASSISTANCE") && <ActionCard icon={Siren} title="Response coordination" description="Record an operator-approved response decision (simulated)." actionText="Review response" disabled={!canAct || busy} onClick={() => onApprove("RESPONDER_NOTIFICATION")} />}
        {analysis?.recommendations?.some((item) => item.kind === "INSURER_INTAKE_DRAFT") && <ActionCard icon={FileText} title="Insurance intake" description="Create an auditable draft decision only; no claim is submitted." actionText="Review claim draft" disabled={!canAct || busy} onClick={() => onApprove("INSURANCE_CLAIM_DRAFT")} />}
        {!analysis && <div className="locked-message"><LockKeyhole size={14} />Run specialist review first. Approval remains a separate action.</div>}
        {analysis && !analysis.integrity_passed && <div className="locked-message hold"><ShieldAlert size={14} />Evidence-quality hold. Operator cannot approve external actions until resolved.</div>}
      </section>
      <section className="drawer-section"><div className="section-title"><h4>Audit timeline</h4><History size={14} className="muted" /></div><div className="timeline">{incident.timeline.map((entry) => <div className="timeline-entry" key={entry.id}><i /><div><div><strong>{titleCase(entry.event_type)}</strong><time>{formatTime(entry.created_at)}</time></div><p>{entry.note}</p><small>By {entry.actor}</small></div></div>)}</div></section>
      {!isClosed && <div className="close-case-footer"><span>Close when operator review is complete</span><Button variant="secondary" icon={Check} onClick={onCloseIncident}>Close case</Button></div>}
    </div>
  </aside></div>;
}

function AgentResult({ agent }) {
  const icon = agent.name.includes("Integrity") || agent.name.includes("Safety") ? Shield : agent.name.includes("Triage") ? Activity : agent.name.includes("Response") ? Siren : FileText;
  const Icon = icon;
  return <div className="agent-result"><div className={`result-icon ${agent.name.includes("Safety") ? "safe" : ""}`}><Icon size={14} /></div><div className="result-content"><div><strong>{agent.name}</strong><span className={`result-status ${agent.status.toLowerCase()}`}>{titleCase(agent.status)}</span></div><p>{agent.summary}</p>{agent.findings?.length > 0 && <ul>{agent.findings.map((finding) => <li key={finding}>{finding}</li>)}</ul>}</div></div>;
}

function ActionCard({ icon: Icon, title, description, actionText, onClick, disabled }) {
  return <div className="action-card"><div className="action-card-icon"><Icon size={16} /></div><div className="action-card-copy"><strong>{title}</strong><small>{description}</small></div><Button variant="secondary" disabled={disabled} onClick={onClick}>{actionText}</Button></div>;
}

function AgentActivity({ incidents, onOpen }) {
  return <>
    <PageTitle eyebrow="ORCHESTRATION / AUDIT" title="Agent activity" description="Explainable specialist checks with decision boundaries and a human approval gate." />
    <div className="safety-banner"><div className="safety-icon"><Activity size={17} /></div><div><strong>Deterministic specialist agents</strong><span>Current simulator agents use explicit rules, not an external LLM. They cannot dispatch, file a claim, or decide fault.</span></div></div>
    <div className="agent-catalog">{[
      ["Event Integrity Agent", "Checks event metadata recency and detection confidence.", Shield, "Metadata only"],
      ["Road Incident Triage Agent", "Maps the reported event category to an advisory priority.", Activity, "Advisory classification"],
      ["Response Planning Agent", "Suggests a review path; always waits for an operator.", Siren, "Human gated"],
      ["Insurance Intake Agent", "Creates an intake checklist suggestion for eligible events.", FileText, "Draft only"],
      ["Safety Review Agent", "Enforces evidence holds and no-automation boundaries.", LockKeyhole, "Guardrail"],
    ].map(([name, description, Icon, boundary]) => <div className="agent-catalog-card" key={name}><div className="catalog-icon"><Icon size={18} /></div><div><strong>{name}</strong><p>{description}</p><span><Check size={12} />{boundary}</span></div><div className="catalog-live"><i /> ENABLED</div></div>)}</div>
    <section className="card audit-card"><div className="card-heading"><div><h2>Recent agent runs</h2><p>Open a case to inspect its complete audit timeline</p></div><span className="audit-count">{incidents.filter((item) => item.analysis_json).length} reviews</span></div><div className="audit-run-list">{incidents.filter((item) => item.analysis_json).map((incident) => <button key={incident.id} onClick={() => onOpen(incident.id)}><div className="audit-run-icon"><Activity size={15} /></div><div><strong>{incident.reference} · {titleCase(incident.event_type)}</strong><small>{incident.location_label}</small></div><span>{formatTime(incident.updated_at)}</span><ChevronRight size={15} /></button>)}{!incidents.some((item) => item.analysis_json) && <Empty title="No agent runs yet" message="Run specialist review on an incident to see its audit details here." />}</div></section>
  </>;
}

function PrivacyPage() {
  return <>
    <PageTitle eyebrow="GOVERNANCE / DATA BOUNDARY" title="Privacy & integrations" description="Integration readiness and operational safeguards for a human-reviewed workflow." />
    <div className="safety-banner"><div className="safety-icon"><LockKeyhole size={17} /></div><div><strong>Demo mode is active</strong><span>Seeded sample events are synthetic. No public camera feed, emergency endpoint, insurer, or identity registry is connected.</span></div><span className="demo-label"><i /> SIMULATION</span></div>
    <div className="privacy-grid">
      <section className="card privacy-card"><div className="privacy-heading"><div className="privacy-icon purple"><Camera size={17} /></div><div><h2>Authorized camera event adapter</h2><p>Metadata-only integration boundary</p></div><span className="integration-status">NOT CONFIGURED</span></div><div className="privacy-body"><p>The API accepts a signed event summary only from source IDs on a server-side allowlist. It does not open camera URLs or accept video/frame uploads.</p><div className="endpoint"><span>POST</span><code>/api/integrations/camera-events</code></div><ul><li>Requires <code>ACCIDENTGUARD_INGEST_TOKEN</code> and explicit source allowlist.</li><li>Accepts event category, confidence, a coarse location label, and timestamp.</li><li>Rejects unexpected fields, including image URLs and biometric identifiers.</li></ul></div></section>
      <section className="card privacy-card"><div className="privacy-heading"><div className="privacy-icon green"><Users size={17} /></div><div><h2>Human approval gate</h2><p>External response actions are disabled</p></div><span className="integration-status protected">ENFORCED</span></div><div className="privacy-body"><p>Every response and insurance action requires an operator name and decision note. In this simulator an approval records an audit event only.</p><ul><li>No emergency services or police are contacted.</li><li>No insurance claim is submitted and no fault/coverage determination is made.</li><li>False-alarm events cannot trigger a responder action.</li></ul></div></section>
      <section className="card privacy-card"><div className="privacy-heading"><div className="privacy-icon blue"><Fingerprint size={17} /></div><div><h2>Identity & video minimization</h2><p>Keep the prototype privacy-focused</p></div><span className="integration-status protected">NO BIOMETRICS</span></div><div className="privacy-body"><p>Current workflows do not identify people or vehicles. No face recognition, plate OCR, or media retention is implemented.</p><ul><li>Do not send footage, face data, number plates, or personal identifiers.</li><li>Configure camera ownership and access rights outside this demo first.</li><li>Define local privacy notices, retention, access control, and review policy before production.</li></ul></div></section>
      <section className="card privacy-card"><div className="privacy-heading"><div className="privacy-icon orange"><Radio size={17} /></div><div><h2>Deployment readiness</h2><p>Vercel frontend + separately hosted API</p></div><span className="integration-status">LOCAL ONLY</span></div><div className="privacy-body"><p>Vercel can host the React frontend. The Python API needs a separately hosted persistent service and database; this repo does not provision either.</p><div className="config-list"><div><span>Frontend</span><code>VITE_API_URL</code></div><div><span>API CORS</span><code>ACCIDENTGUARD_ALLOWED_ORIGINS</code></div><div><span>Camera ingest</span><code>ACCIDENTGUARD_INGEST_TOKEN</code></div><div><span>Source allowlist</span><code>ACCIDENTGUARD_AUTHORIZED_CAMERA_IDS</code></div></div></div></section>
    </div>
    <div className="privacy-footer-note"><Shield size={15} /><span><strong>Before any real-world pilot:</strong> obtain explicit camera-owner authorization, security/privacy review, local legal approval, operator training, incident escalation procedures, access controls, secure persistent storage, and a tested human-in-the-loop protocol. This prototype is not an emergency service.</span></div>
  </>;
}

function ManualIncidentForm({ busy, onSubmit }) {
  return <form className="dialog-form" onSubmit={onSubmit}><div className="form-grid"><Field label="Event category"><select name="event_type">{EVENT_TYPES.map((type) => <option key={type} value={type}>{titleCase(type)}</option>)}</select></Field><Field label="Initial priority"><select name="severity">{SEVERITIES.map((level) => <option key={level} value={level}>{titleCase(level)}</option>)}</select></Field><Field label="Location label" wide><input name="location_label" required minLength="3" maxLength="160" placeholder="Road name, junction, or authorized zone" /></Field><Field label="Event description" wide><textarea name="description" required minLength="8" maxLength="500" rows="3" placeholder="Describe the event metadata; do not include names, plates, or footage." /></Field><Field label="Signal confidence" wide><select name="confidence" defaultValue="0.75"><option value="0.45">45% · Low</option><option value="0.65">65% · Moderate</option><option value="0.75">75% · Good</option><option value="0.9">90% · High</option></select></Field></div><p className="form-privacy"><LockKeyhole size={13} /> Do not enter personal identifying details. This creates a review item, not an emergency call.</p><FormSubmit busy={busy} text="Add to review queue" /></form>;
}

function ApprovalForm({ busy, onSubmit }) {
  return <form className="dialog-form" onSubmit={onSubmit}><div className="human-warning"><AlertTriangle size={16} /><span><strong>Simulation only</strong> This records your decision. It does not call emergency services or an insurer.</span></div><div className="form-grid"><Field label="Operator name"><input name="operator_name" required minLength="2" maxLength="80" placeholder="Your name" autoComplete="name" /></Field><Field label="Decision"><select name="approved"><option value="yes">Approve simulated action</option><option value="no">Decline action</option></select></Field><Field label="Decision note" wide><textarea name="decision_note" required minLength="8" maxLength="500" rows="3" placeholder="Explain what you reviewed and why you approved or declined." /></Field></div><FormSubmit busy={busy} text="Record decision" /></form>;
}

function CloseIncidentForm({ incidentId, busy, onRefresh, onClose, onError, onSuccess }) {
  async function submit(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    try {
      await request(`/incidents/${incidentId}/close`, { method: "POST", body: JSON.stringify({ operator_name: data.get("operator_name"), resolution_note: data.get("resolution_note") }) });
      await onRefresh();
      onSuccess("Incident closed and timeline updated.");
      onClose();
    } catch (error) {
      onError(error.message);
    }
  }
  return <form className="dialog-form" onSubmit={submit}><div className="form-grid"><Field label="Operator name" wide><input name="operator_name" required minLength="2" maxLength="80" placeholder="Your name" /></Field><Field label="Resolution note" wide><textarea name="resolution_note" required minLength="8" maxLength="500" rows="3" placeholder="Document how the incident was reviewed and resolved." /></Field></div><FormSubmit busy={busy} text="Close incident" /></form>;
}

function Field({ label, children, wide }) {
  return <label className={`field ${wide ? "wide" : ""}`}><span>{label}</span>{children}</label>;
}

function FormSubmit({ busy, text }) {
  return <div className="form-submit"><span>Operator action is written to the audit trail.</span><Button type="submit" disabled={busy} icon={busy ? RefreshCw : Check}>{busy ? "Saving…" : text}</Button></div>;
}

function Dialog({ title, subtitle, onClose, children }) {
  useEffect(() => {
    function onKey(event) { if (event.key === "Escape") onClose(); }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="dialog"><header><div><span className="eyebrow">OPERATOR WORKFLOW</span><h2>{title}</h2><p>{subtitle}</p></div><button className="icon-btn" onClick={onClose} aria-label="Close dialog"><X size={17} /></button></header>{children}</section></div>;
}

function SeverityBadge({ value }) {
  return <span className={`severity-badge ${value?.toLowerCase()}`}><i />{value?.toLowerCase()}</span>;
}

function StatusBadge({ value }) {
  const cls = value === "NEEDS_REVIEW" ? "pending" : value === "REVIEWED" ? "reviewed" : "closed";
  return <span className={`status-badge ${cls}`}><i />{titleCase(value)}</span>;
}

function Empty({ title, message }) {
  return <div className="empty"><div><Activity size={18} /></div><strong>{title}</strong><span>{message}</span></div>;
}

function App() {
  const [access, setAccess] = useState("checking");
  const [token, setToken] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function checkAccess() {
      try {
        const health = await request("/health");
        if (!health.operator_auth_required) {
          if (active) setAccess("open");
          return;
        }
        if (!health.operator_auth_configured) {
          if (active) setAccess("unconfigured");
          return;
        }
        if (sessionStorage.getItem(OPERATOR_TOKEN_KEY)) {
          try {
            await request("/dashboard");
            if (active) setAccess("open");
            return;
          } catch (accessError) {
            if (accessError.status !== 401) throw accessError;
            sessionStorage.removeItem(OPERATOR_TOKEN_KEY);
          }
        }
        if (active) setAccess("login");
      } catch (healthError) {
        if (active) {
          setError(healthError.message);
          setAccess("error");
        }
      }
    }
    checkAccess();
    return () => { active = false; };
  }, []);

  async function submitAccess(event) {
    event.preventDefault();
    sessionStorage.setItem(OPERATOR_TOKEN_KEY, token);
    try {
      await request("/dashboard");
      setAccess("open");
      setError("");
    } catch (accessError) {
      sessionStorage.removeItem(OPERATOR_TOKEN_KEY);
      setError(accessError.message);
    }
  }

  if (access === "open") return <OperatorConsole />;
  if (access === "checking") {
    return <div className="access-shell"><div className="access-card">Checking simulator access…</div></div>;
  }
  return (
    <div className="access-shell">
      <form className="access-card" onSubmit={submitAccess}>
        <div className="access-mark"><ShieldAlert size={22} /></div>
        <p className="eyebrow">ACCIDENTGUARD SIMULATOR</p>
        <h1>{access === "unconfigured" ? "Access not configured" : "Operator sign in"}</h1>
        <p>
          {access === "unconfigured"
            ? "The deployment owner must configure ACCIDENTGUARD_OPERATOR_TOKEN before operators can continue."
            : access === "error"
              ? "The simulator API could not be reached."
              : "Enter the shared operator access token configured for this simulator."}
        </p>
        {access === "login" && (
          <>
            <label htmlFor="operator-token">Access token</label>
            <input
              id="operator-token"
              type="password"
              autoComplete="current-password"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              required
            />
            <button className="button primary" type="submit">Continue</button>
          </>
        )}
        {error && <div className="access-error" role="alert">{error}</div>}
        {access === "error" && (
          <button className="button secondary" type="button" onClick={() => window.location.reload()}>
            Retry connection
          </button>
        )}
        <small>Simulator access is not identity verification. Do not enter real incident data.</small>
      </form>
    </div>
  );
}

export default App;
