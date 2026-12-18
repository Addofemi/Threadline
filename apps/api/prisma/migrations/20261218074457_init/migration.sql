-- CreateEnum
CREATE TYPE "AccountType" AS ENUM ('INDIVIDUAL', 'BUSINESS', 'PAYROLL', 'TRADER', 'COLLECTION', 'EXTERNAL');

-- CreateEnum
CREATE TYPE "Channel" AS ENUM ('NIP', 'USSD', 'POS', 'MOBILE', 'INTERNET');

-- CreateEnum
CREATE TYPE "AlertStatus" AS ENUM ('OPEN', 'UNDER_REVIEW', 'DISMISSED', 'ESCALATED');

-- CreateEnum
CREATE TYPE "CaseRecommendation" AS ENUM ('MONITOR', 'HOLD', 'ESCALATE', 'CLOSE_NO_ACTION');

-- CreateTable
CREATE TABLE "accounts" (
    "id" TEXT NOT NULL,
    "accountRef" TEXT NOT NULL,
    "bankCode" TEXT NOT NULL DEFAULT 'INTERNAL',
    "accountType" "AccountType" NOT NULL DEFAULT 'INDIVIDUAL',
    "isExternal" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transactions" (
    "id" TEXT NOT NULL,
    "txRef" TEXT NOT NULL,
    "senderAccountId" TEXT NOT NULL,
    "receiverAccountId" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "channel" "Channel" NOT NULL,
    "narration" TEXT NOT NULL DEFAULT '',
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "isFraudLabel" BOOLEAN NOT NULL DEFAULT false,
    "patternLabel" TEXT,

    CONSTRAINT "transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "alerts" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "groupKey" TEXT,
    "riskScore" INTEGER NOT NULL,
    "reasons" JSONB NOT NULL,
    "status" "AlertStatus" NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cases" (
    "id" TEXT NOT NULL,
    "alertId" TEXT NOT NULL,
    "assignedTo" TEXT,
    "notes" TEXT NOT NULL DEFAULT '',
    "recommendation" "CaseRecommendation" NOT NULL DEFAULT 'MONITOR',
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "accounts_accountRef_key" ON "accounts"("accountRef");

-- CreateIndex
CREATE INDEX "accounts_accountType_idx" ON "accounts"("accountType");

-- CreateIndex
CREATE INDEX "accounts_bankCode_idx" ON "accounts"("bankCode");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_txRef_key" ON "transactions"("txRef");

-- CreateIndex
CREATE INDEX "transactions_senderAccountId_occurredAt_idx" ON "transactions"("senderAccountId", "occurredAt");

-- CreateIndex
CREATE INDEX "transactions_receiverAccountId_occurredAt_idx" ON "transactions"("receiverAccountId", "occurredAt");

-- CreateIndex
CREATE INDEX "transactions_occurredAt_idx" ON "transactions"("occurredAt");

-- CreateIndex
CREATE INDEX "alerts_status_riskScore_idx" ON "alerts"("status", "riskScore");

-- CreateIndex
CREATE INDEX "alerts_groupKey_idx" ON "alerts"("groupKey");

-- CreateIndex
CREATE UNIQUE INDEX "cases_alertId_key" ON "cases"("alertId");

-- CreateIndex
CREATE INDEX "audit_logs_entityType_entityId_idx" ON "audit_logs"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "audit_logs_createdAt_idx" ON "audit_logs"("createdAt");

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_senderAccountId_fkey" FOREIGN KEY ("senderAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_receiverAccountId_fkey" FOREIGN KEY ("receiverAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cases" ADD CONSTRAINT "cases_alertId_fkey" FOREIGN KEY ("alertId") REFERENCES "alerts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
