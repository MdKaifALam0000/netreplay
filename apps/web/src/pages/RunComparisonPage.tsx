import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  GitCompare,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  HelpCircle,
  TrendingDown,
  Download,
  ExternalLink,
  Sliders,
  Sparkles,
  Info,
} from 'lucide-react';
import { useRuns, useRunRequests, useCreateComparison } from '../api/hooks';
import type { ComparisonMode, ComparisonResponse } from '../types/api';
import { Card } from '../components/ui/Card';
import { Select } from '../components/ui/Select';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { ComparisonChart } from '../components/charts/ComparisonChart';
import { apiClient } from '../api/client';

export const RunComparisonPage: React.FC = () => {
  const { data: runsData, isLoading: isLoadingRuns } = useRuns({ limit: 50 });
  const completedRuns = (runsData?.items || []).filter(
    (r) => r.status === 'completed' && r.summary
  );

  const [runAId, setRunAId] = useState<string>('');
  const [runBId, setRunBId] = useState<string>('');
  const [mode, setMode] = useState<ComparisonMode>('baseline_vs_faulted');
  const [showThresholds, setShowThresholds] = useState<boolean>(false);

  React.useEffect(() => {
    if (completedRuns.length >= 2) {
      setRunAId((prev) => (prev ? prev : completedRuns[1]?.id || ''));
      setRunBId((prev) => (prev ? prev : completedRuns[0]?.id || ''));
    } else if (completedRuns.length === 1) {
      setRunAId((prev) => (prev ? prev : completedRuns[0]?.id || ''));
    }
  }, [completedRuns]);

  // Thresholds state
  const [latencyThresholdMs, setLatencyThresholdMs] = useState<number>(50);
  const [latencyThresholdPercent, setLatencyThresholdPercent] = useState<number>(20);
  const [errorRateThreshold, setErrorRateThreshold] = useState<number>(5);
  const [timeoutRateThreshold, setTimeoutRateThreshold] = useState<number>(5);
  const [bestEffort, setBestEffort] = useState<boolean>(false);

  // Active Comparison Response
  const [activeComparison, setActiveComparison] = useState<ComparisonResponse | null>(null);
  const [evalError, setEvalError] = useState<string | null>(null);

  const createComparisonMutation = useCreateComparison();

  const runA = completedRuns.find((r) => r.id === runAId);
  const runB = completedRuns.find((r) => r.id === runBId);

  const { data: requestsA = [] } = useRunRequests(runAId, false);
  const { data: requestsB = [] } = useRunRequests(runBId, false);

  const handleEvaluateComparison = async () => {
    if (!runAId || !runBId) return;
    setEvalError(null);
    try {
      const res = await createComparisonMutation.mutateAsync({
        referenceRunId: runAId,
        candidateRunId: runBId,
        mode,
        thresholds: {
          latencyThresholdMs,
          latencyThresholdPercent,
          errorRateThreshold: errorRateThreshold / 100,
          timeoutRateThreshold: timeoutRateThreshold / 100,
          bestEffort,
        },
        bestEffort,
      });
      setActiveComparison(res);
    } catch (err: any) {
      setEvalError(err.message || 'Failed to evaluate comparison');
    }
  };

  const handleExportMarkdown = async () => {
    if (!activeComparison) return;
    try {
      const md = await apiClient.getComparisonMarkdownReport(activeComparison.id);
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `comparison-${activeComparison.id}.md`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      alert(`Export failed: ${err.message}`);
    }
  };

  const handleExportJson = () => {
    if (!activeComparison) return;
    const blob = new Blob([JSON.stringify(activeComparison, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `comparison-${activeComparison.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-zinc-100 flex items-center gap-2">
            <GitCompare className="w-5 h-5 text-indigo-400" />
            Experiment Comparison & Regression Detection
          </h2>
          <p className="text-xs text-zinc-400 mt-1">
            Compare recorded experiments, detect regressions across latency and failure rates, and verify statistical significance.
          </p>
        </div>

        {activeComparison && (
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={handleExportMarkdown}>
              <Download className="w-4 h-4 mr-1.5" />
              Export Report (.md)
            </Button>
            <Button variant="secondary" size="sm" onClick={handleExportJson}>
              <Download className="w-4 h-4 mr-1.5" />
              JSON
            </Button>
          </div>
        )}
      </div>

      {/* Selectors & Mode Configuration */}
      <Card>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
          {/* Reference Run Selector */}
          <div>
            <Select
              label="1. Reference Run (Baseline / Before / Original)"
              value={runAId}
              onChange={(e) => {
                setRunAId(e.target.value);
                setActiveComparison(null);
              }}
              disabled={isLoadingRuns}
            >
              <option value="">-- Choose Reference Run --</option>
              {completedRuns.map((r) => {
                const label = `${r.configSnapshot?.profileName || 'Ad-hoc'} (ID: ${r.id.slice(0, 8)}, median: ${r.summary?.medianLatencyMs?.toFixed(1)}ms, N=${r.summary?.totalRequests})`;
                return (
                  <option key={r.id} value={r.id}>
                    {label}
                  </option>
                );
              })}
            </Select>
            {runA && (
              <div className="mt-1.5 flex items-center justify-between text-[11px] text-zinc-400">
                <span>Target: <code className="text-zinc-300">{runA.configSnapshot?.target?.method} {runA.configSnapshot?.target?.path}</code></span>
                <Link to={`/runs/${runA.id}`} className="text-indigo-400 hover:underline flex items-center gap-0.5">
                  View Run <ExternalLink className="w-3 h-3" />
                </Link>
              </div>
            )}
          </div>

          {/* Candidate Run Selector */}
          <div>
            <Select
              label="2. Candidate Run (Faulted / After / Replay)"
              value={runBId}
              onChange={(e) => {
                setRunBId(e.target.value);
                setActiveComparison(null);
              }}
              disabled={isLoadingRuns}
            >
              <option value="">-- Choose Candidate Run --</option>
              {completedRuns.map((r) => {
                const label = `${r.configSnapshot?.profileName || 'Ad-hoc'} (ID: ${r.id.slice(0, 8)}, median: ${r.summary?.medianLatencyMs?.toFixed(1)}ms, N=${r.summary?.totalRequests})`;
                return (
                  <option key={r.id} value={r.id}>
                    {label}
                  </option>
                );
              })}
            </Select>
            {runB && (
              <div className="mt-1.5 flex items-center justify-between text-[11px] text-zinc-400">
                <span>Target: <code className="text-zinc-300">{runB.configSnapshot?.target?.method} {runB.configSnapshot?.target?.path}</code></span>
                <Link to={`/runs/${runB.id}`} className="text-indigo-400 hover:underline flex items-center gap-0.5">
                  View Run <ExternalLink className="w-3 h-3" />
                </Link>
              </div>
            )}
          </div>

          {/* Comparison Mode Selector */}
          <div>
            <Select
              label="3. Comparison Objective & Mode"
              value={mode}
              onChange={(e) => {
                setMode(e.target.value as ComparisonMode);
                setActiveComparison(null);
              }}
            >
              <option value="baseline_vs_faulted">Baseline vs Faulted (Measure fault impact)</option>
              <option value="before_vs_after">Before vs After (Version regression test)</option>
              <option value="original_vs_replay">Original vs Replay (Fidelity verification)</option>
              <option value="minimization">Minimization (Fault reduction test)</option>
              <option value="benchmark_regression">Benchmark Regression (Scenario variance)</option>
            </Select>
            <div className="mt-1.5 text-[11px] text-zinc-400 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setShowThresholds(!showThresholds)}
                className="text-indigo-400 hover:text-indigo-300 flex items-center gap-1 font-medium"
              >
                <Sliders className="w-3 h-3" />
                {showThresholds ? 'Hide Threshold Settings' : 'Configure Thresholds'}
              </button>
            </div>
          </div>
        </div>

        {/* Collapsible Threshold Settings */}
        {showThresholds && (
          <div className="p-4 bg-surface-muted/40 rounded-lg border border-surface-border mb-4 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 text-xs">
            <div>
              <label className="block text-zinc-400 font-medium mb-1">
                Latency Threshold (Abs)
              </label>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min="0"
                  step="5"
                  value={latencyThresholdMs}
                  onChange={(e) => setLatencyThresholdMs(Number(e.target.value))}
                  className="w-full bg-surface-base border border-surface-border rounded px-2.5 py-1 text-zinc-200"
                />
                <span className="text-zinc-500">ms</span>
              </div>
            </div>

            <div>
              <label className="block text-zinc-400 font-medium mb-1">
                Latency Threshold (Rel)
              </label>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min="0"
                  step="5"
                  value={latencyThresholdPercent}
                  onChange={(e) => setLatencyThresholdPercent(Number(e.target.value))}
                  className="w-full bg-surface-base border border-surface-border rounded px-2.5 py-1 text-zinc-200"
                />
                <span className="text-zinc-500">%</span>
              </div>
            </div>

            <div>
              <label className="block text-zinc-400 font-medium mb-1">
                Error Rate Threshold
              </label>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="1"
                  value={errorRateThreshold}
                  onChange={(e) => setErrorRateThreshold(Number(e.target.value))}
                  className="w-full bg-surface-base border border-surface-border rounded px-2.5 py-1 text-zinc-200"
                />
                <span className="text-zinc-500">%</span>
              </div>
            </div>

            <div>
              <label className="block text-zinc-400 font-medium mb-1">
                Timeout Threshold
              </label>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="1"
                  value={timeoutRateThreshold}
                  onChange={(e) => setTimeoutRateThreshold(Number(e.target.value))}
                  className="w-full bg-surface-base border border-surface-border rounded px-2.5 py-1 text-zinc-200"
                />
                <span className="text-zinc-500">%</span>
              </div>
            </div>

            <div className="sm:col-span-2 md:col-span-4 flex items-center gap-2 pt-1 border-t border-surface-border/50">
              <input
                type="checkbox"
                id="bestEffortCheck"
                checked={bestEffort}
                onChange={(e) => setBestEffort(e.target.checked)}
                className="rounded border-zinc-700 text-indigo-600 focus:ring-indigo-500 bg-surface-base"
              />
              <label htmlFor="bestEffortCheck" className="text-zinc-300 cursor-pointer">
                Allow Best-Effort Comparison (permits comparing runs with divergent target endpoints or profiles, displaying warnings)
              </label>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between pt-2 border-t border-surface-border">
          <span className="text-xs text-zinc-500">
            {runA && runB ? `Ready to evaluate ${runA.id.slice(0, 8)} vs ${runB.id.slice(0, 8)}` : 'Select two runs to begin'}
          </span>
          <Button
            variant="primary"
            onClick={handleEvaluateComparison}
            disabled={!runAId || !runBId || createComparisonMutation.isPending}
          >
            <Sparkles className="w-4 h-4 mr-1.5" />
            {createComparisonMutation.isPending ? 'Evaluating Variance...' : 'Evaluate Comparison & Regressions'}
          </Button>
        </div>

        {evalError && (
          <div className="mt-3 p-3 bg-red-950/40 border border-red-800/60 rounded text-xs text-red-300 flex items-center gap-2">
            <XCircle className="w-4 h-4 shrink-0 text-red-400" />
            <span>{evalError}</span>
          </div>
        )}
      </Card>

      {/* Comparison Assessment Banner */}
      {activeComparison && (
        <div
          className={`p-4 rounded-xl border flex flex-col md:flex-row md:items-center justify-between gap-4 ${
            activeComparison.classification === 'improved'
              ? 'bg-emerald-950/30 border-emerald-800/60 text-emerald-200'
              : activeComparison.classification === 'regressed'
              ? 'bg-red-950/30 border-red-800/60 text-red-200'
              : activeComparison.classification === 'unchanged'
              ? 'bg-sky-950/30 border-sky-800/60 text-sky-200'
              : 'bg-amber-950/30 border-amber-800/60 text-amber-200'
          }`}
        >
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              {activeComparison.classification === 'improved' && <CheckCircle2 className="w-5 h-5 text-emerald-400" />}
              {activeComparison.classification === 'regressed' && <XCircle className="w-5 h-5 text-red-400" />}
              {activeComparison.classification === 'unchanged' && <TrendingDown className="w-5 h-5 text-sky-400" />}
              {activeComparison.classification === 'inconclusive' && <HelpCircle className="w-5 h-5 text-amber-400" />}
              <span className="text-base font-bold tracking-wide uppercase">
                Overall Classification: {activeComparison.classification}
              </span>
              <Badge variant="neutral" className="text-[10px] ml-2">
                Algorithm v{activeComparison.algorithmVersion}
              </Badge>
            </div>
            <p className="text-xs opacity-90 pl-7">{activeComparison.summary}</p>
          </div>

          <div className="text-xs opacity-75 font-mono shrink-0 pl-7 md:pl-0">
            Mode: <span className="font-semibold">{activeComparison.mode}</span> | Samples: N={activeComparison.referenceRun.sampleCount} vs N={activeComparison.candidateRun.sampleCount}
          </div>
        </div>
      )}

      {/* Compatibility Warnings Alert */}
      {activeComparison && activeComparison.compatibilityWarnings.length > 0 && (
        <Card className="bg-amber-950/20 border-amber-800/50">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <span className="text-xs font-semibold text-amber-300">Compatibility Notices & Limitations</span>
              <ul className="text-xs text-amber-200/80 space-y-0.5 list-disc pl-4">
                {activeComparison.compatibilityWarnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>
          </div>
        </Card>
      )}

      {/* Main Content Area */}
      {(!runA && !activeComparison) || (!runB && !activeComparison) ? (
        <Card className="p-12 text-center text-zinc-400">
          <AlertTriangle className="w-8 h-8 mx-auto text-zinc-600 mb-2" />
          <p className="text-sm">Please select two completed runs to view comparison metrics.</p>
        </Card>
      ) : (
        <>
          {/* Overlaid Comparative Chart */}
          <Card
            title="Comparative Probe Latency Curves"
            description="Per-request latency overlay between Reference Run (Green) and Candidate Run (Indigo)"
          >
            <ComparisonChart
              runAName={runA?.configSnapshot?.profileName || activeComparison?.referenceRun?.profileName || 'Reference Run'}
              runBName={runB?.configSnapshot?.profileName || activeComparison?.candidateRun?.profileName || 'Candidate Run'}
              requestsA={requestsA}
              requestsB={requestsB}
              height={280}
            />
          </Card>

          {/* Detailed Empirical Metric Comparison Table */}
          <Card title="Empirical Metric Comparison Table" description="Deterministic delta calculations derived directly from recorded telemetry">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-surface-border text-zinc-400">
                    <th className="pb-3 font-medium">Metric</th>
                    <th className="pb-3 font-medium">Unit</th>
                    <th className="pb-3 font-medium text-emerald-400">
                      Reference ({runA?.configSnapshot?.profileName || activeComparison?.referenceRun?.profileName || runAId.slice(0, 8)})
                    </th>
                    <th className="pb-3 font-medium text-indigo-400">
                      Candidate ({runB?.configSnapshot?.profileName || activeComparison?.candidateRun?.profileName || runBId.slice(0, 8)})
                    </th>
                    <th className="pb-3 font-medium text-right font-mono">Absolute Delta (Δ)</th>
                    <th className="pb-3 font-medium text-right font-mono">Relative Delta (%)</th>
                    <th className="pb-3 font-medium text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-border">
                  {activeComparison ? (
                    activeComparison.metrics.map((m) => {
                      const refStr = m.referenceValue !== null ? m.referenceValue.toFixed(2) : 'N/A';
                      const candStr = m.candidateValue !== null ? m.candidateValue.toFixed(2) : 'N/A';
                      const absStr = m.absoluteDiff !== null ? `${m.absoluteDiff >= 0 ? '+' : ''}${m.absoluteDiff.toFixed(2)}` : 'N/A';
                      const relStr = m.relativeDiffPercent !== null ? `${m.relativeDiffPercent >= 0 ? '+' : ''}${m.relativeDiffPercent.toFixed(1)}%` : (m.warning ? 'Undefined' : 'N/A');

                      return (
                        <tr key={m.metric} className="hover:bg-surface-muted/20">
                          <td className="py-2.5 font-medium text-zinc-300">
                            {m.label}
                            {m.warning && (
                              <span className="block text-[10px] text-amber-400/80 font-normal">{m.warning}</span>
                            )}
                          </td>
                          <td className="py-2.5 font-mono text-zinc-500">{m.unit}</td>
                          <td className="py-2.5 font-mono text-zinc-300">{refStr}</td>
                          <td className="py-2.5 font-mono text-zinc-300">{candStr}</td>
                          <td
                            className={`py-2.5 text-right font-mono font-bold ${
                              m.status === 'regressed'
                                ? 'text-red-400'
                                : m.status === 'improved'
                                ? 'text-emerald-400'
                                : 'text-zinc-400'
                            }`}
                          >
                            {absStr}
                          </td>
                          <td
                            className={`py-2.5 text-right font-mono ${
                              m.status === 'regressed'
                                ? 'text-red-400'
                                : m.status === 'improved'
                                ? 'text-emerald-400'
                                : 'text-zinc-500'
                            }`}
                          >
                            {relStr}
                          </td>
                          <td className="py-2.5 text-center">
                            <Badge
                              variant={
                                m.status === 'regressed'
                                  ? 'rose'
                                  : m.status === 'improved'
                                  ? 'emerald'
                                  : m.status === 'unchanged'
                                  ? 'neutral'
                                  : 'amber'
                              }
                            >
                              {m.status}
                            </Badge>
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-zinc-500">
                        Click &ldquo;Evaluate Comparison &amp; Regressions&rdquo; above to compute variances against configured rules.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Regression Findings & Triggered Thresholds */}
          {activeComparison && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Findings Card */}
              <Card title="Regression Findings & Rules Triggered" description="Evaluations against configured latency, error, and timeout thresholds">
                {activeComparison.findings.length === 0 ? (
                  <div className="p-6 text-center text-zinc-500 text-xs">
                    <CheckCircle2 className="w-8 h-8 mx-auto text-emerald-500 mb-2 opacity-80" />
                    No threshold violations or regression rules triggered.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {activeComparison.findings.map((f) => (
                      <div
                        key={f.id}
                        className={`p-3 rounded-lg border text-xs space-y-1.5 ${
                          f.severity === 'critical'
                            ? 'bg-red-950/20 border-red-800/40 text-red-300'
                            : f.severity === 'warning'
                            ? 'bg-amber-950/20 border-amber-800/40 text-amber-300'
                            : 'bg-surface-muted/40 border-surface-border text-zinc-300'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-semibold">{f.title}</span>
                          <Badge
                            variant={
                              f.severity === 'critical' ? 'rose' : f.severity === 'warning' ? 'amber' : 'neutral'
                            }
                            className="text-[10px]"
                          >
                            {f.severity.toUpperCase()}
                          </Badge>
                        </div>
                        <p className="text-zinc-400">{f.description}</p>
                        <div className="flex items-center justify-between text-[11px] font-mono text-zinc-500 pt-1 border-t border-surface-border/40">
                          <span>Observed: <strong className="text-zinc-300">{f.diffText}</strong></span>
                          <span>Rule: {f.thresholdText}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              {/* Inferential Hypothesis Tests Card */}
              <Card title="Inferential Statistical Hypothesis Tests" description="Formal significance testing separating empirical shifts from random noise">
                {activeComparison.statisticalTests.length === 0 ? (
                  <div className="p-6 text-center text-zinc-500 text-xs">
                    Hypothesis tests unavailable (requires N ≥ 3 samples per run).
                  </div>
                ) : (
                  <div className="space-y-4">
                    {activeComparison.statisticalTests.map((st, idx) => (
                      <div key={idx} className="p-3 bg-surface-muted/30 rounded-lg border border-surface-border text-xs space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-zinc-200">{st.testName}</span>
                          <Badge
                            variant={st.statisticallySignificant ? 'emerald' : 'neutral'}
                            className="text-[10px]"
                          >
                            {st.statisticallySignificant ? 'Statistically Significant' : 'Not Significant'}
                          </Badge>
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-[11px] font-mono text-zinc-400 bg-surface-base/50 p-2 rounded">
                          <div>p-value: <strong className="text-zinc-200">{st.pValue.toFixed(4)}</strong></div>
                          <div>alpha (α): <strong className="text-zinc-200">{st.alpha}</strong></div>
                          <div>Statistic: <strong className="text-zinc-200">{st.statistic.toFixed(4)}</strong></div>
                          <div>Target: <span className="text-zinc-200">{st.metric}</span></div>
                        </div>

                        <p className="text-zinc-300 text-[11px]">{st.interpretation}</p>

                        {st.warning && (
                          <div className="text-[10px] text-amber-400/90 flex items-center gap-1">
                            <Info className="w-3 h-3 shrink-0" />
                            <span>{st.warning}</span>
                          </div>
                        )}

                        <div className="pt-1.5 border-t border-surface-border/40 text-[10px] text-zinc-500">
                          <span className="font-semibold text-zinc-400 block mb-0.5">Assumptions:</span>
                          <ul className="list-disc pl-3.5 space-y-0.5">
                            {st.assumptions.map((a, aIdx) => (
                              <li key={aIdx}>{a}</li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>
          )}

          {/* Scientific Causal Disclaimer */}
          <Card className="bg-surface-base border-surface-border">
            <div className="flex items-start gap-3">
              <Info className="w-5 h-5 text-indigo-400 shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs">
                <span className="font-bold text-zinc-200 block">Scientific Causal Analysis & Disclaimer</span>
                <p className="text-zinc-400 leading-relaxed">
                  NetReplay reports empirical telemetry differences observed between the reference and candidate runs under the exact network conditions applied.
                  Statistical significance ($p &lt; \alpha$) confirms that the observed divergence is unlikely to be an artifact of random sampling variance within the tested runs.
                  However, <strong>statistical significance and regression classification do not prove causation by themselves</strong>.
                  Uncontrolled environmental variables—such as host CPU throttling, container memory pressure, garbage collection pauses, or concurrent OS background activity—can produce repeatable telemetry shifts.
                  To establish causation, verify repeatability across independent benchmark suites (<code className="text-zinc-300">netreplay benchmarks run</code>) and apply fault minimization (<code className="text-zinc-300">netreplay runs minimize</code>) to isolate required fault components.
                </p>
              </div>
            </div>
          </Card>
        </>
      )}
    </div>
  );
};
