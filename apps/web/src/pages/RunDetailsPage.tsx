import React, { useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  RotateCcw,
  StopCircle,
  Clock,
  ArrowLeft,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  FileText,
  FileCode,
  Sparkles,
  Stethoscope,
  ShieldAlert,
  ListChecks,
  HelpCircle,
  Activity,
} from 'lucide-react';
import {
  useRun,
  useRunRequests,
  useRunEvents,
  useReplayRun,
  useCancelRun,
  useStartMinimization,
  useRunDiagnosis,
  useDiagnoseRun,
  isTerminalStatus,
} from '../api/hooks';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { StatusBadge } from '../components/ui/StatusBadge';
import { Skeleton } from '../components/ui/Skeleton';
import { Dialog } from '../components/ui/Dialog';
import { Input } from '../components/ui/Input';
import { LatencyTimelineChart } from '../components/charts/LatencyTimelineChart';
import { LatencyDistributionChart } from '../components/charts/LatencyDistributionChart';
import { useToast } from '../components/ui/Toast';
import type { FailurePredicate, FailurePredicateType } from '../types/api';

export const RunDetailsPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();

  const [isCancelOpen, setIsCancelOpen] = useState(false);

  const { data: run, isLoading: isRunLoading, error: runError } = useRun(id);
  const isActive = run ? !isTerminalStatus(run.status) : false;

  const { data: requests = [] } = useRunRequests(run?.id, isActive);
  const { data: events = [] } = useRunEvents(run?.id, isActive);

  const { data: diagnosis, isLoading: isDiagnosisLoading } = useRunDiagnosis(id);
  const diagnoseRun = useDiagnoseRun();

  const replayRun = useReplayRun();
  const cancelRun = useCancelRun();
  const startMinimization = useStartMinimization();

  const [isMinimizeOpen, setIsMinimizeOpen] = useState(false);
  const [predicateType, setPredicateType] = useState<FailurePredicateType>('deadline_exceeded');
  const [deadlineMs, setDeadlineMs] = useState(500);
  const [targetStatusCode, setTargetStatusCode] = useState(500);
  const [errorCategory, setErrorCategory] = useState('');
  const [maxAttempts, setMaxAttempts] = useState(50);
  const [deadlineSeconds, setDeadlineSeconds] = useState(300);
  const [minReproductionRate, setMinReproductionRate] = useState(1.0);
  const [trialsPerCandidate, setTrialsPerCandidate] = useState(1);
  const [finalTrials, setFinalTrials] = useState(3);

  if (isRunLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-48" />
        <div className="grid grid-cols-4 gap-4">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }

  if (runError || !run) {
    return (
      <Card className="p-12 text-center text-zinc-400">
        <AlertTriangle className="w-10 h-10 mx-auto text-rose-500 mb-3" />
        <h3 className="text-base font-bold text-zinc-100">Run Not Found</h3>
        <p className="text-xs text-zinc-500 mt-1">
          {runError ? (runError as any).message : `No experiment run exists with ID "${id}".`}
        </p>
        <div className="mt-4">
          <Link to="/runs">
            <Button size="sm" variant="outline">
              ← Back to Runs
            </Button>
          </Link>
        </div>
      </Card>
    );
  }

  const snapshot = run.configSnapshot;
  const summary = run.summary;

  const handleReplay = async () => {
    try {
      const newRun = await replayRun.mutateAsync(run.id);
      toast({
        title: 'Replay Started',
        message: `New run created using snapshot (ID: ${newRun.id.slice(0, 8)}...)`,
        type: 'success',
      });
      navigate(`/runs/${newRun.id}`);
    } catch (err: any) {
      toast({ title: 'Replay Failed', message: err.message, type: 'error' });
    }
  };

  const handleCancelConfirm = async () => {
    try {
      await cancelRun.mutateAsync(run.id);
      toast({
        title: 'Run Cancelled',
        message: 'Experiment cancellation signal dispatched. Remaining probes stopped and toxics cleaned.',
        type: 'info',
      });
      setIsCancelOpen(false);
    } catch (err: any) {
      toast({ title: 'Cancel Failed', message: err.message, type: 'error' });
    }
  };

  const handleDownloadReport = async (format: 'json' | 'markdown') => {
    try {
      const baseUrl = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:3100';
      const res = await fetch(`${baseUrl}/api/v1/runs/${run.id}/report?format=${format}`);
      if (!res.ok) throw new Error(`Report export failed with status ${res.status}`);

      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `netreplay-run-${run.id.slice(0, 8)}.${format === 'json' ? 'json' : 'md'}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);

      toast({
        title: 'Report Downloaded',
        message: `Saved ${format.toUpperCase()} report successfully`,
        type: 'success',
      });
    } catch (err: any) {
      toast({ title: 'Export Failed', message: err.message, type: 'error' });
    }
  };

  const handleDiagnose = async () => {
    if (!id) return;
    try {
      const res = await diagnoseRun.mutateAsync({
        runId: id,
        options: { forceRegenerate: true },
      });
      toast({
        title: 'Diagnosis Generated',
        message: `Analysis completed with ${res.confidence.toUpperCase()} confidence.`,
        type: 'success',
      });
    } catch (err: any) {
      toast({
        title: 'Diagnosis Failed',
        message: err.message,
        type: 'error',
      });
    }
  };

  const handleOpenMinimize = () => {
    if (summary?.medianLatencyMs && summary.medianLatencyMs > 200) {
      setPredicateType('deadline_exceeded');
      setDeadlineMs(Math.round(summary.medianLatencyMs));
    } else if (requests.some((r) => r.statusCode && r.statusCode >= 500)) {
      setPredicateType('status_5xx');
      const errStatus = requests.find((r) => r.statusCode && r.statusCode >= 500)?.statusCode;
      setTargetStatusCode(errStatus || 500);
    } else if (requests.some((r) => r.errorCategory && r.errorCategory.includes('RESET'))) {
      setPredicateType('connection_reset');
    } else if (summary?.timeoutCount && summary.timeoutCount > 0) {
      setPredicateType('response_missing');
    }
    setIsMinimizeOpen(true);
  };

  const handleStartMinimization = async () => {
    try {
      let predicate: FailurePredicate;
      switch (predicateType) {
        case 'deadline_exceeded':
          predicate = { type: 'deadline_exceeded', deadlineMs };
          break;
        case 'status_5xx':
          predicate = {
            type: 'status_5xx',
            statusCode: targetStatusCode >= 500 ? targetStatusCode : undefined,
          };
          break;
        case 'connection_reset':
          predicate = { type: 'connection_reset' };
          break;
        case 'network_error':
          predicate = {
            type: 'network_error',
            errorCategory: errorCategory.trim() || undefined,
          };
          break;
        case 'response_missing':
          predicate = { type: 'response_missing' };
          break;
        case 'status_code':
          predicate = { type: 'status_code', statusCode: targetStatusCode };
          break;
      }

      const minJob = await startMinimization.mutateAsync({
        runId: run.id,
        input: {
          predicate,
          minReproductionRate,
          maxAttempts,
          deadlineSeconds,
          trialsPerCandidate,
          finalTrials,
          strategy: 'staged_delta_debugging',
        },
      });

      toast({
        title: 'Minimization Started',
        message: 'Delta debugging search initialized',
        type: 'success',
      });

      setIsMinimizeOpen(false);
      navigate(`/minimizations/${minJob.id}`);
    } catch (err: any) {
      toast({
        title: 'Minimization Failed',
        message: err.message,
        type: 'error',
      });
    }
  };

  const calculateDuration = (): string => {
    if (!run.startedAt) return '—';
    const start = new Date(run.startedAt).getTime();
    const end = run.finishedAt ? new Date(run.finishedAt).getTime() : Date.now();
    const diff = end - start;
    if (diff < 1000) return `${diff}ms`;
    return `${(diff / 1000).toFixed(2)}s`;
  };

  return (
    <div className="space-y-6">
      {/* Top Navigation & Action Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <Link
            to="/runs"
            className="text-xs text-zinc-400 hover:text-zinc-200 inline-flex items-center gap-1 mb-2"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Runs
          </Link>
          <div className="flex items-center gap-3">
            <h2 className="text-xl font-bold text-zinc-100">
              {snapshot.profileName || 'Ad-hoc Experiment'}
            </h2>
            <StatusBadge status={run.status} />
          </div>
          <p className="text-xs text-zinc-500 font-mono mt-1">
            Run ID: {run.id} {run.replayedFromId && `(Replayed from ${run.replayedFromId.slice(0, 8)}...)`}
          </p>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          {isActive && (
            <Button
              variant="danger"
              size="sm"
              icon={<StopCircle className="w-4 h-4" />}
              onClick={() => setIsCancelOpen(true)}
            >
              Cancel Run
            </Button>
          )}

          {/* Minimize Failure Button */}
          {!isActive && (
            <Button
              variant="primary"
              size="sm"
              icon={<Sparkles className="w-4 h-4" />}
              onClick={handleOpenMinimize}
            >
              Minimize Failure
            </Button>
          )}

          {/* Failure Diagnosis Button */}
          {!isActive && (
            <Button
              variant="outline"
              size="sm"
              icon={<Stethoscope className="w-4 h-4 text-emerald-400" />}
              onClick={handleDiagnose}
              isLoading={diagnoseRun.isPending}
            >
              {diagnosis ? 'Regenerate Diagnosis' : 'Diagnose Run'}
            </Button>
          )}

          <Button
            variant="outline"
            size="sm"
            icon={<RotateCcw className="w-4 h-4" />}
            onClick={handleReplay}
            isLoading={replayRun.isPending}
          >
            Replay Snapshot
          </Button>

          <Button
            variant="secondary"
            size="sm"
            icon={<FileCode className="w-4 h-4" />}
            onClick={() => handleDownloadReport('json')}
          >
            JSON Report
          </Button>

          <Button
            variant="secondary"
            size="sm"
            icon={<FileText className="w-4 h-4" />}
            onClick={() => handleDownloadReport('markdown')}
          >
            Markdown Report
          </Button>
        </div>
      </div>

      {/* Error or Cleanup Failure Alert Banner */}
      {(run.errorMessage || run.errorCode) && (
        <div
          className={`p-4 rounded-xl border flex items-start gap-3 ${
            run.errorCode === 'CLEANUP_FAILED'
              ? 'bg-amber-950/40 border-amber-800/80 text-amber-200'
              : 'bg-rose-950/40 border-rose-800/80 text-rose-200'
          }`}
        >
          <AlertTriangle
            className={`w-5 h-5 shrink-0 mt-0.5 ${
              run.errorCode === 'CLEANUP_FAILED' ? 'text-amber-400' : 'text-rose-400'
            }`}
          />
          <div className="space-y-1">
            <h4 className="text-sm font-semibold">
              {run.errorCode === 'CLEANUP_FAILED' ? 'Fault Cleanup Failure' : 'Experiment Failure'} (
              {run.errorCode || 'ERROR'})
            </h4>
            <p className="text-xs opacity-90">{run.errorMessage}</p>
            {run.errorCode === 'CLEANUP_FAILED' && (
              <p className="text-[11px] text-amber-300/80 font-mono mt-1">
                Recommendation: Run "npm run clean:faults" locally to reset any lingering proxy toxics.
              </p>
            )}
          </div>
        </div>
      )}

      {/* Metrics Summary Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <Card className="p-3 text-center">
          <span className="text-[10px] text-zinc-400 font-medium uppercase tracking-wider block">
            Median Latency
          </span>
          <span className="text-xl font-bold font-mono text-indigo-400 mt-1 block">
            {summary?.medianLatencyMs !== undefined ? `${summary.medianLatencyMs.toFixed(1)}ms` : '—'}
          </span>
        </Card>

        <Card className="p-3 text-center">
          <span className="text-[10px] text-zinc-400 font-medium uppercase tracking-wider block">
            Mean Latency
          </span>
          <span className="text-xl font-bold font-mono text-zinc-200 mt-1 block">
            {summary?.meanLatencyMs !== undefined ? `${summary.meanLatencyMs.toFixed(1)}ms` : '—'}
          </span>
        </Card>

        <Card className="p-3 text-center">
          <span className="text-[10px] text-zinc-400 font-medium uppercase tracking-wider block">
            Min / Max
          </span>
          <span className="text-sm font-bold font-mono text-zinc-300 mt-2 block">
            {summary ? `${summary.minLatencyMs.toFixed(0)} / ${summary.maxLatencyMs.toFixed(0)}ms` : '—'}
          </span>
        </Card>

        <Card className="p-3 text-center">
          <span className="text-[10px] text-zinc-400 font-medium uppercase tracking-wider block">
            Successful Probes
          </span>
          <span className="text-xl font-bold font-mono text-emerald-400 mt-1 block">
            {summary ? `${summary.successCount}/${summary.totalRequests}` : '—'}
          </span>
        </Card>

        <Card className="p-3 text-center">
          <span className="text-[10px] text-zinc-400 font-medium uppercase tracking-wider block">
            Failed / Timeout
          </span>
          <span className="text-xl font-bold font-mono text-rose-400 mt-1 block">
            {summary ? `${summary.failureCount + summary.timeoutCount}` : '—'}
          </span>
        </Card>

        <Card className="p-3 text-center">
          <span className="text-[10px] text-zinc-400 font-medium uppercase tracking-wider block">
            Duration
          </span>
          <span className="text-xl font-bold font-mono text-zinc-200 mt-1 block">
            {calculateDuration()}
          </span>
        </Card>
      </div>

      {/* Latency Charts (Timeline + Distribution) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2">
          <Card
            title="Probe Request Latency Timeline"
            description="Per-request monotonic elapsed round-trip time in milliseconds"
          >
            <LatencyTimelineChart
              requests={requests}
              medianLatencyMs={summary?.medianLatencyMs}
              height={260}
            />
          </Card>
        </div>

        <div>
          <Card
            title="Latency Distribution"
            description="Bucketed response time frequency"
          >
            <LatencyDistributionChart requests={requests} height={260} />
          </Card>
        </div>
      </div>

      {/* Failure Diagnosis & Root-Cause Analysis Card */}
      <Card
        title="Automated Failure Diagnosis & Root-Cause Analysis"
        description="Rule-based, evidence-backed diagnostic analysis of observed experiment failures and network anomalies"
        className="border-indigo-500/20 bg-gradient-to-br from-surface to-surface-raised"
      >
        {isDiagnosisLoading ? (
          <div className="space-y-4 py-4">
            <Skeleton className="h-6 w-1/3" />
            <Skeleton className="h-20 w-full" />
            <div className="grid grid-cols-2 gap-4">
              <Skeleton className="h-32 w-full" />
              <Skeleton className="h-32 w-full" />
            </div>
          </div>
        ) : !diagnosis ? (
          <div className="py-8 text-center space-y-4">
            <div className="inline-flex p-3 rounded-full bg-indigo-500/10 text-indigo-400">
              <Stethoscope className="w-8 h-8" />
            </div>
            <div className="max-w-md mx-auto space-y-1">
              <h4 className="text-sm font-semibold text-zinc-100">No Diagnosis Generated Yet</h4>
              <p className="text-xs text-zinc-400">
                Run the deterministic diagnosis engine to analyze request latencies, error codes, and temporal fault correlations against rule templates.
              </p>
            </div>
            <Button
              variant="primary"
              size="sm"
              icon={<Stethoscope className="w-4 h-4" />}
              onClick={handleDiagnose}
              isLoading={diagnoseRun.isPending}
            >
              Run Failure Diagnosis
            </Button>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Diagnosis Status & Confidence Header */}
            <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-xl bg-surface-raised/80 border border-surface-border">
              <div className="flex items-center gap-3">
                <span className="text-xs font-semibold text-zinc-300">Diagnosis Status:</span>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-xs font-bold uppercase tracking-wider ${
                    diagnosis.status === 'completed'
                      ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                      : diagnosis.status === 'partial'
                      ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                      : 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                  }`}
                >
                  {diagnosis.status.replace('_', ' ')}
                </span>
                <span className="text-zinc-600">•</span>
                <span className="text-xs font-semibold text-zinc-300">Confidence:</span>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-xs font-bold uppercase tracking-wider ${
                    diagnosis.confidence === 'high'
                      ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                      : diagnosis.confidence === 'medium'
                      ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                      : diagnosis.confidence === 'low'
                      ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                      : 'bg-zinc-700 text-zinc-300'
                  }`}
                >
                  {diagnosis.confidence}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[11px] text-zinc-500 font-mono">
                  v{diagnosis.version} • Engine v{diagnosis.ruleEngineVersion}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  icon={<RotateCcw className="w-3.5 h-3.5" />}
                  onClick={handleDiagnose}
                  isLoading={diagnoseRun.isPending}
                >
                  Regenerate
                </Button>
              </div>
            </div>

            {/* Confidence Rationale & Summary */}
            <div className="p-4 rounded-xl bg-surface border border-surface-border space-y-2">
              <div className="flex items-start gap-2.5">
                <Activity className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <h4 className="text-sm font-semibold text-zinc-100">{diagnosis.summary}</h4>
                  <p className="text-xs text-zinc-400">{diagnosis.confidenceRationale}</p>
                </div>
              </div>
            </div>

            {/* Cleanup Failure Warning if applicable */}
            {diagnosis.evidence.cleanupStatus && !diagnosis.evidence.cleanupStatus.cleaned && (
              <div className="p-4 rounded-xl bg-amber-950/40 border border-amber-800 text-amber-200 flex items-start gap-3">
                <ShieldAlert className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <h5 className="text-xs font-bold uppercase tracking-wider">Fault Cleanup Failure Alert</h5>
                  <p className="text-xs">
                    State restoration failed on the engine backend. Run{' '}
                    <code className="px-1.5 py-0.5 bg-amber-900/60 rounded font-mono">npm run clean:faults</code>{' '}
                    to ensure no lingering toxics remain on the proxy.
                  </p>
                </div>
              </div>
            )}

            {/* Split: Confirmed Findings vs Ranked Hypotheses */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Confirmed Findings */}
              <div className="space-y-3">
                <div className="flex items-center gap-2 pb-1 border-b border-surface-border">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  <h4 className="text-xs font-bold text-zinc-200 uppercase tracking-wider">
                    Confirmed Findings ({diagnosis.findings.length})
                  </h4>
                </div>
                {diagnosis.findings.length === 0 ? (
                  <p className="text-xs text-zinc-500 italic py-2">No specific failure findings recorded.</p>
                ) : (
                  <div className="space-y-2.5">
                    {diagnosis.findings.map((f) => (
                      <div key={f.id} className="p-3 rounded-lg bg-surface border border-surface-border space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-zinc-100">{f.title}</span>
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-zinc-800 text-indigo-300">
                            {f.category}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-400">{f.description}</p>
                        {f.evidence.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {f.evidence.map((ev, i) => (
                              <span
                                key={i}
                                className="px-2 py-0.5 rounded text-[10px] font-mono bg-surface-raised text-zinc-300 border border-surface-border"
                              >
                                {ev}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Likely Causes (Ranked Hypotheses) */}
              <div className="space-y-3">
                <div className="flex items-center gap-2 pb-1 border-b border-surface-border">
                  <HelpCircle className="w-4 h-4 text-amber-400" />
                  <h4 className="text-xs font-bold text-zinc-200 uppercase tracking-wider">
                    Likely Causes / Hypotheses ({diagnosis.likelyCauses.length})
                  </h4>
                </div>
                {diagnosis.likelyCauses.length === 0 ? (
                  <p className="text-xs text-zinc-500 italic py-2">No failure causes identified.</p>
                ) : (
                  <div className="space-y-2.5">
                    {diagnosis.likelyCauses.map((c) => (
                      <div key={c.id} className="p-3 rounded-lg bg-surface border border-surface-border space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-amber-300">
                            Rank #{c.rank}: {c.hypothesis}
                          </span>
                          <span className="px-1.5 py-0.5 rounded text-[10px] uppercase font-bold bg-amber-500/10 text-amber-400 border border-amber-500/20">
                            {c.confidence} confidence
                          </span>
                        </div>
                        <p className="text-xs text-zinc-400">{c.explanation}</p>
                        {c.supportingEvidence && c.supportingEvidence.length > 0 && (
                          <div className="space-y-1 pt-1">
                            <span className="text-[10px] text-zinc-500 uppercase tracking-wider block font-semibold">
                              Supporting Evidence:
                            </span>
                            {c.supportingEvidence.map((se, i) => (
                              <div key={i} className="text-xs text-zinc-300 flex items-center gap-1.5">
                                <span className="w-1 h-1 rounded-full bg-amber-400 shrink-0" />
                                <span>{se}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Limitations & Recommended Checks Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-2 border-t border-surface-border">
              {/* Missing Evidence / Limitations */}
              <div className="space-y-2">
                <h5 className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-zinc-500" />
                  Limitations & Missing Evidence ({diagnosis.limitations.length})
                </h5>
                {diagnosis.limitations.length === 0 ? (
                  <p className="text-xs text-zinc-500 italic">No limitations identified for this diagnosis.</p>
                ) : (
                  <div className="space-y-1.5">
                    {diagnosis.limitations.map((lim, i) => (
                      <div
                        key={i}
                        className="text-xs text-zinc-400 p-2 rounded bg-surface border border-surface-border"
                      >
                        <strong className="text-zinc-200">{lim.missingEvidence}</strong>: {lim.impact}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Recommended Checks */}
              <div className="space-y-2">
                <h5 className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider flex items-center gap-1.5">
                  <ListChecks className="w-3.5 h-3.5 text-indigo-400" />
                  Recommended Next Debugging Actions ({diagnosis.recommendedChecks.length})
                </h5>
                {diagnosis.recommendedChecks.length === 0 ? (
                  <p className="text-xs text-zinc-500 italic">No immediate checks required.</p>
                ) : (
                  <div className="space-y-1.5">
                    {diagnosis.recommendedChecks.map((rc, i) => (
                      <div
                        key={i}
                        className="text-xs text-zinc-300 p-2 rounded bg-surface border border-surface-border space-y-0.5"
                      >
                        <div className="font-semibold text-indigo-300">{rc.check}</div>
                        <div className="text-zinc-400">{rc.action}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </Card>

      {/* Request Measurements Table & Event Audit Log */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Request Measurements (2 cols) */}
        <div className="lg:col-span-2">
          <Card
            title="Request-Level Measurements"
            description={`Individual probe telemetry (${requests.length} total recorded)`}
          >
            {requests.length === 0 ? (
              <div className="py-8 text-center text-xs text-zinc-500">
                Waiting for runner probe measurements...
              </div>
            ) : (
              <div className="overflow-x-auto max-h-96">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-surface-raised border-b border-surface-border">
                    <tr className="text-zinc-400">
                      <th className="pb-2 font-medium">#</th>
                      <th className="pb-2 font-medium">Outcome</th>
                      <th className="pb-2 font-medium">HTTP Status</th>
                      <th className="pb-2 font-medium text-right">Latency</th>
                      <th className="pb-2 font-medium text-right">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-border">
                    {requests.map((r) => (
                      <tr key={r.id} className="hover:bg-zinc-800/30">
                        <td className="py-2 font-mono text-zinc-400">#{r.requestIndex}</td>
                        <td className="py-2">
                          {r.outcome === 'success' ? (
                            <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Success
                            </span>
                          ) : r.outcome === 'timeout' ? (
                            <span className="inline-flex items-center gap-1 text-amber-400 font-medium">
                              <Clock className="w-3.5 h-3.5" /> Timeout
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-rose-400 font-medium">
                              <XCircle className="w-3.5 h-3.5" /> Failure
                            </span>
                          )}
                        </td>
                        <td className="py-2 font-mono text-zinc-300">
                          {r.statusCode || '—'}
                        </td>
                        <td className="py-2 text-right font-mono text-indigo-300 font-bold">
                          {r.latencyMs.toFixed(1)} ms
                        </td>
                        <td className="py-2 text-right font-mono text-zinc-500">
                          {r.timestamp.slice(11, 23)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>

        {/* Lifecycle Events & Snapshot Configuration (1 col) */}
        <div className="space-y-6">
          {/* Configuration Snapshot Card */}
          <Card
            title="Configuration Snapshot"
            description="Immutable parameters saved with this run"
          >
            <div className="space-y-2.5 text-xs">
              <div className="flex justify-between">
                <span className="text-zinc-400">Engine:</span>
                <span className="font-mono text-zinc-200">
                  {snapshot.engine} ({snapshot.engineVersion || 'v2.12'})
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">Target Path:</span>
                <span className="font-mono text-zinc-200">{snapshot.target?.path || '/api/demo'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">Request Limit:</span>
                <span className="font-mono text-zinc-200">{snapshot.requestCount}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">Timeout:</span>
                <span className="font-mono text-zinc-200">{snapshot.requestTimeoutMs}ms</span>
              </div>

              <div className="pt-2 border-t border-surface-border">
                <span className="text-zinc-400 block font-medium mb-1">Faults Applied:</span>
                {snapshot.faults?.map((f, i) => (
                  <div key={i} className="p-2 rounded bg-surface border border-surface-border font-mono text-[11px] text-indigo-300">
                    <strong>{f.type}</strong> ({f.stream || 'downstream'})
                    {f.type === 'latency' && `: +${f.latencyMs}ms delay, ±${f.jitterMs || 0}ms jitter`}
                    {f.type === 'timeout' && `: ${f.timeoutMs}ms stall`}
                    {f.type === 'bandwidth' && `: ${f.rateKbps} KB/s limit`}
                  </div>
                ))}
              </div>
            </div>
          </Card>

          {/* Lifecycle Event Log */}
          <Card title="Lifecycle Event Audit Log" description="State transitions and engine events">
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {events.length === 0 ? (
                <p className="text-xs text-zinc-500 py-4 text-center">No lifecycle events recorded.</p>
              ) : (
                events.map((ev) => (
                  <div
                    key={ev.id}
                    className="p-2 rounded bg-surface border border-surface-border text-xs flex items-start gap-2"
                  >
                    <div className="w-1.5 h-1.5 rounded-full bg-indigo-400 mt-1.5 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-medium text-zinc-200">{ev.eventType}</span>
                        <span className="font-mono text-[10px] text-zinc-500">
                          {ev.timestamp.slice(11, 19)}
                        </span>
                      </div>
                      {ev.details && (
                        <pre className="mt-1 font-mono text-[10px] text-zinc-400 truncate">
                          {JSON.stringify(ev.details)}
                        </pre>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      </div>

      {/* Cancel Confirmation Dialog */}
      <Dialog
        isOpen={isCancelOpen}
        onClose={() => setIsCancelOpen(false)}
        title="Cancel Active Experiment?"
        description="Are you sure you want to stop this experiment run?"
        confirmLabel="Cancel Run"
        confirmVariant="danger"
        onConfirm={handleCancelConfirm}
        isConfirmLoading={cancelRun.isPending}
      >
        <p className="text-xs text-zinc-300 leading-relaxed">
          Cancelling will abort future requests and guarantee immediate removal of injected toxics from the Toxiproxy proxy. Results collected so far will be saved.
        </p>
      </Dialog>

      {/* Minimize Failure Configuration Dialog */}
      <Dialog
        isOpen={isMinimizeOpen}
        onClose={() => setIsMinimizeOpen(false)}
        title="Configure Automatic Failure Minimization"
        description="Search for the smallest network fault configuration that still reproduces this application failure."
        confirmLabel="Start Minimization"
        confirmVariant="primary"
        onConfirm={handleStartMinimization}
        isConfirmLoading={startMinimization.isPending}
        maxWidth="lg"
      >
        <div className="space-y-4 text-xs text-zinc-300">
          <div>
            <label className="block text-xs font-semibold text-zinc-200 mb-1">
              Target Failure Predicate
            </label>
            <select
              value={predicateType}
              onChange={(e) => setPredicateType(e.target.value as FailurePredicateType)}
              className="w-full bg-surface px-3 py-2 text-sm text-zinc-100 rounded-lg border border-surface-border focus:border-indigo-500 focus:outline-none"
            >
              <option value="deadline_exceeded">Deadline Exceeded (Latency / Timeout)</option>
              <option value="status_5xx">HTTP Status 5xx (Server Error)</option>
              <option value="connection_reset">Connection Reset (TCP Reset / Socket Close)</option>
              <option value="network_error">Network Error (Specific Error Category)</option>
              <option value="response_missing">Response Missing (Timeout or Dropped)</option>
              <option value="status_code">Exact HTTP Status Code Assertion</option>
            </select>
          </div>

          {predicateType === 'deadline_exceeded' && (
            <Input
              label="Latency Deadline Threshold (ms)"
              type="number"
              min={1}
              max={60000}
              value={deadlineMs}
              onChange={(e) => setDeadlineMs(Number(e.target.value))}
              helperText="The minimization engine will search for the lowest latency that still exceeds this threshold."
            />
          )}

          {(predicateType === 'status_5xx' || predicateType === 'status_code') && (
            <Input
              label="Expected HTTP Status Code"
              type="number"
              min={100}
              max={599}
              value={targetStatusCode}
              onChange={(e) => setTargetStatusCode(Number(e.target.value))}
              helperText={
                predicateType === 'status_5xx'
                  ? 'Optionally specify exact 5xx status (e.g. 500, 502, 503, 504).'
                  : 'Specify exact status code that signals reproduction.'
              }
            />
          )}

          {predicateType === 'network_error' && (
            <Input
              label="Network Error Category"
              type="text"
              placeholder="e.g. ECONNRESET, ETIMEDOUT, UND_ERR_SOCKET"
              value={errorCategory}
              onChange={(e) => setErrorCategory(e.target.value)}
              helperText="Optional specific network error code to match."
            />
          )}

          <div className="border-t border-surface-border pt-3">
            <h4 className="text-xs font-semibold text-zinc-200 mb-2">Search Limits & Verification Policy</h4>
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Attempt Budget (Max Evaluations)"
                type="number"
                min={5}
                max={200}
                value={maxAttempts}
                onChange={(e) => setMaxAttempts(Number(e.target.value))}
                helperText="Search stops if this budget is exhausted."
              />

              <Input
                label="Wall-Clock Deadline (Seconds)"
                type="number"
                min={10}
                max={900}
                value={deadlineSeconds}
                onChange={(e) => setDeadlineSeconds(Number(e.target.value))}
                helperText="Maximum allowed search duration."
              />

              <Input
                label="Exploration Trials per Candidate"
                type="number"
                min={1}
                max={10}
                value={trialsPerCandidate}
                onChange={(e) => setTrialsPerCandidate(Number(e.target.value))}
                helperText="Probes run during delta-debugging."
              />

              <Input
                label="Final Verification Trials"
                type="number"
                min={1}
                max={20}
                value={finalTrials}
                onChange={(e) => setFinalTrials(Number(e.target.value))}
                helperText="Trials for final candidate validation."
              />
            </div>

            <div className="mt-3">
              <label className="block text-xs font-medium text-zinc-300 mb-1">
                Reproduction Rate Threshold: {Math.round(minReproductionRate * 100)}%
              </label>
              <input
                type="range"
                min={0.1}
                max={1.0}
                step={0.05}
                value={minReproductionRate}
                onChange={(e) => setMinReproductionRate(Number(e.target.value))}
                className="w-full accent-indigo-500 cursor-pointer"
              />
              <span className="text-[11px] text-zinc-500 block mt-0.5">
                For nondeterministic failures, require at least this fraction of trials to reproduce.
              </span>
            </div>
          </div>
        </div>
      </Dialog>
    </div>
  );
};
