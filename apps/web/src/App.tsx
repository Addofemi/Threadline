import { type FormEvent, useEffect, useState } from "react";
import { fetchAlertGraph, fetchAlerts, saveCase } from "./api";
import type { AlertItem, CaseRecommendation, GraphResponse } from "./types";
import { MoneyTrailGraph } from "./MoneyTrailGraph";

// Reusable options for the analyst recommendation dropdown
const RECOMMENDATIONS: CaseRecommendation[] = [
  "MONITOR",
  "HOLD",
  "ESCALATE",
  "CLOSE_NO_ACTION",
];

// Format numeric strings (e.g. "577866.69") into readable NGN currency
function formatNaira(amount: string): string {
  const num = Number(amount);
  if (Number.isNaN(num)) return amount;
  return new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    maximumFractionDigits: 2,
  }).format(num);
}

function App() {
  // --- Alert queue state ---
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loadingAlerts, setLoadingAlerts] = useState(true);
  const [alertsError, setAlertsError] = useState<string | null>(null);

  // --- Queue search and status filter state ---
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");

  // --- Money-trail graph filter & response state ---
  const [depth, setDepth] = useState(2);
  const [minAmount, setMinAmount] = useState(100000);
  const [windowHours, setWindowHours] = useState(6);
  const [graph, setGraph] = useState<GraphResponse | null>(null);
  const [loadingGraph, setLoadingGraph] = useState(false);
  const [graphError, setGraphError] = useState<string | null>(null);

  // --- Analyst case form state ---
  const [recommendation, setRecommendation] =
    useState<CaseRecommendation>("ESCALATE");
  const [notes, setNotes] = useState("");
  const [assignedTo, setAssignedTo] = useState("analyst_demo");
  const [savingCase, setSavingCase] = useState(false);
  const [caseMessage, setCaseMessage] = useState<string | null>(null);

  // Helper to load or refresh the ranked alert queue from the API
  async function loadAlerts(preserveSelection = true) {
    setLoadingAlerts(true);
    setAlertsError(null);
    try {
      const data = await fetchAlerts();
      setAlerts(data.alerts);
      // Select the top-risk alert only when nothing is selected yet
      if (data.alerts.length > 0 && (!preserveSelection || !selectedId)) {
        setSelectedId(data.alerts[0].id);
      }
    } catch (err) {
      setAlertsError((err as Error).message);
    } finally {
      setLoadingAlerts(false);
    }
  }

  // Fetch alerts once on initial page load
  useEffect(() => {
    loadAlerts(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Derive the full selected alert object from the current ID
  const selected = alerts.find((a) => a.id === selectedId) ?? null;

  // Filter the alert queue locally by status dropdown and account/ID search box
  const filteredAlerts = alerts.filter((alert) => {
    const matchesStatus =
      statusFilter === "ALL" || alert.status === statusFilter;
    const query = searchQuery.trim().toLowerCase();
    const matchesSearch =
      query === "" ||
      alert.account.accountRef.toLowerCase().includes(query) ||
      alert.id.toLowerCase().includes(query);
    return matchesStatus && matchesSearch;
  });

  // Whenever the selected alert or any graph filter changes, reload the graph
  useEffect(() => {
    if (!selectedId) {
      setGraph(null);
      return;
    }

    let cancelled = false; // Prevents stale responses if the user clicks fast
    setLoadingGraph(true);
    setGraphError(null);

    fetchAlertGraph(selectedId, { depth, minAmount, windowHours })
      .then((data) => {
        if (!cancelled) setGraph(data);
      })
      .catch((err: Error) => {
        if (!cancelled) setGraphError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoadingGraph(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedId, depth, minAmount, windowHours]);

  // Clear previous case feedback and prefill recommendation when switching alerts
  useEffect(() => {
    setCaseMessage(null);
    setNotes("");
    if (selected?.case) {
      setRecommendation(selected.case.recommendation);
      setAssignedTo(selected.case.assignedTo);
    } else {
      setRecommendation("ESCALATE");
    }
  }, [selectedId, selected?.case?.id]);

  // Handle human analyst submitting a case recommendation
  async function handleCaseSubmit(e: FormEvent) {
    e.preventDefault();
    if (!selectedId) return;

    setSavingCase(true);
    setCaseMessage(null);
    try {
      await saveCase(selectedId, {
        recommendation,
        notes: notes.trim(),
        assignedTo: assignedTo.trim() || "analyst_demo",
      });
      setCaseMessage("Case saved and audit trail updated.");
      setNotes("");
      // Refresh alerts so the queue badge reflects the updated status/decision
      await loadAlerts(true);
    } catch (err) {
      setCaseMessage(`Error: ${(err as Error).message}`);
    } finally {
      setSavingCase(false);
    }
  }

  // Quick lookup map from account ID -> readable accountRef (e.g. "IND-42-0075")
  const accountRefById = new Map(
    (graph?.nodes ?? []).map((node) => [node.id, node])
  );

  return (
    // Explicit light background + dark text prevents clashes with Vite's index.css
    <div
      style={{
        minHeight: "100vh",
        backgroundColor: "#f8fafc",
        color: "#0f172a",
        fontFamily: "system-ui, -apple-system, sans-serif",
        padding: "1.5rem",
        boxSizing: "border-box",
      }}
    >
      <div style={{ maxWidth: "1200px", margin: "0 auto" }}>
        {/* Top header bar */}
        <header
          style={{
            marginBottom: "1.25rem",
            borderBottom: "1px solid #cbd5e1",
            paddingBottom: "0.75rem",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "baseline",
            flexWrap: "wrap",
            gap: "0.5rem",
          }}
        >
          <h1 style={{ margin: 0, fontSize: "1.5rem", color: "#0f172a" }}>
            Threadline — AML Analyst Queue
          </h1>
          <span style={{ color: "#475569", fontSize: "0.9rem" }}>
            {loadingAlerts
              ? "Loading alerts..."
              : `${alerts.length} alerts loaded from localhost:4000`}
          </span>
        </header>

        {/* Error banner when the Express API is unreachable */}
        {alertsError && (
          <div
            style={{
              padding: "0.75rem 1rem",
              background: "#fee2e2",
              color: "#991b1b",
              borderRadius: "6px",
              marginBottom: "1rem",
              border: "1px solid #fecaca",
            }}
          >
            {alertsError} — make sure the API server is running on port 4000.
          </div>
        )}

        {/* Main 2-column grid: Alert queue (left) + Investigation panel (right) */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "320px 1fr",
            gap: "1.25rem",
            alignItems: "start",
          }}
        >
          {/* Left column: scrollable ranked alert queue */}
          <aside
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "0.5rem",
              maxHeight: "82vh",
              overflowY: "auto",
              paddingRight: "0.25rem",
            }}
          >
            {alerts.map((alert) => {
              const isSelected = alert.id === selectedId;
              return (
                <button
                  key={alert.id}
                  onClick={() => setSelectedId(alert.id)}
                  style={{
                    textAlign: "left",
                    padding: "0.75rem",
                    borderRadius: "6px",
                    border: isSelected
                      ? "2px solid #2563eb"
                      : "1px solid #cbd5e1",
                    backgroundColor: isSelected ? "#eff6ff" : "#ffffff",
                    color: "#0f172a",
                    cursor: "pointer",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      fontWeight: 600,
                      color: "#0f172a",
                    }}
                  >
                    <span>{alert.account.accountRef}</span>
                    <span style={{ color: "#1d4ed8" }}>
                      Risk: {alert.riskScore}
                    </span>
                  </div>
                  <div
                    style={{
                      fontSize: "0.82rem",
                      color: "#475569",
                      marginTop: "0.25rem",
                    }}
                  >
                    Status: {alert.status}
                    {alert.case ? ` · ${alert.case.recommendation}` : ""}
                  </div>
                </button>
              );
            })}
          </aside>
          {/* Left column: search/filter controls + scrollable ranked alert queue */}
          <aside
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "0.5rem",
              maxHeight: "82vh",
              overflowY: "auto",
              paddingRight: "0.25rem",
            }}
          >
            {/* Filter controls for narrowing the alert queue */}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "0.4rem",
                marginBottom: "0.25rem",
              }}
            >
              {/* Search by account reference (e.g. IND-42-0075) or alert ID */}
              <input
                type="text"
                placeholder="Search account ref or alert ID..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{
                  padding: "0.45rem 0.6rem",
                  border: "1px solid #cbd5e1",
                  borderRadius: "6px",
                  fontSize: "0.85rem",
                  backgroundColor: "#ffffff",
                  color: "#0f172a",
                }}
              />

              {/* Dropdown to filter alerts by lifecycle status */}
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                style={{
                  padding: "0.4rem 0.5rem",
                  border: "1px solid #cbd5e1",
                  borderRadius: "6px",
                  fontSize: "0.85rem",
                  backgroundColor: "#ffffff",
                  color: "#0f172a",
                }}
              >
                <option value="ALL">All Statuses ({alerts.length})</option>
                <option value="OPEN">OPEN</option>
                <option value="UNDER_REVIEW">UNDER_REVIEW</option>
                <option value="ESCALATED">ESCALATED</option>
                <option value="DISMISSED">DISMISSED</option>
              </select>
            </div>

            {/* Show empty state if filters match nothing */}
            {filteredAlerts.length === 0 && (
              <p style={{ fontSize: "0.85rem", color: "#64748b", margin: "0.5rem 0" }}>
                No alerts match your current search or filter.
              </p>
            )}

            {/* Render each matching alert as a clickable queue button */}
            {filteredAlerts.map((alert) => {
              const isSelected = alert.id === selectedId;
              return (
                <button
                  key={alert.id}
                  onClick={() => setSelectedId(alert.id)}
                  style={{
                    textAlign: "left",
                    padding: "0.75rem",
                    borderRadius: "6px",
                    border: isSelected
                      ? "2px solid #2563eb"
                      : "1px solid #cbd5e1",
                    backgroundColor: isSelected ? "#eff6ff" : "#ffffff",
                    color: "#0f172a",
                    cursor: "pointer",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      fontWeight: 600,
                      color: "#0f172a",
                    }}
                  >
                    <span>{alert.account.accountRef}</span>
                    <span style={{ color: "#1d4ed8" }}>
                      Risk: {alert.riskScore}
                    </span>
                  </div>
                  <div
                    style={{
                      fontSize: "0.82rem",
                      color: "#475569",
                      marginTop: "0.25rem",
                    }}
                  >
                    Status: {alert.status}
                    {alert.case ? ` · ${alert.case.recommendation}` : ""}
                  </div>
                </button>
              );
            })}
          </aside>

          {/* Right column: selected alert details, money trail, and case form */}
          <main style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
            {selected ? (
              <>
                {/* Card 1: Alert overview & detector trigger reasons */}
                <section
                  style={{
                    border: "1px solid #cbd5e1",
                    borderRadius: "8px",
                    padding: "1rem 1.25rem",
                    backgroundColor: "#ffffff",
                    color: "#0f172a",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: "0.5rem",
                    }}
                  >
                    {/* Explicit dark text color so Vite's index.css doesn't wash out the heading */}
                    <h2 style={{ margin: 0, fontSize: "1.25rem", color: "#0f172a" }}>
                     {selected.account.accountRef}
                    </h2>
                    <span
                      style={{
                        backgroundColor: "#dbeafe",
                        color: "#1e40af",
                        padding: "0.2rem 0.6rem",
                        borderRadius: "999px",
                        fontSize: "0.8rem",
                        fontWeight: 600,
                      }}
                    >
                      {selected.status} · Risk {selected.riskScore}
                    </span>
                  </div>

                  <p style={{ margin: "0.5rem 0 0.25rem", fontSize: "0.9rem", color: "#334155" }}>
                    <strong>Alert ID:</strong> {selected.id} &nbsp;|&nbsp;{" "}
                    <strong>Bank:</strong> {selected.account.bankCode} (
                    {selected.account.accountType})
                  </p>

                  <div style={{ marginTop: "0.75rem" }}>
                    <strong style={{ fontSize: "0.9rem" }}>Trigger Reasons:</strong>
                    <ul style={{ margin: "0.35rem 0 0", paddingLeft: "1.25rem", fontSize: "0.9rem" }}>
                      {selected.reasons.map((reason, i) => (
                        <li key={i} style={{ marginBottom: "0.25rem" }}>
                          {reason}
                        </li>
                      ))}
                    </ul>
                  </div>

                  {selected.case && (
                    <p
                      style={{
                        marginTop: "0.75rem",
                        marginBottom: 0,
                        fontSize: "0.85rem",
                        color: "#0f766e",
                        fontWeight: 600,
                      }}
                    >
                      Existing Case: {selected.case.recommendation} (by{" "}
                      {selected.case.assignedTo})
                    </p>
                  )}
                </section>

                {/* Card 2: Filtered BFS money-trail graph */}
                <section
                  style={{
                    border: "1px solid #cbd5e1",
                    borderRadius: "8px",
                    padding: "1rem 1.25rem",
                    backgroundColor: "#ffffff",
                    color: "#0f172a",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: "0.5rem",
                      marginBottom: "0.75rem",
                    }}
                  >
                    <h3 style={{ margin: 0, fontSize: "1.05rem" }}>
                      Money-Trail Graph
                    </h3>
                    <span style={{ fontSize: "0.85rem", color: "#475569" }}>
                      {loadingGraph
                        ? "Tracing hops..."
                        : graph
                        ? `${graph.nodes.length} nodes · ${graph.edges.length} edges`
                        : "No data"}
                    </span>
                  </div>

                  {/* Filter controls tied directly to /api/alerts/:id/graph */}
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      gap: "1rem",
                      marginBottom: "0.75rem",
                      fontSize: "0.85rem",
                    }}
                  >
                    <label style={{ display: "flex", flexDirection: "column", gap: "0.2rem" }}>
                      Depth (hops)
                      <input
                        type="number"
                        min={1}
                        max={3}
                        value={depth}
                        onChange={(e) => setDepth(Number(e.target.value) || 1)}
                        style={{
                          width: "80px",
                          padding: "0.3rem 0.4rem",
                          border: "1px solid #cbd5e1",
                          borderRadius: "4px",
                          backgroundColor: "#fff",
                          color: "#0f172a",
                        }}
                      />
                    </label>

                    <label style={{ display: "flex", flexDirection: "column", gap: "0.2rem" }}>
                      Min Amount (NGN)
                      <input
                        type="number"
                        min={0}
                        step={10000}
                        value={minAmount}
                        onChange={(e) => setMinAmount(Number(e.target.value) || 0)}
                        style={{
                          width: "140px",
                          padding: "0.3rem 0.4rem",
                          border: "1px solid #cbd5e1",
                          borderRadius: "4px",
                          backgroundColor: "#fff",
                          color: "#0f172a",
                        }}
                      />
                    </label>

                    <label style={{ display: "flex", flexDirection: "column", gap: "0.2rem" }}>
                      Time Window (± hours)
                      <input
                        type="number"
                        min={0}
                        max={720}
                        value={windowHours}
                        onChange={(e) => setWindowHours(Number(e.target.value) || 0)}
                        style={{
                          width: "110px",
                          padding: "0.3rem 0.4rem",
                          border: "1px solid #cbd5e1",
                          borderRadius: "4px",
                          backgroundColor: "#fff",
                          color: "#0f172a",
                        }}
                      />
                    </label>
                  </div>

                  {graphError && (
                    <p style={{ color: "#991b1b", fontSize: "0.85rem" }}>
                      {graphError}
                    </p>
                  )}

                  {/* Chronological table of filtered transaction hops */}
                  {!loadingGraph && graph && graph.edges.length > 0 ? (
                    <div style={{ overflowX: "auto" }}>
                      {/* Visual node-and-arrow graph showing the isolated mule chain */}
                        <MoneyTrailGraph
                          nodes={graph.nodes}
                          edges={graph.edges}
                          focusAccountId={graph.focusAccountId}
                          alertAccountIds={new Set(alerts.map((a) => a.account.id))}
                          onSelectAccount={(accountId) => {
                            // Jump directly to the matching alert in the queue when clicked
                              const match = alerts.find((a) => a.account.id === accountId);
                              if (match) setSelectedId(match.id);
                          }}
                      />
                      <table
                        style={{
                          width: "100%",
                          borderCollapse: "collapse",
                          fontSize: "0.85rem",
                        }}
                      >
                        <thead>
                          <tr
                            style={{
                              textAlign: "left",
                              borderBottom: "2px solid #e2e8f0",
                              color: "#475569",
                            }}
                          >
                            <th style={{ padding: "0.4rem" }}>Sender</th>
                            <th style={{ padding: "0.4rem" }}>→ Receiver</th>
                            <th style={{ padding: "0.4rem" }}>Amount</th>
                            <th style={{ padding: "0.4rem" }}>Channel</th>
                            <th style={{ padding: "0.4rem" }}>Time</th>
                          </tr>
                        </thead>
                        <tbody>
                          {graph.edges.map((edge) => {
                            const sender = accountRefById.get(edge.source);
                            const receiver = accountRefById.get(edge.target);
                            return (
                              <tr
                                key={edge.id}
                                style={{ borderBottom: "1px solid #e2e8f0" }}
                              >
                                <td style={{ padding: "0.4rem", fontWeight: 500 }}>
                                  {sender?.accountRef ?? edge.source}
                                </td>
                                <td style={{ padding: "0.4rem" }}>
                                  → {receiver?.accountRef ?? edge.target}
                                  {receiver?.isExternal ? " (EXT)" : ""}
                                </td>
                                <td style={{ padding: "0.4rem", fontWeight: 600 }}>
                                  {formatNaira(edge.amount)}
                                </td>
                                <td style={{ padding: "0.4rem" }}>{edge.channel}</td>
                                <td style={{ padding: "0.4rem", color: "#475569" }}>
                                  {new Date(edge.occurredAt).toLocaleString()}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    !loadingGraph && (
                      <p style={{ color: "#64748b", fontSize: "0.85rem", margin: 0 }}>
                        No transactions match these filters. Try lowering Min Amount
                        or increasing Time Window (0 disables time filtering).
                      </p>
                    )
                  )}
                </section>

                {/* Card 3: Human analyst case decision form */}
                <section
                  style={{
                    border: "1px solid #cbd5e1",
                    borderRadius: "8px",
                    padding: "1rem 1.25rem",
                    backgroundColor: "#ffffff",
                    color: "#0f172a",
                  }}
                >
                  <h3 style={{ marginTop: 0, marginBottom: "0.75rem", fontSize: "1.05rem" }}>
                    Analyst Case Decision
                  </h3>
                  <form
                    onSubmit={handleCaseSubmit}
                    style={{ display: "flex", flexDirection: "column", gap: "0.65rem" }}
                  >
                    <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap" }}>
                      <label
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: "0.2rem",
                          fontSize: "0.85rem",
                        }}
                      >
                        Recommendation
                        <select
                          value={recommendation}
                          onChange={(e) =>
                            setRecommendation(e.target.value as CaseRecommendation)
                          }
                          style={{
                            padding: "0.4rem",
                            border: "1px solid #cbd5e1",
                            borderRadius: "4px",
                            backgroundColor: "#fff",
                            color: "#0f172a",
                          }}
                        >
                          {RECOMMENDATIONS.map((rec) => (
                            <option key={rec} value={rec}>
                              {rec}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: "0.2rem",
                          fontSize: "0.85rem",
                        }}
                      >
                        Analyst ID
                        <input
                          type="text"
                          value={assignedTo}
                          onChange={(e) => setAssignedTo(e.target.value)}
                          required
                          style={{
                            padding: "0.4rem",
                            border: "1px solid #cbd5e1",
                            borderRadius: "4px",
                            backgroundColor: "#fff",
                            color: "#0f172a",
                          }}
                        />
                      </label>
                    </div>

                    <label
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: "0.2rem",
                        fontSize: "0.85rem",
                      }}
                    >
                      Investigation Notes (min 3 characters)
                      <textarea
                        rows={3}
                        minLength={3}
                        required
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="Summarize the mule chain pattern and why you chose this recommendation..."
                        style={{
                          padding: "0.5rem",
                          border: "1px solid #cbd5e1",
                          borderRadius: "4px",
                          backgroundColor: "#fff",
                          color: "#0f172a",
                          fontFamily: "inherit",
                        }}
                      />
                    </label>

                    <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
                      <button
                        type="submit"
                        disabled={savingCase}
                        style={{
                          padding: "0.5rem 1rem",
                          borderRadius: "6px",
                          border: "none",
                          backgroundColor: "#2563eb",
                          color: "#ffffff",
                          fontWeight: 600,
                          cursor: savingCase ? "not-allowed" : "pointer",
                        }}
                      >
                        {savingCase ? "Saving..." : "Save Case Recommendation"}
                      </button>

                      {caseMessage && (
                        <span
                          style={{
                            fontSize: "0.85rem",
                            color: caseMessage.startsWith("Error")
                              ? "#991b1b"
                              : "#0f766e",
                          }}
                        >
                          {caseMessage}
                        </span>
                      )}
                    </div>
                  </form>
                </section>
              </>
            ) : (
              <div
                style={{
                  border: "1px solid #cbd5e1",
                  borderRadius: "8px",
                  padding: "1.5rem",
                  backgroundColor: "#ffffff",
                  color: "#475569",
                }}
              >
                Select an alert from the queue to inspect it.
              </div>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}

export default App;