/**
 * NetReplay Benchmark Orchestration Service
 *
 * Coordinates scenario retrieval, execution scheduling, querying, cancellation,
 * and report generation for benchmark runs.
 */

import { prisma } from './db.js';
import { benchmarkRunner } from './benchmark-runner.js';
import { experimentRunner } from './experiment-runner.js';
import { minimizerEngine } from './minimizer.js';
import { getScenario, listScenarios } from './benchmark-scenarios.js';
import { benchmarkReportService } from './benchmark-report-service.js';
import {
  StartBenchmarkInput,
  BenchmarkRunResponse,
  BenchmarkTrialResponse,
  ListBenchmarkRunsQuery,
  BenchmarkScenarioDefinition,
} from '../schemas/benchmark.js';
import { NotFoundError, ConflictError, BadRequestError } from '../errors/api-error.js';

function formatBenchmarkRun(record: any): BenchmarkRunResponse {
  return {
    id: record.id,
    scenarioId: record.scenarioId,
    scenarioName: record.scenarioName,
    status: record.status as any,
    configSnapshot: record.configSnapshot ? JSON.parse(record.configSnapshot) : {},
    environmentInfo: record.environmentInfo ? JSON.parse(record.environmentInfo) : null,
    warmupTrials: record.warmupTrials,
    measuredTrials: record.measuredTrials,
    startedAt: record.startedAt ? record.startedAt.toISOString() : null,
    finishedAt: record.finishedAt ? record.finishedAt.toISOString() : null,
    durationMs: record.durationMs ?? null,
    summary: record.summary ? JSON.parse(record.summary) : null,
    cleanupStatus: record.cleanupStatus,
    errorCode: record.errorCode ?? null,
    errorMessage: record.errorMessage ?? null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

export class BenchmarkService {
  public listScenarios(): BenchmarkScenarioDefinition[] {
    return listScenarios();
  }

  public getScenario(id: string): BenchmarkScenarioDefinition {
    const scenario = getScenario(id);
    if (!scenario) {
      throw new NotFoundError(`Benchmark scenario with ID '${id}' was not found`);
    }
    return scenario;
  }

  public async start(input: StartBenchmarkInput): Promise<BenchmarkRunResponse> {
    if (benchmarkRunner.isBusy() || experimentRunner.isBusy() || minimizerEngine.isBusy()) {
      const activeId =
        benchmarkRunner.getActiveBenchmarkId() ||
        experimentRunner.getActiveRunId() ||
        minimizerEngine.getActiveMinimizationId();
      throw new ConflictError(
        `A network experiment, failure minimization, or benchmark is already in progress (Active ID: '${activeId}'). Concurrent proxy operations are not permitted.`
      );
    }

    const scenario = this.getScenario(input.scenarioId);

    const snapshot = {
      scenario,
      input,
    };

    const run = await prisma.benchmarkRun.create({
      data: {
        scenarioId: scenario.id,
        scenarioName: scenario.name,
        status: 'queued',
        configSnapshot: JSON.stringify(snapshot),
        warmupTrials: input.warmupTrials,
        measuredTrials: input.measuredTrials,
      },
    });

    // Schedule background execution
    void benchmarkRunner.execute(run.id, scenario, input);

    return formatBenchmarkRun(run);
  }

  public async list(query: ListBenchmarkRunsQuery): Promise<{
    items: BenchmarkRunResponse[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }> {
    const page = Math.max(1, query.page || 1);
    const limit = Math.min(100, Math.max(1, query.limit || 20));
    const skip = (page - 1) * limit;

    const where: any = {};
    if (query.scenarioId) {
      where.scenarioId = query.scenarioId;
    }
    if (query.status) {
      where.status = query.status;
    }

    const [total, records] = await Promise.all([
      prisma.benchmarkRun.count({ where }),
      prisma.benchmarkRun.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    return {
      items: records.map(formatBenchmarkRun),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    };
  }

  public async getById(id: string): Promise<BenchmarkRunResponse> {
    const record = await prisma.benchmarkRun.findUnique({
      where: { id },
    });

    if (!record) {
      throw new NotFoundError(`Benchmark run with ID '${id}' was not found`);
    }

    return formatBenchmarkRun(record);
  }

  public async getTrials(id: string): Promise<BenchmarkTrialResponse[]> {
    const record = await prisma.benchmarkRun.findUnique({
      where: { id },
    });

    if (!record) {
      throw new NotFoundError(`Benchmark run with ID '${id}' was not found`);
    }

    const trials = await prisma.benchmarkTrial.findMany({
      where: { benchmarkRunId: id },
      orderBy: [{ phase: 'asc' }, { trialIndex: 'asc' }],
    });

    return trials.map((t) => ({
      id: t.id,
      benchmarkRunId: t.benchmarkRunId,
      phase: t.phase,
      trialIndex: t.trialIndex,
      isWarmup: t.isWarmup,
      outcome: t.outcome,
      statusCode: t.statusCode,
      latencyMs: t.latencyMs,
      errorCategory: t.errorCategory,
      expectedFailure: t.expectedFailure,
      infraError: t.infraError,
      details: t.details ? JSON.parse(t.details) : null,
      timestamp: t.timestamp.toISOString(),
    }));
  }

  public async cancel(id: string): Promise<BenchmarkRunResponse> {
    const record = await prisma.benchmarkRun.findUnique({
      where: { id },
    });

    if (!record) {
      throw new NotFoundError(`Benchmark run with ID '${id}' was not found`);
    }

    if (['completed', 'failed', 'cancelled'].includes(record.status)) {
      throw new BadRequestError(`Cannot cancel benchmark run '${id}': run is already in terminal state '${record.status}'`);
    }

    const wasActive = benchmarkRunner.cancel(id);

    if (!wasActive && record.status === 'queued') {
      await prisma.benchmarkRun.update({
        where: { id },
        data: {
          status: 'cancelled',
          finishedAt: new Date(),
          errorMessage: 'Benchmark run was cancelled before execution started',
        },
      });
    }

    return this.getById(id);
  }

  public async getReport(id: string, format: 'json' | 'markdown' = 'json'): Promise<any> {
    const run = await this.getById(id);
    const trials = await this.getTrials(id);

    if (format === 'markdown') {
      return benchmarkReportService.generateMarkdownReport(run, trials);
    }

    return {
      run,
      trials,
      summary: run.summary,
    };
  }
}

export const benchmarkService = new BenchmarkService();
