// Allowed lifecycle statuses for an AML alert (mirrors Prisma AlertStatus enum)
export type AlertStatus = "OPEN" | "UNDER_REVIEW" | "DISMISSED" | "ESCALATED";

// Allowed human analyst decisions (mirrors Prisma CaseRecommendation enum)
export type CaseRecommendation =
  | "MONITOR"
  | "HOLD"
  | "ESCALATE"
  | "CLOSE_NO_ACTION";

// Core bank account fields returned by the API for alerts and graph nodes
export interface AccountSummary {
  id: string;
  accountRef: string;
  bankCode: string;
  accountType: string;
  isExternal: boolean; // True for cash-out / external destination accounts
}

// Lightweight summary of an analyst case attached to an alert
export interface CaseSummary {
  id: string;
  recommendation: CaseRecommendation;
  assignedTo: string;
  updatedAt: string;
}

// Single alert item shown in the analyst queue
export interface AlertItem {
  id: string;
  riskScore: number;
  reasons: string[]; // Human-readable rules triggered by the detector
  status: AlertStatus;
  groupKey: string | null; // Links alerts belonging to the same suspected ring
  createdAt: string;
  account: AccountSummary;
  case: CaseSummary | null; // Null until an analyst saves a decision
}

// Response shape from GET /api/alerts
export interface AlertsResponse {
  count: number;
  alerts: AlertItem[];
}

// Single transfer edge between two accounts in the money-trail graph
export interface GraphEdge {
  id: string;
  txRef: string;
  source: string; // Sender account ID
  target: string; // Receiver account ID
  amount: string; // Serialized decimal string from Prisma
  channel: string;
  narration: string | null;
  occurredAt: string;
}

// Response shape from GET /api/alerts/:id/graph
export interface GraphResponse {
  alertId: string;
  focusAccountId: string; // The flagged account the BFS started from
  filters: {
    depth: number;
    minAmount: number;
    windowHours: number;
    timeFilter: { gte: string; lte: string } | null;
  };
  nodes: AccountSummary[];
  edges: GraphEdge[];
}