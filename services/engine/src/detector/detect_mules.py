"""
Threadline — Rule-Based Mule Chain Detector & Explainer

Reads accounts and transactions from PostgreSQL, flags rapid pass-through
behavior (inflow -> quick split/forward -> external cash-out), writes
plain-English alerts into the `alerts` table, and prints an evaluation summary.

IMPORTANT: The detection rules NEVER read `isFraudLabel` or `patternLabel`.
Those columns are loaded separately at the very end purely for grading.
"""

from __future__ import annotations

import json
import os
import random
import string
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import pandas as pd
import psycopg
from dotenv import load_dotenv

# ---------------------------------------------------------------------------
# 1. Load & clean shared DATABASE_URL from the monorepo root (Threadline/.env)
# ---------------------------------------------------------------------------
REPO_ROOT = Path(__file__).resolve().parents[4]
load_dotenv(REPO_ROOT / ".env")


def clean_psycopg_url(url: str) -> str:
    """Strip Prisma's ?schema=... parameter because psycopg/libpq rejects it."""
    parts = urlsplit(url)
    query = [(k, v) for k, v in parse_qsl(parts.query) if k != "schema"]
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment))


raw_url = os.getenv("DATABASE_URL")
if not raw_url:
    raise RuntimeError(f"DATABASE_URL not found. Checked: {REPO_ROOT / '.env'}")
DATABASE_URL = clean_psycopg_url(raw_url)


def make_alert_id() -> str:
    """Generate a unique alert ID compatible with Prisma's String @id column."""
    alphabet = string.ascii_lowercase + string.digits
    return f"alt_{''.join(random.choices(alphabet, k=20))}"


# ---------------------------------------------------------------------------
# 2. Load data (strictly separating detector inputs from grading labels)
# ---------------------------------------------------------------------------
def load_tables() -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Return (accounts_df, tx_for_detector_df, tx_labels_df)."""
    with psycopg.connect(DATABASE_URL) as conn:
        accounts = pd.read_sql(
            """
            SELECT id, "accountRef", "bankCode", "accountType", "isExternal"
            FROM accounts
            """,
            conn,
        )

        # Detector sees ONLY real-world banking fields — no ground-truth labels.
        tx_detector = pd.read_sql(
            """
            SELECT id, "txRef", "senderAccountId", "receiverAccountId",
                   amount::float8 AS amount, channel, narration, "occurredAt"
            FROM transactions
            ORDER BY "occurredAt" ASC
            """,
            conn,
        )

        # Separate frame used ONLY after detection to score Precision & Recall.
        tx_labels = pd.read_sql(
            """
            SELECT "senderAccountId", "receiverAccountId", "isFraudLabel", "patternLabel"
            FROM transactions
            """,
            conn,
        )

    return accounts, tx_detector, tx_labels


# ---------------------------------------------------------------------------
# 3. Rule engine: detect rapid pass-through mule hubs & cash-out accounts
# ---------------------------------------------------------------------------
def detect_rapid_passthrough(
    accounts: pd.DataFrame,
    tx: pd.DataFrame,
    window_minutes: int = 30,
    min_passthrough_ratio: float = 0.75,
    min_inflow_amount: float = 150_000.0,
) -> list[dict]:
    """
    Flag accounts that receive a sizable transfer and rapidly forward >= 75%
    of that amount to other accounts within `window_minutes`.

    Why this separates mules from look-alike benign patterns:
    - PAYROLL sends to many people, but doesn't rapidly forward a fresh inflow.
    - TRADER & COLLECTION receive from many people, rather than immediately
      splitting and emptying each large deposit within minutes.
    """
    external_map = dict(zip(accounts["id"], accounts["isExternal"]))
    ref_map = dict(zip(accounts["id"], accounts["accountRef"]))

    # Pre-group outgoing transfers by senderAccountId for fast time-window lookups.
    outgoing_by_sender = {
        acc_id: grp.sort_values("occurredAt")
        for acc_id, grp in tx.groupby("senderAccountId")
    }

    alerts: list[dict] = []
    flagged_accounts: set[str] = set()

    for _, inflow in tx.iterrows():
        mule_id = inflow["receiverAccountId"]

        # Skip external accounts (we don't see their outgoing transfers anyway)
        # and avoid creating duplicate alerts for the same account.
        if external_map.get(mule_id, False) or mule_id in flagged_accounts:
            continue

        in_amount = float(inflow["amount"])
        if in_amount < min_inflow_amount:
            continue

        out_df = outgoing_by_sender.get(mule_id)
        if out_df is None or out_df.empty:
            continue

        t_start = inflow["occurredAt"]
        t_end = t_start + timedelta(minutes=window_minutes)

        # Find all outgoing transfers sent within the rapid pass-through window.
        quick_outs = out_df[(out_df["occurredAt"] > t_start) & (out_df["occurredAt"] <= t_end)]
        if quick_outs.empty:
            continue

        out_total = float(quick_outs["amount"].sum())
        ratio = out_total / in_amount

        if ratio < min_passthrough_ratio:
            continue

        # Build plain-English reasons for the human analyst (no black-box scores).
        distinct_receivers = quick_outs["receiverAccountId"].nunique()
        external_outs = quick_outs[
            quick_outs["receiverAccountId"].map(lambda x: external_map.get(x, False))
        ]
        fastest_mins = int(
            (quick_outs["occurredAt"].min() - t_start).total_seconds() // 60
        )

        score = 55
        reasons = [
            f"Received NGN {in_amount:,.2f} from {ref_map.get(inflow['senderAccountId'], 'unknown')} "
            f"and forwarded NGN {out_total:,.2f} ({ratio * 100:.0f}%) within {window_minutes} minutes "
            f"(first hop in {max(fastest_mins, 1)} min)."
        ]

        if distinct_receivers >= 2:
            score += 20
            reasons.append(
                f"Rapidly split funds across {distinct_receivers} distinct destination accounts."
            )

        if not external_outs.empty:
            score += 20
            ext_refs = ", ".join(ref_map.get(r, r) for r in external_outs["receiverAccountId"].unique())
            reasons.append(
                f"Cashed out NGN {float(external_outs['amount'].sum()):,.2f} to external bank account(s): {ext_refs}."
            )

        if ratio >= 0.90:
            score += 5

        flagged_accounts.add(mule_id)
        alerts.append(
            {
                "id": make_alert_id(),
                "accountId": mule_id,
                "accountRef": ref_map.get(mule_id, mule_id),
                "groupKey": f"passthrough_{inflow['id']}",
                "riskScore": min(score, 100),
                "reasons": reasons,
                "status": "OPEN",
                "createdAt": datetime.now(timezone.utc),
            }
        )

    return alerts


# ---------------------------------------------------------------------------
# 4. Save alerts to PostgreSQL (replaces previous OPEN alerts for clean reruns)
# ---------------------------------------------------------------------------
def save_alerts(alerts: list[dict]) -> None:
    with psycopg.connect(DATABASE_URL) as conn:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM alerts WHERE status = 'OPEN';")
            for a in alerts:
                cur.execute(
                    """
                    INSERT INTO alerts (id, "accountId", "groupKey", "riskScore", reasons, status, "createdAt")
                    VALUES (%s, %s, %s, %s, %s::jsonb, %s, %s)
                    """,
                    (
                        a["id"],
                        a["accountId"],
                        a["groupKey"],
                        a["riskScore"],
                        json.dumps(a["reasons"]),
                        a["status"],
                        a["createdAt"],
                    ),
                )
        conn.commit()


# ---------------------------------------------------------------------------
# 5. Evaluation report (uses hidden labels strictly after detection)
# ---------------------------------------------------------------------------
def evaluate_alerts(alerts: list[dict], tx_labels: pd.DataFrame) -> None:
    # An account counts as a true mule if it BOTH received and sent fraud-labeled hops
    # (intermediate nodes: Mule A, Mule B, Mule C).
    fraud_tx = tx_labels[tx_labels["isFraudLabel"] == True]  # noqa: E712
    true_receivers = set(fraud_tx["receiverAccountId"])
    true_senders = set(fraud_tx["senderAccountId"])
    true_mules = true_receivers.intersection(true_senders)

    flagged_ids = {a["accountId"] for a in alerts}
    true_positives = flagged_ids.intersection(true_mules)
    false_positives = flagged_ids - true_mules
    missed = true_mules - flagged_ids

    precision = len(true_positives) / len(flagged_ids) if flagged_ids else 0.0
    recall = len(true_positives) / len(true_mules) if true_mules else 0.0

    print(f"Alerts generated:      {len(alerts)}")
    print(f"True mule accounts:    {len(true_mules)} (Mule A/B/C across all chains)")
    print(f"True positives:        {len(true_positives)}")
    print(f"False positives:       {len(false_positives)}")
    print(f"Missed mules:          {len(missed)}")
    print(f"Precision:             {precision * 100:.1f}%")
    print(f"Recall:                {recall * 100:.1f}%")

    if alerts:
        print("\nSample alert (top risk score):")
        top = max(alerts, key=lambda x: x["riskScore"])
        print(f"  Account:    {top['accountRef']}")
        print(f"  Risk score: {top['riskScore']}/100")
        for r in top["reasons"]:
            print(f"  - {r}")


def main() -> None:
    accounts, tx_detector, tx_labels = load_tables()
    alerts = detect_rapid_passthrough(accounts, tx_detector)
    save_alerts(alerts)
    evaluate_alerts(alerts, tx_labels)


if __name__ == "__main__":
    main()