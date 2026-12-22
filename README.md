# Threadline

Anti-money laundering (AML) detection platform built with a reproducible synthetic Nigerian banking transaction generator, a rule-based mule detection engine, a TypeScript/Express REST API backed by PostgreSQL, and a React/Vite analyst dashboard.

## Architecture

```text
Threadline/
├── apps/
│   ├── api/          # Node.js, TypeScript, Express 5, Prisma 7 REST API (port 4000)
│   └── web/          # Vite, React, TypeScript AML analyst dashboard (port 5173)
└── services/
    └── engine/       # Python synthetic data generator & rule-based mule detector


- **Database:** Dockerized PostgreSQL on port `5434` (managed via Prisma 7).
- **Detection Logic:** Rapid pass-through heuristic (`inflow -> quick split/forward -> external cash-out`) with deterministic seeds for reproducible evaluation.
- **Analyst Frontend:** Ranked alert queue with search and status filtering, interactive SVG MoneyTrailGraph with noise-reduction filters, and case recommendation workflow.

## Prerequisites

- **Node.js** & **npm**
- **Python 3.11+**
- **Docker** (for PostgreSQL)

## Environment Setup

Create a `.env` file in the repo root (`Threadline/.env`) with your PostgreSQL connection string:

```env
DATABASE_URL="postgresql://USER:PASSWORD@localhost:5434/threadline?schema=public"
API_PORT=4000
```

> **Note:** Both Prisma and the Python engine share this single `.env`. The Python scripts automatically strip `?schema=public` for `psycopg` compatibility.

## 1. Run the Data Engine (`services/engine`)

```powershell
cd services/engine
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt

# Seed reproducible synthetic data (301 accounts, ~1,497 transactions, 8 mule chains)
python src\generator\generate_data.py --seed 42 --reset

# Run the rule-based mule detector and print Precision/Recall
python src\detector\detect_mules.py
```

## 2. Run the API Server (`apps/api`)

```powershell
cd apps/api
npm install

# Generate Prisma client if setting up fresh
npx prisma generate

# Start the API server on http://localhost:4000
node node_modules/tsx/dist/cli.mjs src/server.ts
```

> We invoke `tsx` directly via `node node_modules/tsx/dist/cli.mjs` to avoid Windows/PowerShell shim quirks.

## API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Verifies Express and PostgreSQL connectivity |
| `GET` | `/api/alerts?status=OPEN&limit=20` | Ranked analyst alert queue |
| `GET` | `/api/alerts/:id/graph?depth=2` | BFS transaction trail around a flagged account (logs `VIEW_GRAPH` audit event) |
| `POST` | `/api/alerts/:id/case` | Records a human analyst recommendation (`MONITOR`, `HOLD`, `ESCALATE`, `CLOSE_NO_ACTION`) and logs `UPSERT_CASE` |

## Collaborator Workflow

1. Create a feature branch before making changes (`git checkout -b feat/your-feature`).
2. Never commit `.env`, `node_modules/`, or `.venv/` (already ignored via `.gitignore`).
3. When adding Prisma schema changes, update `schema.prisma` and share the migration commit.