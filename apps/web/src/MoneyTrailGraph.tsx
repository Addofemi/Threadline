import { useMemo } from "react";
import type { AccountSummary, GraphEdge } from "./types";

// Props expected by the visual graph component
interface MoneyTrailGraphProps {
  nodes: AccountSummary[];
  edges: GraphEdge[];
  focusAccountId: string; // Highlights the currently investigated account
  alertAccountIds?: Set<string>; // Accounts that have an alert in the queue (clickable)
  onSelectAccount?: (accountId: string) => void; // Called when a clickable node is clicked
}

// Positioned node after computing its SVG x/y coordinates
interface PositionedNode {
  account: AccountSummary;
  x: number;
  y: number;
  layer: number; // Column index from left (0) to right
}

// Format amounts compactly so edge labels stay readable (e.g. "₦577.9K")
function formatCompactNaira(amount: string): string {
  const num = Number(amount);
  if (Number.isNaN(num)) return amount;
  if (num >= 1_000_000) return `₦${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 1_000) return `₦${(num / 1_000).toFixed(1)}K`;
  return `₦${num.toFixed(0)}`;
}

// Visual layout constants (all values in SVG pixels)
const NODE_W = 148;
const NODE_H = 48;
const COL_GAP = 100;
const ROW_GAP = 30;
const PAD_X = 24;
const PAD_Y = 24;

export function MoneyTrailGraph({
  nodes,
  edges,
  focusAccountId,
  alertAccountIds,
  onSelectAccount,
}: MoneyTrailGraphProps) {
  // Recompute node positions only when the graph data changes
  const { positioned, width, height, nodeById } = useMemo(() => {
    const accountMap = new Map<string, AccountSummary>();
    nodes.forEach((n) => accountMap.set(n.id, n));

    // Track incoming edge counts so source accounts (victims) start in column 0
    const inDegree = new Map<string, number>();
    const outgoing = new Map<string, string[]>();
    nodes.forEach((n) => {
      inDegree.set(n.id, 0);
      outgoing.set(n.id, []);
    });

    edges.forEach((e) => {
      inDegree.set(e.target, (inDegree.get(e.target) ?? 0) + 1);
      const list = outgoing.get(e.source);
      if (list) list.push(e.target);
    });

    // Assign a left-to-right layer using BFS from zero-in-degree roots
    const layerById = new Map<string, number>();
    const queue: string[] = [];

    nodes.forEach((n) => {
      if ((inDegree.get(n.id) ?? 0) === 0) {
        layerById.set(n.id, 0);
        queue.push(n.id);
      }
    });

    // Fallback if every node has an incoming edge (e.g. a circular loop)
    if (queue.length === 0 && nodes.length > 0) {
      const startId = accountMap.has(focusAccountId)
        ? focusAccountId
        : nodes[0].id;
      layerById.set(startId, 0);
      queue.push(startId);
    }

    // Propagate layer numbers downstream, capped to avoid infinite loops on cycles
    while (queue.length > 0) {
      const current = queue.shift()!;
      const nextLayer = (layerById.get(current) ?? 0) + 1;
      for (const neighbor of outgoing.get(current) ?? []) {
        const existing = layerById.get(neighbor);
        if (
          existing === undefined ||
          (nextLayer > existing && nextLayer <= nodes.length)
        ) {
          layerById.set(neighbor, nextLayer);
          queue.push(neighbor);
        }
      }
    }

    // Group accounts into columns by their assigned layer
    const columns = new Map<number, AccountSummary[]>();
    let maxLayer = 0;
    nodes.forEach((n) => {
      const layer = layerById.get(n.id) ?? 0;
      if (layer > maxLayer) maxLayer = layer;
      if (!columns.has(layer)) columns.set(layer, []);
      columns.get(layer)!.push(n);
    });

    // Compute SVG canvas size based on the widest column and tallest stack
    let maxRows = 1;
    columns.forEach((col) => {
      if (col.length > maxRows) maxRows = col.length;
    });

    const totalWidth =
      PAD_X * 2 + (maxLayer + 1) * NODE_W + maxLayer * COL_GAP;
    const totalHeight =
      PAD_Y * 2 + maxRows * NODE_H + (maxRows - 1) * ROW_GAP;

    // Assign final x/y coordinates, vertically centering shorter columns
    const laidOut: PositionedNode[] = [];
    const lookup = new Map<string, PositionedNode>();

    columns.forEach((col, layer) => {
      const colHeight = col.length * NODE_H + (col.length - 1) * ROW_GAP;
      const startY = (totalHeight - colHeight) / 2;
      const x = PAD_X + layer * (NODE_W + COL_GAP);

      col.forEach((account, rowIdx) => {
        const item: PositionedNode = {
          account,
          x,
          y: startY + rowIdx * (NODE_H + ROW_GAP),
          layer,
        };
        laidOut.push(item);
        lookup.set(account.id, item);
      });
    });

    return {
      positioned: laidOut,
      width: Math.max(totalWidth, 420),
      height: Math.max(totalHeight, 140),
      nodeById: lookup,
    };
  }, [nodes, edges, focusAccountId]);

  if (nodes.length === 0) return null;

  return (
    <div
      style={{
        overflowX: "auto",
        border: "1px solid #e2e8f0",
        borderRadius: "6px",
        backgroundColor: "#f8fafc",
        marginBottom: "0.75rem",
        padding: "0.25rem",
      }}
    >
      {/* width: 100% + height: auto scales the SVG smoothly to fit narrow panes */}
      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{
          display: "block",
          width: "100%",
          maxWidth: `${width}px`,
          height: "auto",
          margin: "0 auto",
        }}
      >
        {/* Arrowhead marker definition reused by all transfer edges */}
        <defs>
          <marker
            id="arrowhead"
            markerWidth="8"
            markerHeight="8"
            refX="7"
            refY="4"
            orient="auto"
          >
            <path d="M 0 0 L 8 4 L 0 8 z" fill="#64748b" />
          </marker>
        </defs>

        {/* Draw directed edges (sender -> receiver) with amount labels */}
        {edges.map((edge) => {
          const src = nodeById.get(edge.source);
          const dst = nodeById.get(edge.target);
          if (!src || !dst) return null;

          // Connect right side of sender to left side of receiver
          const x1 = src.x + NODE_W;
          const y1 = src.y + NODE_H / 2;
          const x2 = dst.x;
          const y2 = dst.y + NODE_H / 2;

          // Midpoint for the transfer amount badge
          const midX = (x1 + x2) / 2;
          const midY = (y1 + y2) / 2;

          return (
            <g key={edge.id}>
              <line
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke="#64748b"
                strokeWidth={1.75}
                markerEnd="url(#arrowhead)"
              />
              {/* White pill behind amount label so lines never cut through text */}
              <rect
                x={midX - 30}
                y={midY - 9}
                width={60}
                height={18}
                rx={4}
                fill="#ffffff"
                stroke="#cbd5e1"
                strokeWidth={1}
              />
              <text
                x={midX}
                y={midY + 4}
                textAnchor="middle"
                fontSize={10}
                fontWeight={600}
                fill="#0f172a"
              >
                {formatCompactNaira(edge.amount)}
              </text>
            </g>
          );
        })}

        {/* Draw account node boxes on top of edges */}
        {positioned.map(({ account, x, y }) => {
          const isFocus = account.id === focusAccountId;
          const isExt = account.isExternal;
          const hasAlert = alertAccountIds?.has(account.id) ?? false;
          const isClickable = Boolean(hasAlert && !isFocus && onSelectAccount);

          // Color-code: blue = flagged focus account, red = external cash-out, white = other
          const fill = isFocus ? "#dbeafe" : isExt ? "#fee2e2" : "#ffffff";
          const stroke = isFocus
            ? "#2563eb"
            : isExt
            ? "#dc2626"
            : hasAlert
            ? "#2563eb"
            : "#94a3b8";
          const label = isFocus
            ? "FLAGGED ACCOUNT"
            : isExt
            ? "EXTERNAL CASH-OUT"
            : hasAlert
            ? "CLICK TO INSPECT"
            : account.bankCode;

          return (
            <g
              key={account.id}
              onClick={() => isClickable && onSelectAccount?.(account.id)}
              style={{ cursor: isClickable ? "pointer" : "default" }}
            >
              {/* Native SVG tooltip on hover */}
              <title>
                {account.accountRef} ({account.bankCode})
                {isClickable ? " — click to open alert" : ""}
              </title>
              <rect
                x={x}
                y={y}
                width={NODE_W}
                height={NODE_H}
                rx={8}
                fill={fill}
                stroke={stroke}
                strokeWidth={isFocus ? 2.25 : 1.5}
              />
              <text
                x={x + NODE_W / 2}
                y={y + 20}
                textAnchor="middle"
                fontSize={12}
                fontWeight={700}
                fill="#0f172a"
              >
                {account.accountRef}
              </text>
              <text
                x={x + NODE_W / 2}
                y={y + 36}
                textAnchor="middle"
                fontSize={9}
                fontWeight={600}
                fill={
                  isFocus
                    ? "#1e40af"
                    : isExt
                    ? "#991b1b"
                    : hasAlert
                    ? "#2563eb"
                    : "#475569"
                }
              >
                {label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}