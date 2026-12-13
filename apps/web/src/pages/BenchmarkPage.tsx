import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Gauge,
  Play,
  RotateCcw,
  Download,
  FileText,
  AlertCircle,
  CheckCircle2,
  Clock,
  Layers,
  TrendingUp,
  Cpu,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { apiClient } from '../api/client';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Badge } from '../components/ui/Badge';
import { useToast } from '../components/ui/Toast';
import {
  BenchmarkScenarioDefinition,
  BenchmarkScenarioId,
  BenchmarkRun,
  BenchmarkTrial,
  StartBenchmarkInput,
} from '../types/api';
import { clsx } from 'clsx';

export const BenchmarkPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [selectedScenarioId, setSelectedScenarioId] = useState<BenchmarkScenarioId>('clean_proxy_baseline');
  const [warmupTrials, setWarmupTrials] = useState<number>(2);
  const [measuredTrials, setMeasuredTrials] = useState<number>(10);
  const [activeBenchmarkId, setActiveBenchmarkId] = useState<string | null>(null);

  // 1. Fetch available scenarios
  const { data: scenariosData, isLoading: loadingScenarios } = useQuery({
    queryKey: ['benchmark-scenarios'],
    queryFn: () => apiClient.listBenchmarkScenarios(),
  });

  // 2. Fetch historical runs
  const { data: runsData } = useQuery({
    queryKey: ['benchmark-runs'],
    queryFn: () => apiClient.listBenchmarkRuns({ limit: 10 }),
    refetchInterval: activeBenchmarkId ? 1500 : 10000,
  });

  // 3. Poll active/selected benchmark run details
  const currentRunId = activeBenchmarkId || runsData?.items[0]?.id || null;

  const { data: currentRun } = useQuery<BenchmarkRun>({
    queryKey: ['benchmark-run', currentRunId],
    queryFn: () => apiClient.getBenchmarkRun(currentRunId!),
    enabled: Boolean(currentRunId),
    refetchInterval: (query) => {
      const run = query.state.data;
      if (run && ['queued', 'running'].includes(run.status)) {
        return 1000;
      }
      return false;
    },
  });

  // 4. Fetch trial traces for current run
  const { data: trials = [] } = useQuery<BenchmarkTrial[]>({
    queryKey: ['benchmark-trials', currentRunId],
    queryFn: () => apiClient.getBenchmarkTrials(currentRunId!),
    enabled: Boolean(currentRunId),
    refetchInterval: currentRun && ['queued', 'running'].includes(currentRun.status) ? 1000 : false,
  });

  // Start benchmark mutation
  const startMutation = useMutation<BenchmarkRun, Error, StartBenchmarkInput>({
    mutationFn: (input) => apiClient.startBenchmark(input),
    onSuccess: (run) => {
      setActiveBenchmarkId(run.id);
      queryClient.invalidateQueries({ queryKey: ['benchmark-runs'] });
      queryClient.invalidateQueries({ queryKey: ['benchmark-run', run.id] });
      toast({
        title: 'Benchmark Queued',
        message: `Started evaluation run for '${run.scenarioName}'`,
        type: 'info',
      });
    },
    onError: (err: any) => {
      toast({
        title: 'Benchmark Launch Failed',
        message: err.message || 'Failed to start benchmark evaluation',
        type: 'error',
      });
    },
  });

  // Cancel benchmark mutation
  const cancelMutation = useMutation({
    mutationFn: (id: string) => apiClient.cancelBenchmarkRun(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['benchmark-runs'] });
      if (currentRunId) {
        queryClient.invalidateQueries({ queryKey: ['benchmark-run', currentRunId] });
      }
      toast({
        title: 'Cancellation Requested',
        message: 'Benchmark is aborting and clearing proxy state',
        type: 'info',
      });
    },
  });

  const handleStart = () => {
    startMutation.mutate({
      scenarioId: selectedScenarioId,
      warmupTrials,
      measuredTrials,
    });
  };

  const handleDownloadMarkdown = async () => {
    if (!currentRunId) return;
    try {
      const md = await apiClient.getBenchmarkMarkdownReport(currentRunId);
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `benchmark-${currentRunId}.md`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast({ title: 'Export Failed', message: 'Could not download Markdown report', type: 'error' });
    }
  };

  const handleDownloadJson = async () => {
    if (!currentRunId) return;
    try {
      const data = await apiClient.getBenchmarkJsonReport(currentRunId);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `benchmark-${currentRunId}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast({ title: 'Export Failed', message: 'Could not download JSON report', type: 'error' });
    }
  };

  const scenarios: BenchmarkScenarioDefinition[] = scenariosData?.scenarios || [];
  const summary = currentRun?.summary;
  const isRunning = currentRun?.status === 'running' || currentRun?.status === 'queued';

  return (
    <div className="space-y-6">
      {/* Page Title & Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-zinc-100 flex items-center gap-2">
            <Gauge className="w-5 h-5 text-indigo-400" />
            Evaluation & Research Benchmarking
          </h1>
          <p className="text-sm text-zinc-400">
            Reproducible measurement of fault-injection timing correctness, proxy overhead, failure reliability, and minimization quality.
          </p>
        </div>
      </div>

      {/* Scenario Selector & Run Builder */}
      <Card
        title={
          <div className="flex items-center justify-between w-full">
            <span className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-indigo-400" />
              1. Select Benchmark Scenario
            </span>
          </div>
        }
        action={<Badge variant="indigo">Deterministic Evaluation</Badge>}
      >
        <div className="space-y-6">
          {loadingScenarios ? (
            <div className="py-8 text-center text-sm text-zinc-400">Loading evaluation scenarios...</div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {scenarios.map((scenario) => {
                const isSelected = scenario.id === selectedScenarioId;
                return (
                  <div
                    key={scenario.id}
                    onClick={() => {
                      setSelectedScenarioId(scenario.id);
                      setWarmupTrials(scenario.defaultWarmupTrials);
                      setMeasuredTrials(scenario.defaultMeasuredTrials);
                    }}
                    className={clsx(
                      'p-4 rounded-xl border text-left cursor-pointer transition-all',
                      isSelected
                        ? 'bg-indigo-950/30 border-indigo-500/50 shadow-md shadow-indigo-950/40 ring-1 ring-indigo-500/30'
                        : 'bg-zinc-900/50 border-zinc-800 hover:border-zinc-700 hover:bg-zinc-800/40'
                    )}
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-xs font-semibold uppercase tracking-wider text-indigo-400 font-mono">
                        {scenario.category}
                      </span>
                      <span className="text-[10px] text-zinc-400 font-mono">
                        Target: {scenario.target.path}
                      </span>
                    </div>
                    <h3 className="text-sm font-bold text-zinc-100 mb-1">{scenario.name}</h3>
                    <p className="text-xs text-zinc-400 line-clamp-2 leading-relaxed">
                      {scenario.description}
                    </p>
                  </div>
                );
              })}
            </div>
          )}

          {/* Configuration Form Controls */}
          <div className="pt-4 border-t border-zinc-800 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-6">
              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-1">
                  Warm-up Trials (Excluded from Stats)
                </label>
                <input
                  type="number"
                  min={0}
                  max={10}
                  value={warmupTrials}
                  onChange={(e) => setWarmupTrials(Math.max(0, parseInt(e.target.value, 10) || 0))}
                  disabled={isRunning}
                  className="w-28 px-3 py-1.5 bg-zinc-900 border border-zinc-700 rounded-lg text-sm text-zinc-100 font-mono focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-1">
                  Measured Sample Count
                </label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={measuredTrials}
                  onChange={(e) => setMeasuredTrials(Math.max(1, parseInt(e.target.value, 10) || 1))}
                  disabled={isRunning}
                  className="w-28 px-3 py-1.5 bg-zinc-900 border border-zinc-700 rounded-lg text-sm text-zinc-100 font-mono focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="text-xs text-zinc-400 pt-5">
                Total requests per phase: <span className="text-zinc-200 font-mono font-bold">{warmupTrials + measuredTrials}</span>
              </div>
            </div>

            <div className="flex items-center gap-3 pt-2 sm:pt-0">
              {isRunning ? (
                <Button
                  variant="danger"
                  onClick={() => currentRunId && cancelMutation.mutate(currentRunId)}
                  disabled={cancelMutation.isPending}
                  icon={<RotateCcw className="w-4 h-4" />}
                >
                  Cancel Benchmark
                </Button>
              ) : (
                <Button
                  variant="primary"
                  onClick={handleStart}
                  disabled={startMutation.isPending}
                  icon={<Play className="w-4 h-4" />}
                >
                  {startMutation.isPending ? 'Starting...' : 'Execute Benchmark'}
                </Button>
              )}
            </div>
          </div>
        </div>
      </Card>

      {/* Results Header / Status Banner */}
      {currentRun && (
        <Card className="border-l-4 border-l-indigo-500">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono text-zinc-400">Run ID: {currentRun.id}</span>
                <Badge
                  variant={
                    currentRun.status === 'completed'
                      ? summary?.evaluationOutcome === 'pass'
                        ? 'emerald'
                        : 'rose'
                      : currentRun.status === 'running'
                      ? 'indigo'
                      : 'neutral'
                  }
                >
                  {currentRun.status.toUpperCase()}
                </Badge>
                {summary && (
                  <Badge variant={summary.evaluationOutcome === 'pass' ? 'emerald' : 'rose'}>
                    VERDICT: {summary.evaluationOutcome.toUpperCase()}
                  </Badge>
                )}
              </div>
              <h2 className="text-lg font-bold text-zinc-100">{currentRun.scenarioName}</h2>
              {summary && (
                <p className="text-xs text-zinc-300 flex items-center gap-1.5">
                  {summary.evaluationOutcome === 'pass' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  )}
                  <span>{summary.outcomeReason}</span>
                </p>
              )}
            </div>

            {/* Export Links */}
            {currentRun.status === 'completed' && (
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" onClick={handleDownloadMarkdown} icon={<FileText className="w-3.5 h-3.5" />}>
                  Export Markdown
                </Button>
                <Button size="sm" variant="secondary" onClick={handleDownloadJson} icon={<Download className="w-3.5 h-3.5" />}>
                  Export JSON
                </Button>
              </div>
            )}
          </div>
        </Card>
      )}

      {/* 3-Phase Comparison Metrics */}
      {summary && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Phase 1: Direct Baseline */}
          <Card
            title={
              <span className="text-xs font-bold font-mono text-zinc-400 uppercase tracking-wider flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-blue-400" />
                Phase 1: Direct Baseline
              </span>
            }
          >
            <div className="space-y-2">
              <div className="text-2xl font-bold font-mono text-zinc-100">
                {summary.direct?.latency.median !== null ? `${summary.direct?.latency.median} ms` : 'N/A'}
              </div>
              <div className="text-xs text-zinc-400 space-y-1">
                <div>Sample Count: <span className="font-mono text-zinc-200">{summary.direct?.latency.sampleCount}</span></div>
                <div>Mean / P95: <span className="font-mono text-zinc-200">{summary.direct?.latency.mean} / {summary.direct?.latency.p95} ms</span></div>
                <div>Std Dev: <span className="font-mono text-zinc-200">{summary.direct?.latency.stdDev} ms</span></div>
              </div>
            </div>
          </Card>

          {/* Phase 2: Clean Proxy */}
          <Card
            title={
              <span className="text-xs font-bold font-mono text-zinc-400 uppercase tracking-wider flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                Phase 2: Clean Proxy
              </span>
            }
          >
            <div className="space-y-2">
              <div className="text-2xl font-bold font-mono text-zinc-100">
                {summary.clean?.latency.median !== null ? `${summary.clean?.latency.median} ms` : 'N/A'}
              </div>
              <div className="text-xs text-zinc-400 space-y-1">
                <div>Proxy Overhead: <span className="font-mono text-emerald-400 font-bold">+{summary.overhead?.proxyOverheadMs} ms ({summary.overhead?.proxyOverheadPercent}%)</span></div>
                <div>Mean / P95: <span className="font-mono text-zinc-200">{summary.clean?.latency.mean} / {summary.clean?.latency.p95} ms</span></div>
                <div>Std Dev: <span className="font-mono text-zinc-200">{summary.clean?.latency.stdDev} ms</span></div>
              </div>
            </div>
          </Card>

          {/* Phase 3: Faulted Proxy */}
          <Card
            title={
              <span className="text-xs font-bold font-mono text-zinc-400 uppercase tracking-wider flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5 text-amber-400" />
                Phase 3: Faulted Proxy
              </span>
            }
          >
            <div className="space-y-2">
              <div className="text-2xl font-bold font-mono text-zinc-100">
                {summary.faulted?.latency.median !== null ? `${summary.faulted?.latency.median} ms` : 'N/A'}
              </div>
              <div className="text-xs text-zinc-400 space-y-1">
                <div>Fault Latency Delta (Δ): <span className="font-mono text-amber-400 font-bold">{summary.overhead?.faultLatencyIncreaseMs !== null ? `+${summary.overhead?.faultLatencyIncreaseMs} ms` : 'N/A'}</span></div>
                <div>Reproduction Rate: <span className="font-mono text-zinc-200">{summary.reproductionRate !== null ? `${Math.round(summary.reproductionRate * 100)}%` : 'N/A'}</span></div>
                <div>Std Dev: <span className="font-mono text-zinc-200">{summary.faulted?.latency.stdDev ?? 'N/A'} ms</span></div>
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* Minimization Quality Section (if applicable) */}
      {summary?.minimization && (
        <Card
          title={
            <span className="text-sm font-bold text-zinc-200 flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-indigo-400" />
              Minimization Quality & Component Reduction
            </span>
          }
        >
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="p-3 bg-zinc-900/60 rounded-lg border border-zinc-800">
              <div className="text-[10px] text-zinc-400 uppercase font-mono">Original Components</div>
              <div className="text-xl font-bold font-mono text-zinc-200">{summary.minimization.originalComponentCount}</div>
            </div>
            <div className="p-3 bg-zinc-900/60 rounded-lg border border-zinc-800">
              <div className="text-[10px] text-zinc-400 uppercase font-mono">Minimized Components</div>
              <div className="text-xl font-bold font-mono text-emerald-400">{summary.minimization.minimizedComponentCount}</div>
            </div>
            <div className="p-3 bg-zinc-900/60 rounded-lg border border-zinc-800">
              <div className="text-[10px] text-zinc-400 uppercase font-mono">Reduction %</div>
              <div className="text-xl font-bold font-mono text-emerald-400">{summary.minimization.componentReductionPercent}%</div>
            </div>
            <div className="p-3 bg-zinc-900/60 rounded-lg border border-zinc-800">
              <div className="text-[10px] text-zinc-400 uppercase font-mono">Evaluation Attempts</div>
              <div className="text-xl font-bold font-mono text-zinc-200">{summary.minimization.attemptsUsed} attempts ({summary.minimization.durationMs}ms)</div>
            </div>
          </div>
        </Card>
      )}

      {/* Granular Trial Measurement Table */}
      {trials.length > 0 && (
        <Card
          title={
            <div className="flex items-center justify-between w-full">
              <span className="text-sm font-bold text-zinc-200 flex items-center gap-2">
                <Clock className="w-4 h-4 text-indigo-400" />
                Granular Trial Audit Trail ({trials.length} records)
              </span>
              <div className="flex items-center gap-2 text-xs font-mono">
                <span className="flex items-center gap-1 text-zinc-400">
                  <span className="w-2 h-2 rounded-full bg-zinc-500" /> Warm-up (Excluded)
                </span>
                <span className="flex items-center gap-1 text-emerald-400 ml-2">
                  <span className="w-2 h-2 rounded-full bg-emerald-400" /> Measured Sample
                </span>
              </div>
            </div>
          }
        >
          <div className="overflow-x-auto max-h-96 -mx-5 -my-5">
            <table className="w-full text-left text-xs font-mono">
              <thead className="bg-zinc-900 border-b border-zinc-800 sticky top-0 z-10 text-zinc-400">
                <tr>
                  <th className="py-2.5 px-4">Phase</th>
                  <th className="py-2.5 px-4">Trial #</th>
                  <th className="py-2.5 px-4">Sample Type</th>
                  <th className="py-2.5 px-4">Outcome</th>
                  <th className="py-2.5 px-4">HTTP Status</th>
                  <th className="py-2.5 px-4">Latency (ms)</th>
                  <th className="py-2.5 px-4">Expected Failure</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60">
                {trials.map((trial: BenchmarkTrial) => (
                  <tr
                    key={trial.id}
                    className={clsx(
                      'hover:bg-zinc-800/30 transition-colors',
                      trial.isWarmup && 'opacity-60 bg-zinc-950/40'
                    )}
                  >
                    <td className="py-2 px-4 font-semibold text-zinc-300">
                      {trial.phase === 'direct_baseline'
                        ? '1. Direct'
                        : trial.phase === 'clean_proxy'
                        ? '2. Clean Proxy'
                        : '3. Faulted Proxy'}
                    </td>
                    <td className="py-2 px-4 text-zinc-400">#{trial.trialIndex}</td>
                    <td className="py-2 px-4">
                      <span
                        className={clsx(
                          'px-1.5 py-0.5 rounded text-[10px] font-mono',
                          trial.isWarmup
                            ? 'bg-zinc-800 text-zinc-400'
                            : 'bg-emerald-950/60 text-emerald-400 border border-emerald-800/40'
                        )}
                      >
                        {trial.isWarmup ? 'WARM-UP' : 'MEASURED'}
                      </span>
                    </td>
                    <td className="py-2 px-4">
                      <span
                        className={clsx(
                          'font-bold',
                          trial.outcome === 'success'
                            ? 'text-emerald-400'
                            : trial.outcome === 'timeout'
                            ? 'text-amber-400'
                            : 'text-rose-400'
                        )}
                      >
                        {trial.outcome.toUpperCase()}
                      </span>
                    </td>
                    <td className="py-2 px-4 text-zinc-300">{trial.statusCode ?? '-'}</td>
                    <td className="py-2 px-4 font-bold text-zinc-100">{trial.latencyMs.toFixed(2)} ms</td>
                    <td className="py-2 px-4">
                      {trial.expectedFailure ? (
                        <span className="text-emerald-400 font-bold">MATCH</span>
                      ) : (
                        <span className="text-zinc-500">-</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Historical Benchmark Runs Table */}
      {runsData && runsData.items.length > 0 && (
        <Card title={<span className="text-sm font-bold text-zinc-200">Recent Benchmark Evaluations</span>}>
          <div className="overflow-x-auto -mx-5 -my-5">
            <table className="w-full text-left text-xs font-mono">
              <thead className="bg-zinc-900 border-b border-zinc-800 text-zinc-400">
                <tr>
                  <th className="py-2.5 px-4">Scenario</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">Verdict</th>
                  <th className="py-2.5 px-4">Direct (ms)</th>
                  <th className="py-2.5 px-4">Clean (ms)</th>
                  <th className="py-2.5 px-4">Faulted (ms)</th>
                  <th className="py-2.5 px-4">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60">
                {runsData.items.map((run: BenchmarkRun) => (
                  <tr
                    key={run.id}
                    onClick={() => setActiveBenchmarkId(run.id)}
                    className={clsx(
                      'hover:bg-zinc-800/40 cursor-pointer transition-colors',
                      run.id === currentRunId && 'bg-indigo-950/20'
                    )}
                  >
                    <td className="py-2.5 px-4 font-bold text-zinc-200">{run.scenarioName}</td>
                    <td className="py-2.5 px-4">
                      <Badge
                        variant={
                          run.status === 'completed'
                            ? 'emerald'
                            : run.status === 'running'
                            ? 'indigo'
                            : 'neutral'
                        }
                      >
                        {run.status}
                      </Badge>
                    </td>
                    <td className="py-2.5 px-4">
                      {run.summary ? (
                        <span
                          className={clsx(
                            'font-bold',
                            run.summary.evaluationOutcome === 'pass' ? 'text-emerald-400' : 'text-rose-400'
                          )}
                        >
                          {run.summary.evaluationOutcome.toUpperCase()}
                        </span>
                      ) : (
                        <span className="text-zinc-500">-</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-zinc-300">{run.summary?.direct?.latency.median ?? '-'} ms</td>
                    <td className="py-2.5 px-4 text-zinc-300">{run.summary?.clean?.latency.median ?? '-'} ms</td>
                    <td className="py-2.5 px-4 text-zinc-300">{run.summary?.faulted?.latency.median ?? '-'} ms</td>
                    <td className="py-2.5 px-4">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveBenchmarkId(run.id);
                        }}
                      >
                        Inspect
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
};
