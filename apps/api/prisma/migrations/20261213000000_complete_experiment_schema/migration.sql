-- CreateTable
CREATE TABLE IF NOT EXISTS "BenchmarkRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "scenarioId" TEXT NOT NULL,
    "scenarioName" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "configSnapshot" TEXT NOT NULL,
    "environmentInfo" TEXT,
    "warmupTrials" INTEGER NOT NULL DEFAULT 3,
    "measuredTrials" INTEGER NOT NULL DEFAULT 10,
    "startedAt" DATETIME,
    "finishedAt" DATETIME,
    "durationMs" INTEGER,
    "summary" TEXT,
    "cleanupStatus" TEXT NOT NULL DEFAULT 'cleaned',
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "BenchmarkTrial" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "benchmarkRunId" TEXT NOT NULL,
    "phase" TEXT NOT NULL,
    "trialIndex" INTEGER NOT NULL,
    "isWarmup" BOOLEAN NOT NULL DEFAULT false,
    "outcome" TEXT NOT NULL,
    "statusCode" INTEGER,
    "latencyMs" REAL NOT NULL,
    "errorCategory" TEXT,
    "expectedFailure" BOOLEAN NOT NULL DEFAULT false,
    "infraError" BOOLEAN NOT NULL DEFAULT false,
    "details" TEXT,
    "timestamp" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BenchmarkTrial_benchmarkRunId_fkey" FOREIGN KEY ("benchmarkRunId") REFERENCES "BenchmarkRun" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Diagnosis" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "runId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL,
    "confidence" TEXT NOT NULL,
    "confidenceRationale" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "findings" TEXT NOT NULL,
    "likelyCauses" TEXT NOT NULL,
    "evidence" TEXT NOT NULL,
    "limitations" TEXT NOT NULL,
    "recommendedChecks" TEXT NOT NULL,
    "engineContext" TEXT NOT NULL,
    "ruleEngineVersion" TEXT NOT NULL DEFAULT '1.0.0',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Diagnosis_runId_fkey" FOREIGN KEY ("runId") REFERENCES "Run" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Comparison" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "referenceRunId" TEXT NOT NULL,
    "candidateRunId" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "classification" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "isCompatible" BOOLEAN NOT NULL DEFAULT true,
    "incompatibilityReason" TEXT,
    "compatibilityWarnings" TEXT,
    "thresholds" TEXT NOT NULL,
    "metrics" TEXT NOT NULL,
    "findings" TEXT NOT NULL,
    "statisticalTests" TEXT,
    "algorithmVersion" TEXT NOT NULL DEFAULT '1.0.0',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Comparison_referenceRunId_fkey" FOREIGN KEY ("referenceRunId") REFERENCES "Run" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Comparison_candidateRunId_fkey" FOREIGN KEY ("candidateRunId") REFERENCES "Run" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BenchmarkRun_scenarioId_idx" ON "BenchmarkRun"("scenarioId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BenchmarkRun_status_idx" ON "BenchmarkRun"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BenchmarkRun_createdAt_idx" ON "BenchmarkRun"("createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BenchmarkTrial_benchmarkRunId_idx" ON "BenchmarkTrial"("benchmarkRunId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BenchmarkTrial_benchmarkRunId_phase_idx" ON "BenchmarkTrial"("benchmarkRunId", "phase");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Diagnosis_runId_idx" ON "Diagnosis"("runId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Diagnosis_runId_version_idx" ON "Diagnosis"("runId", "version");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Diagnosis_status_idx" ON "Diagnosis"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Diagnosis_createdAt_idx" ON "Diagnosis"("createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Comparison_referenceRunId_idx" ON "Comparison"("referenceRunId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Comparison_candidateRunId_idx" ON "Comparison"("candidateRunId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Comparison_mode_idx" ON "Comparison"("mode");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Comparison_classification_idx" ON "Comparison"("classification");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Comparison_createdAt_idx" ON "Comparison"("createdAt");

