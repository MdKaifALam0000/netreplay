import { prisma } from '../db.js';
import { NotFoundError } from '../../errors/api-error.js';
import { diagnosisEngine } from './engine.js';
import type { DiagnosisResponse, DiagnoseRunBody } from '../../schemas/diagnosis.js';

export class DiagnosisService {
  /**
   * Generates or regenerates a diagnosis for a completed or failed experiment run.
   */
  async diagnose(
    runId: string,
    options: DiagnoseRunBody = {}
  ): Promise<DiagnosisResponse> {
    const run = await prisma.run.findUnique({
      where: { id: runId },
      include: {
        requests: { orderBy: { requestIndex: 'asc' } },
        events: { orderBy: { timestamp: 'asc' } },
      },
    });

    if (!run) {
      throw new NotFoundError(`Run with ID '${runId}' was not found`);
    }

    // Check if a previous diagnosis exists
    const latestExisting = await prisma.diagnosis.findFirst({
      where: { runId },
      orderBy: { version: 'desc' },
    });

    if (latestExisting && !options.forceRegenerate) {
      return this.formatDiagnosisRecord(latestExisting);
    }

    // Optional Replay Run
    let originalRun: any = undefined;
    if (run.replayedFromId) {
      originalRun = await prisma.run.findUnique({
        where: { id: run.replayedFromId },
        include: { requests: true },
      });
    }

    // Optional Baseline Run
    let baselineRun: any = undefined;
    if (options.baselineRunId) {
      baselineRun = await prisma.run.findUnique({
        where: { id: options.baselineRunId },
        include: { requests: true },
      });
    }

    // Execute Diagnosis Engine
    const diagnosisResult = diagnosisEngine.diagnose(run, {
      originalRun,
      baselineRun,
    });

    const nextVersion = (latestExisting?.version ?? 0) + 1;

    // Persist diagnosis record in SQLite
    const created = await prisma.diagnosis.create({
      data: {
        runId,
        version: nextVersion,
        status: diagnosisResult.status,
        confidence: diagnosisResult.confidence,
        confidenceRationale: diagnosisResult.confidenceRationale,
        summary: diagnosisResult.summary,
        findings: JSON.stringify(diagnosisResult.findings),
        likelyCauses: JSON.stringify(diagnosisResult.likelyCauses),
        evidence: JSON.stringify(diagnosisResult.evidence),
        limitations: JSON.stringify(diagnosisResult.limitations),
        recommendedChecks: JSON.stringify(diagnosisResult.recommendedChecks),
        engineContext: JSON.stringify(diagnosisResult.engineContext),
        ruleEngineVersion: diagnosisResult.ruleEngineVersion,
      },
    });

    return this.formatDiagnosisRecord(created);
  }

  /**
   * Retrieves the latest diagnosis for a run.
   */
  async getLatest(runId: string): Promise<DiagnosisResponse> {
    const run = await prisma.run.findUnique({ where: { id: runId } });
    if (!run) {
      throw new NotFoundError(`Run with ID '${runId}' was not found`);
    }

    const diagnosis = await prisma.diagnosis.findFirst({
      where: { runId },
      orderBy: { version: 'desc' },
    });

    if (!diagnosis) {
      throw new NotFoundError(
        `No diagnosis has been generated for run '${runId}'. Use POST /api/v1/runs/${runId}/diagnose to generate one.`
      );
    }

    return this.formatDiagnosisRecord(diagnosis);
  }

  /**
   * Retrieves historical diagnoses for an audit trail.
   */
  async listHistory(runId: string): Promise<DiagnosisResponse[]> {
    const run = await prisma.run.findUnique({ where: { id: runId } });
    if (!run) {
      throw new NotFoundError(`Run with ID '${runId}' was not found`);
    }

    const diagnoses = await prisma.diagnosis.findMany({
      where: { runId },
      orderBy: { version: 'desc' },
    });

    return diagnoses.map((d) => this.formatDiagnosisRecord(d));
  }

  private formatDiagnosisRecord(record: any): DiagnosisResponse {
    return {
      id: record.id,
      runId: record.runId,
      version: record.version,
      status: record.status as any,
      confidence: record.confidence as any,
      confidenceRationale: record.confidenceRationale,
      summary: record.summary,
      findings: JSON.parse(record.findings),
      likelyCauses: JSON.parse(record.likelyCauses),
      evidence: JSON.parse(record.evidence),
      limitations: JSON.parse(record.limitations),
      recommendedChecks: JSON.parse(record.recommendedChecks),
      engineContext: JSON.parse(record.engineContext),
      ruleEngineVersion: record.ruleEngineVersion,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
    };
  }
}

export const diagnosisService = new DiagnosisService();
