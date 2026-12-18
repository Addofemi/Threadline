"""
Threadline — Seeded Synthetic Nigerian Banking Transaction Generator

Generates pseudonymized accounts and transactions directly into the PostgreSQL
tables managed by Prisma. Designed to be deterministic: passing the same --seed
produces the exact same accounts, transfers, and evaluation labels on any laptop.
"""

from __future__ import annotations

import argparse
import os
import random
import string
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
import psycopg
from dotenv import load_dotenv

# ---------------------------------------------------------------------------
# 1. Load shared environment config from the monorepo root (Threadline/.env)
# ---------------------------------------------------------------------------
# Path(__file__).resolve() gives the exact path to this script regardless of
# which folder you run it from, working identically on Windows, macOS, and Linux.
REPO_ROOT = Path(__file__).resolve().parents[4]
load_dotenv(REPO_ROOT / ".env")

DATABASE_URL = os.getenv("DATABASE_URL")
if not DATABASE_URL:
    raise RuntimeError(f"DATABASE_URL not found. Checked: {REPO_ROOT / '.env'}")

# Strip Prisma's ?schema=... parameter because psycopg/libpq doesn't accept it.
def clean_psycopg_url(url: str) -> str:
    parts = urlsplit(url)
    query = [(k, v) for k, v in parse_qsl(parts.query) if k != "schema"]
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment))

DATABASE_URL = clean_psycopg_url(DATABASE_URL)
# External Nigerian bank codes (synthetic labels representing outside banks)
EXTERNAL_BANK_CODES = ["044", "057", "058", "011", "033", "214", "070"]

# Realistic free-text narrations (messy, just like real NIP/USSD transfers)
NORMAL_NARRATIONS = [
    "Foodstuff market",
    "Uber ride",
    "Rent balance",
    "Data sub",
    "Shop supply",
    "School fees",
    "POS withdrawal",
    "Electricity bill",
    "Lunch money",
    "Transport fare",
    "",
]

PAYROLL_NARRATIONS = ["Salary payment", "Monthly stipend", "Staff payroll"]
TRADER_NARRATIONS = ["Order payment", "Goods bought", "Market transfer", "Bal payment"]
COOP_NARRATIONS = ["Monthly dues", "Cooperative contrib", "Tithe/Offering", "Group savings"]
MULE_NARRATIONS = ["Urgent refund", "Settlement", "Transfer", "Payment", ""]

CHANNELS = ["NIP", "USSD", "POS", "MOBILE", "INTERNET"]


def make_id(prefix: str, rng: random.Random, length: int = 20) -> str:
    """Create a deterministic, collision-resistant ID using the local RNG."""
    alphabet = string.ascii_lowercase + string.digits
    return f"{prefix}_{''.join(rng.choices(alphabet, k=length))}"


def money(value: float) -> Decimal:
    """Convert a numeric amount to exact 2-decimal-place Naira (never raw float)."""
    return Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def generate_dataset(
    seed: int,
    num_individuals: int = 250,
    num_external: int = 40,
    num_normal_tx: int = 1200,
    num_mule_chains: int = 8,
    days_back: int = 30,
) -> tuple[list[tuple], list[tuple]]:
    """
    Build deterministic (accounts_rows, transactions_rows) ready for PostgreSQL COPY.

    Tuple column orders match the Prisma schema exactly:
    - accounts: (id, accountRef, bankCode, accountType, isExternal, createdAt)
    - transactions: (id, txRef, senderAccountId, receiverAccountId, amount,
                     channel, narration, occurredAt, isFraudLabel, patternLabel)
    """
    # Use an isolated RNG instance so no external library can alter its state.
    rng = random.Random(seed)

    # Fixed anchor timestamp so the same seed produces the exact same dates.
    anchor = datetime(2026, 12, 1, 9, 0, 0, tzinfo=timezone.utc)
    start_time = anchor - timedelta(days=days_back)

    accounts: list[tuple] = []
    transactions: list[tuple] = []
    tx_counter = 1

    def next_tx_ref() -> str:
        nonlocal tx_counter
        ref = f"TXN-{seed}-{tx_counter:06d}"
        tx_counter += 1
        return ref

    def add_account(
        ref_prefix: str,
        index: int,
        account_type: str,
        bank_code: str = "INTERNAL",
        is_external: bool = False,
    ) -> str:
        acc_id = make_id("acc", rng)
        acc_ref = f"{ref_prefix}-{seed}-{index:04d}"
        accounts.append((acc_id, acc_ref, bank_code, account_type, is_external, start_time))
        return acc_id

    # -----------------------------------------------------------------------
    # 2. Create pseudonymized accounts (zero real names or BVN/account numbers)
    # -----------------------------------------------------------------------
    individual_ids = [
        add_account("IND", i, "INDIVIDUAL") for i in range(1, num_individuals + 1)
    ]
    external_ids = [
        add_account(
            "EXT",
            i,
            "EXTERNAL",
            bank_code=rng.choice(EXTERNAL_BANK_CODES),
            is_external=True,
        )
        for i in range(1, num_external + 1)
    ]

    # Look-alike benign accounts (crucial for testing false positives!)
    payroll_ids = [add_account("PAY", i, "PAYROLL") for i in range(1, 4)]
    trader_ids = [add_account("TRD", i, "TRADER") for i in range(1, 6)]
    coop_ids = [add_account("COL", i, "COLLECTION") for i in range(1, 4)]

    # -----------------------------------------------------------------------
    # 3. Normal everyday transfers (background noise)
    # -----------------------------------------------------------------------
    total_seconds = days_back * 24 * 3600
    for _ in range(num_normal_tx):
        sender = rng.choice(individual_ids)
        receiver = rng.choice(individual_ids + external_ids)
        if sender == receiver:
            continue

        occurred_at = start_time + timedelta(seconds=rng.randint(0, total_seconds))
        amount = money(rng.uniform(500, 150_000))
        channel = rng.choices(CHANNELS, weights=[45, 15, 15, 20, 5], k=1)[0]
        narration = rng.choice(NORMAL_NARRATIONS)

        transactions.append(
            (
                make_id("tx", rng),
                next_tx_ref(),
                sender,
                receiver,
                amount,
                channel,
                narration,
                occurred_at,
                False,
                "normal",
            )
        )

    # -----------------------------------------------------------------------
    # 4. Look-alike benign pattern: PAYROLL (1 sender -> many staff at once)
    # -----------------------------------------------------------------------
    for p_id in payroll_ids:
        payday = anchor - timedelta(days=rng.randint(1, 5))
        staff = rng.sample(individual_ids, k=min(25, len(individual_ids)))
        for s_id in staff:
            occurred_at = payday + timedelta(minutes=rng.randint(0, 30))
            amount = money(rng.choice([85_000, 120_000, 180_000, 250_000, 350_000]))
            transactions.append(
                (
                    make_id("tx", rng),
                    next_tx_ref(),
                    p_id,
                    s_id,
                    amount,
                    "INTERNET",
                    rng.choice(PAYROLL_NARRATIONS),
                    occurred_at,
                    False,
                    "payroll",
                )
            )

    # -----------------------------------------------------------------------
    # 5. Look-alike benign pattern: TRADER (many buyers -> 1 merchant account)
    # -----------------------------------------------------------------------
    for t_id in trader_ids:
        buyers = rng.sample(individual_ids, k=min(20, len(individual_ids)))
        for b_id in buyers:
            occurred_at = start_time + timedelta(seconds=rng.randint(0, total_seconds))
            amount = money(rng.uniform(3_500, 45_000))
            transactions.append(
                (
                    make_id("tx", rng),
                    next_tx_ref(),
                    b_id,
                    t_id,
                    amount,
                    rng.choices(["NIP", "POS", "USSD"], weights=[50, 35, 15], k=1)[0],
                    rng.choice(TRADER_NARRATIONS),
                    occurred_at,
                    False,
                    "trader",
                )
            )

    # -----------------------------------------------------------------------
    # 6. Look-alike benign pattern: COLLECTION (church / cooperative pool)
    # -----------------------------------------------------------------------
    for c_id in coop_ids:
        service_day = anchor - timedelta(days=rng.randint(2, 10))
        members = rng.sample(individual_ids, k=min(30, len(individual_ids)))
        for m_id in members:
            occurred_at = service_day + timedelta(minutes=rng.randint(0, 180))
            amount = money(rng.choice([2_000, 5_000, 10_000, 20_000]))
            transactions.append(
                (
                    make_id("tx", rng),
                    next_tx_ref(),
                    m_id,
                    c_id,
                    amount,
                    rng.choices(["NIP", "USSD", "MOBILE"], weights=[50, 30, 20], k=1)[0],
                    rng.choice(COOP_NARRATIONS),
                    occurred_at,
                    False,
                    "church_coop",
                )
            )

    # -----------------------------------------------------------------------
    # 7. Fraud pattern: MULE CHAIN (Victim -> Mule A -> Mule B/C -> External)
    #    Rapid pass-through within minutes, splitting funds to evade thresholds.
    # -----------------------------------------------------------------------
    for _ in range(num_mule_chains):
        victim, mule_a, mule_b, mule_c = rng.sample(individual_ids, k=4)
        ext_cashout_1, ext_cashout_2 = rng.sample(external_ids, k=2)

        t0 = start_time + timedelta(seconds=rng.randint(total_seconds // 3, total_seconds - 7200))
        stolen_total = money(rng.uniform(400_000, 1_800_000))

        # Hop 1: Victim -> Mule A
        transactions.append(
            (
                make_id("tx", rng),
                next_tx_ref(),
                victim,
                mule_a,
                stolen_total,
                "MOBILE",
                rng.choice(MULE_NARRATIONS),
                t0,
                True,
                "mule_chain",
            )
        )

        # Hop 2: Mule A rapidly splits funds to Mule B and Mule C (2–10 mins later)
        split_ratio = rng.uniform(0.42, 0.58)
        part_b = money(float(stolen_total) * split_ratio)
        part_c = money(float(stolen_total) - float(part_b))
        t1_b = t0 + timedelta(minutes=rng.randint(2, 8))
        t1_c = t0 + timedelta(minutes=rng.randint(3, 10))

        for target, amt, ts in [(mule_b, part_b, t1_b), (mule_c, part_c, t1_c)]:
            transactions.append(
                (
                    make_id("tx", rng),
                    next_tx_ref(),
                    mule_a,
                    target,
                    amt,
                    "NIP",
                    rng.choice(MULE_NARRATIONS),
                    ts,
                    True,
                    "mule_chain",
                )
            )

        # Hop 3: Mule B and Mule C cash out rapidly to external banks (2–12 mins later)
        for src, dst, amt, prev_t in [
            (mule_b, ext_cashout_1, money(float(part_b) * 0.96), t1_b),
            (mule_c, ext_cashout_2, money(float(part_c) * 0.95), t1_c),
        ]:
            transactions.append(
                (
                    make_id("tx", rng),
                    next_tx_ref(),
                    src,
                    dst,
                    amt,
                    "NIP",
                    rng.choice(MULE_NARRATIONS),
                    prev_t + timedelta(minutes=rng.randint(2, 12)),
                    True,
                    "mule_chain",
                )
            )

    return accounts, transactions


def load_into_postgres(accounts: list[tuple], transactions: list[tuple], reset: bool) -> None:
    """Bulk-load generated rows into PostgreSQL using psycopg 3 COPY."""
    with psycopg.connect(DATABASE_URL) as conn:
        with conn.cursor() as cur:
            if reset:
                # Truncate in dependency order so foreign keys stay happy.
                cur.execute(
                    "TRUNCATE TABLE audit_logs, cases, alerts, transactions, accounts CASCADE;"
                )

            # Column names are double-quoted because Prisma created camelCase columns.
            with cur.copy(
                """
                COPY accounts (
                    id, "accountRef", "bankCode", "accountType", "isExternal", "createdAt"
                ) FROM STDIN
                """
            ) as copy:
                for row in accounts:
                    copy.write_row(row)

            with cur.copy(
                """
                COPY transactions (
                    id, "txRef", "senderAccountId", "receiverAccountId",
                    amount, channel, narration, "occurredAt",
                    "isFraudLabel", "patternLabel"
                ) FROM STDIN
                """
            ) as copy:
                for row in transactions:
                    copy.write_row(row)

        conn.commit()


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate synthetic Threadline banking data.")
    parser.add_argument("--seed", type=int, default=42, help="Random seed for reproducible runs")
    parser.add_argument(
        "--reset",
        action="store_true",
        help="Clear existing tables before loading the new synthetic dataset",
    )
    args = parser.parse_args()

    accounts, transactions = generate_dataset(seed=args.seed)
    load_into_postgres(accounts, transactions, reset=args.reset)

    fraud_count = sum(1 for row in transactions if row[8] is True)
    print(f"Seed: {args.seed}")
    print(f"Inserted accounts:     {len(accounts)}")
    print(f"Inserted transactions: {len(transactions)} ({fraud_count} fraud-labeled mule hops)")


if __name__ == "__main__":
    main() 