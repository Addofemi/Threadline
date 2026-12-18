import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import { z } from "zod";

import { prisma } from "./db.js";
import { AlertStatus, CaseRecommendation } from "./generated/prisma/client.js";

const app = express();

// Dedicated port for Threadline API so it doesn't clash with other local projects
const PORT = Number(process.env.API_PORT ?? 4000);

// Allow the React frontend (we'll build it in apps/web) to call this API
app.use(cors());

// Parse incoming JSON request bodies (needed for POST /api/alerts/:id/case)
app.use(express.json());

// Validate query params for GET /api/alerts using Zod so bad inputs get a 400
const listAlertsQuerySchema = z.object({
  status: z.nativeEnum(AlertStatus).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

// Validate POST /api/alerts/:id/case body
const createCaseSchema = z.object({
  recommendation: z.nativeEnum(CaseRecommendation),
  notes: z.string().trim().min(3).max(2000),
  assignedTo: z.string().trim().min(2).max(120).default("analyst_demo"),
});

// ---------------------------------------------------------------------------
// 1. Health check: confirms both Express and PostgreSQL are reachable
// ---------------------------------------------------------------------------
app.get("/api/health", async (_req: Request, res: Response) => {
  await prisma.$queryRaw`SELECT 1`;
  res.json({ status: "ok", service: "threadline-api", database: "connected" });
});

// ---------------------------------------------------------------------------
// 2. Analyst queue: returns alerts ranked highest riskScore first
//    Example: GET /api/alerts?status=OPEN&limit=20
// ---------------------------------------------------------------------------
app.get("/api/alerts", async (req: Request, res: Response) => {
  const parsed = listAlertsQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({
      error: "Invalid query parameters",
      details: parsed.error.flatten(),
    });
    return;
  }

  const { status, limit } = parsed.data;

  const alerts = await prisma.alert.findMany({
    where: status ? { status } : undefined,
    orderBy: [{ riskScore: "desc" }, { createdAt: "desc" }],
    take: limit,
    select: {
      id: true,
      riskScore: true,
      reasons: true,
      status: true,
      groupKey: true,
      createdAt: true,
      account: {
        select: {
          id: true,
          accountRef: true,
          bankCode: true,
          accountType: true,
          isExternal: true,
        },
      },
      case: {
        select: {
          id: true,
          recommendation: true,
          assignedTo: true,
          updatedAt: true,
        },
      },
    },
  });

  res.json({ count: alerts.length, alerts });
});

// ---------------------------------------------------------------------------
// 3. Money-trail graph: traces incoming/outgoing hops around the flagged account
//    Example: GET /api/alerts/alt_9lmz4jum3293raf5ne87/graph?depth=2
// ---------------------------------------------------------------------------
app.get("/api/alerts/:id/graph", async (req: Request, res: Response) => {
  const alertId = req.params.id;
  const maxDepth = Math.min(Math.max(Number(req.query.depth ?? 2), 1), 3);

  const alert = await prisma.alert.findUnique({
    where: { id: alertId },
    select: {
      id: true,
      accountId: true,
      riskScore: true,
      status: true,
      reasons: true,
      account: {
        select: {
          id: true,
          accountRef: true,
          bankCode: true,
          accountType: true,
          isExternal: true,
        },
      },
    },
  });

  if (!alert) {
    res.status(404).json({ error: "Alert not found" });
    return;
  }

  // BFS traversal (both upstream senders and downstream receivers)
  const visitedAccounts = new Set<string>([alert.accountId]);
  const frontier = new Set<string>([alert.accountId]);
  const edgeMap = new Map<
    string,
    {
      id: string;
      txRef: string;
      source: string;
      target: string;
      amount: string;
      channel: string;
      narration: string | null;
      occurredAt: Date;
    }
  >();

  for (let hop = 0; hop < maxDepth && frontier.size > 0; hop++) {
    const ids = [...frontier];
    frontier.clear();

    const txs = await prisma.transaction.findMany({
      where: {
        OR: [
          { senderAccountId: { in: ids } },
          { receiverAccountId: { in: ids } },
        ],
      },
      orderBy: { occurredAt: "asc" },
      select: {
        id: true,
        txRef: true,
        senderAccountId: true,
        receiverAccountId: true,
        amount: true,
        channel: true,
        narration: true,
        occurredAt: true,
      },
    });

    for (const tx of txs) {
      if (!edgeMap.has(tx.id)) {
        edgeMap.set(tx.id, {
          id: tx.id,
          txRef: tx.txRef,
          source: tx.senderAccountId,
          target: tx.receiverAccountId,
          amount: tx.amount.toString(),
          channel: tx.channel,
          narration: tx.narration,
          occurredAt: tx.occurredAt,
        });
      }

      for (const neighbor of [tx.senderAccountId, tx.receiverAccountId]) {
        if (!visitedAccounts.has(neighbor)) {
          visitedAccounts.add(neighbor);
          frontier.add(neighbor);
        }
      }
    }
  }

  const nodes = await prisma.account.findMany({
    where: { id: { in: [...visitedAccounts] } },
    select: {
      id: true,
      accountRef: true,
      bankCode: true,
      accountType: true,
      isExternal: true,
    },
  });

  // Record audit trail for compliance (every graph view is logged)
  await prisma.auditLog.create({
    data: {
      action: "VIEW_GRAPH",
      actor: "analyst_demo",
      entityType: "Alert",
      entityId: alert.id,
      metadata: { depth: maxDepth, nodeCount: nodes.length, edgeCount: edgeMap.size },
    },
  });

  res.json({
    alertId: alert.id,
    focusAccountId: alert.accountId,
    depth: maxDepth,
    nodes,
    edges: [...edgeMap.values()],
  });
});

// ---------------------------------------------------------------------------
// 4. Case management: human analyst records a recommendation (no auto-block)
//    Example: POST /api/alerts/alt_9lmz4jum3293raf5ne87/case
// ---------------------------------------------------------------------------
app.post("/api/alerts/:id/case", async (req: Request, res: Response) => {
  const alertId = req.params.id;
  const parsed = createCaseSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: "Invalid request body",
      details: parsed.error.flatten(),
    });
    return;
  }

  const alert = await prisma.alert.findUnique({ where: { id: alertId } });
  if (!alert) {
    res.status(404).json({ error: "Alert not found" });
    return;
  }

  const { recommendation, notes, assignedTo } = parsed.data;

  // Create or update the case, update alert status, and write an audit log atomically
  const savedCase = await prisma.$transaction(async (tx) => {
    const c = await tx.case.upsert({
      where: { alertId },
      update: { recommendation, notes, assignedTo },
      create: { alertId, recommendation, notes, assignedTo },
    });

    await tx.alert.update({
      where: { id: alertId },
      data: {
        status:
          recommendation === "CLOSE_NO_ACTION"
            ? AlertStatus.CLOSED
            : AlertStatus.UNDER_REVIEW,
      },
    });

    await tx.auditLog.create({
      data: {
        action: "UPSERT_CASE",
        actor: assignedTo,
        entityType: "Case",
        entityId: c.id,
        metadata: { alertId, recommendation },
      },
    });

    return c;
  });

  res.status(201).json({ case: savedCase });
});

// ---------------------------------------------------------------------------
// Global error handler (Express 5 automatically routes async errors here)
// ---------------------------------------------------------------------------
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error("[API Error]", err);
  res.status(500).json({ error: "Internal server error" });
});

app.listen(PORT, () => {
  console.log(`Threadline API running on http://localhost:${PORT}`);
});