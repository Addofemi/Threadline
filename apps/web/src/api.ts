import type {
  AlertStatus,
  AlertsResponse,
  CaseRecommendation,
  GraphResponse,
} from "./types";

// Base URL of the Express + Prisma backend running on port 4000
const API_BASE = "http://localhost:4000";

// Fetch the ranked alert queue, optionally filtered by alert status
export async function fetchAlerts(
  status?: AlertStatus,
  limit = 50
): Promise<AlertsResponse> {
  // Build query string safely using URLSearchParams
  const params = new URLSearchParams({ limit: String(limit) });
  if (status) params.set("status", status);

  const res = await fetch(`${API_BASE}/api/alerts?${params.toString()}`);
  if (!res.ok) throw new Error(`Failed to fetch alerts (${res.status})`);
  return res.json();
}

// Fetch the BFS money-trail graph for one alert using noise-reduction filters
export async function fetchAlertGraph(
  alertId: string,
  options: { depth: number; minAmount: number; windowHours: number }
): Promise<GraphResponse> {
  // Convert numeric filter options into query parameters expected by the API
  const params = new URLSearchParams({
    depth: String(options.depth),
    minAmount: String(options.minAmount),
    windowHours: String(options.windowHours),
  });

  // encodeURIComponent protects the URL path if the ID contains special characters
  const res = await fetch(
    `${API_BASE}/api/alerts/${encodeURIComponent(alertId)}/graph?${params.toString()}`
  );
  if (!res.ok) throw new Error(`Failed to fetch graph (${res.status})`);
  return res.json();
}

// Create or update a human analyst recommendation for a given alert
export async function saveCase(
  alertId: string,
  payload: {
    recommendation: CaseRecommendation;
    notes: string;
    assignedTo: string;
  }
) {
  const res = await fetch(
    `${API_BASE}/api/alerts/${encodeURIComponent(alertId)}/case`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) throw new Error(`Failed to save case (${res.status})`);
  return res.json();
}