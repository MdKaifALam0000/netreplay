import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RunComparisonPage } from '../src/pages/RunComparisonPage';
import { apiClient } from '../src/api/client';
import type { ComparisonResponse, Run } from '../src/types/api';

const mockRuns: Run[] = [
  {
    id: 'run_baseline_123',
    profileId: 'prof_base',
    replayedFromId: null,
    status: 'completed',
    configSnapshot: {
      profileName: 'Clean Baseline',
      engine: 'toxiproxy',
      target: { type: 'http', path: '/api/v1/ping', method: 'GET' },
      faults: [],
      requestCount: 10,
      requestTimeoutMs: 2000,
    },
    startedAt: '2026-10-19T06:00:00Z',
    finishedAt: '2026-10-19T06:00:05Z',
    summary: {
      totalRequests: 10,
      successCount: 10,
      failureCount: 0,
      timeoutCount: 0,
      medianLatencyMs: 15.0,
      meanLatencyMs: 15.5,
      p90LatencyMs: 18.0,
      p95LatencyMs: 19.0,
      minLatencyMs: 12.0,
      maxLatencyMs: 20.0,
      errorRate: 0,
      timeoutRate: 0,
    },
    cleanupStatus: 'cleaned',
    createdAt: '2026-10-19T06:00:00Z',
    updatedAt: '2026-10-19T06:00:05Z',
  },
  {
    id: 'run_faulted_456',
    profileId: 'prof_lat',
    replayedFromId: null,
    status: 'completed',
    configSnapshot: {
      profileName: 'Faulted Added Latency',
      engine: 'toxiproxy',
      target: { type: 'http', path: '/api/v1/ping', method: 'GET' },
      faults: [{ type: 'latency', latencyMs: 100 }],
      requestCount: 10,
      requestTimeoutMs: 2000,
    },
    startedAt: '2026-10-19T06:05:00Z',
    finishedAt: '2026-10-19T06:05:06Z',
    summary: {
      totalRequests: 10,
      successCount: 10,
      failureCount: 0,
      timeoutCount: 0,
      medianLatencyMs: 115.0,
      meanLatencyMs: 115.8,
      p90LatencyMs: 120.0,
      p95LatencyMs: 122.0,
      minLatencyMs: 112.0,
      maxLatencyMs: 125.0,
      errorRate: 0,
      timeoutRate: 0,
    },
    cleanupStatus: 'cleaned',
    createdAt: '2026-10-19T06:05:00Z',
    updatedAt: '2026-10-19T06:05:06Z',
  },
];

const mockComparisonResponse: ComparisonResponse = {
  id: 'comp_test_789',
  referenceRunId: 'run_baseline_123',
  candidateRunId: 'run_faulted_456',
  referenceRun: {
    id: 'run_baseline_123',
    profileName: 'Clean Baseline',
    status: 'completed',
    target: { path: '/api/v1/ping', method: 'GET' },
    faults: [],
    sampleCount: 10,
    successCount: 10,
    failureCount: 0,
    timeoutCount: 0,
    medianLatencyMs: 15.0,
    meanLatencyMs: 15.5,
    errorRate: 0,
    timeoutRate: 0,
    createdAt: '2026-10-19T06:00:00Z',
  },
  candidateRun: {
    id: 'run_faulted_456',
    profileName: 'Faulted Added Latency',
    status: 'completed',
    target: { path: '/api/v1/ping', method: 'GET' },
    faults: [{ type: 'latency', latencyMs: 100 }],
    sampleCount: 10,
    successCount: 10,
    failureCount: 0,
    timeoutCount: 0,
    medianLatencyMs: 115.0,
    meanLatencyMs: 115.8,
    errorRate: 0,
    timeoutRate: 0,
    createdAt: '2026-10-19T06:05:00Z',
  },
  mode: 'before_vs_after',
  classification: 'regressed',
  summary: 'Regressed: Candidate violated 1 configured threshold rule(s) (Latency Regression Threshold).',
  isCompatible: true,
  incompatibilityReason: null,
  compatibilityWarnings: [],
  thresholds: {
    latencyThresholdMs: 50,
    latencyThresholdPercent: 20,
    errorRateThreshold: 0.05,
    timeoutRateThreshold: 0.05,
    reproductionTolerance: 0.1,
    minSampleSize: 3,
    bestEffort: false,
    significanceAlpha: 0.05,
  },
  metrics: [
    {
      metric: 'medianLatency',
      label: 'Median Latency',
      unit: 'ms',
      referenceValue: 15.0,
      candidateValue: 115.0,
      absoluteDiff: 100.0,
      relativeDiffPercent: 666.7,
      status: 'regressed',
      meaningful: true,
    },
    {
      metric: 'errorRate',
      label: 'Error Rate',
      unit: '%',
      referenceValue: 0.0,
      candidateValue: 0.0,
      absoluteDiff: 0.0,
      relativeDiffPercent: 0.0,
      status: 'unchanged',
      meaningful: true,
    },
  ],
  findings: [
    {
      id: 'rule_latency_regression',
      rule: 'Latency Regression Threshold',
      severity: 'critical',
      metric: 'medianLatency',
      title: 'Candidate Exceeds Latency Threshold',
      description: 'Candidate median latency exceeded reference by 100.0ms.',
      referenceValue: 15.0,
      candidateValue: 115.0,
      diffText: '+100.0ms',
      thresholdText: 'Threshold: +50ms (20%)',
      isRegression: true,
    },
  ],
  statisticalTests: [
    {
      testName: 'Mann-Whitney U Test (Wilcoxon Rank-Sum)',
      metric: 'Latency Distribution',
      statistic: 0,
      pValue: 0.0001,
      alpha: 0.05,
      statisticallySignificant: true,
      assumptions: ['Independent random observations between runs', 'Continuous ordinal scale (round-trip latency in ms)'],
      interpretation: 'Statistically significant shift in latency distributions detected.',
    },
  ],
  algorithmVersion: '1.0.0',
  createdAt: '2026-10-19T06:10:00Z',
  updatedAt: '2026-10-19T06:10:00Z',
};

describe('RunComparisonPage UI Suite (Step 13)', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 0 } },
    });

    vi.spyOn(apiClient, 'listRuns').mockResolvedValue({
      items: mockRuns,
      total: mockRuns.length,
      page: 1,
      limit: 50,
      totalPages: 1,
    });

    vi.spyOn(apiClient, 'getRunRequests').mockResolvedValue([]);
    vi.spyOn(apiClient, 'createComparison').mockResolvedValue(mockComparisonResponse);
  });

  const renderComponent = () =>
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <RunComparisonPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

  it('renders the comparison page title and selectors with available runs', async () => {
    renderComponent();

    expect(screen.getByText(/Experiment Comparison & Regression Detection/i)).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getAllByText(/Clean Baseline/i).length).toBeGreaterThanOrEqual(1);
    });
  });

  it('evaluates comparison and renders classification badge and metric table', async () => {
    renderComponent();

    await waitFor(() => {
      expect(screen.getAllByText(/Clean Baseline/i).length).toBeGreaterThanOrEqual(1);
    });

    const refSelect = screen.getByLabelText(/1\. Reference Run/i);
    const candSelect = screen.getByLabelText(/2\. Candidate Run/i);
    fireEvent.change(refSelect, { target: { value: 'run_baseline_123' } });
    fireEvent.change(candSelect, { target: { value: 'run_faulted_456' } });

    const evalBtn = screen.getByRole('button', { name: /Evaluate Comparison & Regressions/i });
    expect(evalBtn).toBeEnabled();
    fireEvent.click(evalBtn);

    await waitFor(() => {
      expect(screen.getByText(/Overall Classification: regressed/i)).toBeInTheDocument();
      expect(screen.getByText(/Empirical Metric Comparison Table/i)).toBeInTheDocument();
      expect(screen.getByText(/\+100.00/)).toBeInTheDocument(); // Absolute delta
    });
  });

  it('displays regression findings and statistical hypothesis tests', async () => {
    renderComponent();

    await waitFor(() => {
      expect(screen.getAllByText(/Clean Baseline/i).length).toBeGreaterThanOrEqual(1);
    });

    const refSelect = screen.getByLabelText(/1\. Reference Run/i);
    const candSelect = screen.getByLabelText(/2\. Candidate Run/i);
    fireEvent.change(refSelect, { target: { value: 'run_baseline_123' } });
    fireEvent.change(candSelect, { target: { value: 'run_faulted_456' } });

    const evalBtn = screen.getByRole('button', { name: /Evaluate Comparison & Regressions/i });
    expect(evalBtn).toBeEnabled();
    fireEvent.click(evalBtn);

    await waitFor(() => {
      expect(screen.getByText(/Candidate Exceeds Latency Threshold/i)).toBeInTheDocument();
      expect(screen.getByText(/Mann-Whitney U Test/i)).toBeInTheDocument();
      expect(screen.getAllByText(/Statistically Significant/i).length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText(/Scientific Causal Analysis & Disclaimer/i)).toBeInTheDocument();
    });
  });
});
