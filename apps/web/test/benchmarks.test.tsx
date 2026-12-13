import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '../src/components/ui/Toast';
import { BenchmarkPage } from '../src/pages/BenchmarkPage';
import { apiClient } from '../src/api/client';

const renderWithProviders = (ui: React.ReactElement) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <BrowserRouter>{ui}</BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
};

describe('Benchmark Web Dashboard Suite', () => {
  it('renders BenchmarkPage with title and scenario options', async () => {
    vi.spyOn(apiClient, 'listBenchmarkScenarios').mockResolvedValueOnce({
      scenarios: [
        {
          id: 'clean_proxy_baseline',
          name: 'Clean Proxy Overhead Baseline',
          description: 'Measures pure L4/L7 TCP proxy latency overhead.',
          category: 'overhead',
          target: { path: '/ok', method: 'GET' },
          faults: [],
          defaultWarmupTrials: 2,
          defaultMeasuredTrials: 10,
          defaultTimeoutMs: 3000,
          includesMinimization: false,
        },
        {
          id: 'fixed_latency',
          name: 'Fixed Added Latency Correctness (+150ms)',
          description: 'Validates fault-injection timing correctness.',
          category: 'correctness',
          target: { path: '/ok', method: 'GET' },
          faults: [{ type: 'latency', latencyMs: 150, stream: 'downstream' }],
          defaultWarmupTrials: 2,
          defaultMeasuredTrials: 10,
          defaultTimeoutMs: 5000,
          expectedLatencyIncreaseMs: 150,
          includesMinimization: false,
        },
      ],
    });

    vi.spyOn(apiClient, 'listBenchmarkRuns').mockResolvedValueOnce({
      items: [],
      total: 0,
      page: 1,
      limit: 10,
      totalPages: 1,
    });

    renderWithProviders(<BenchmarkPage />);

    expect(screen.getByText(/Evaluation & Research Benchmarking/i)).toBeInTheDocument();
    expect(screen.getByText(/Select Benchmark Scenario/i)).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('Clean Proxy Overhead Baseline')).toBeInTheDocument();
      expect(screen.getByText('Fixed Added Latency Correctness (+150ms)')).toBeInTheDocument();
    });

    expect(screen.getByText('Execute Benchmark')).toBeInTheDocument();
  });

  it('renders active benchmark run details when run is provided', async () => {
    vi.spyOn(apiClient, 'listBenchmarkScenarios').mockResolvedValueOnce({
      scenarios: [],
    });

    vi.spyOn(apiClient, 'listBenchmarkRuns').mockResolvedValueOnce({
      items: [
        {
          id: 'bench-test-123',
          scenarioId: 'clean_proxy_baseline',
          scenarioName: 'Clean Proxy Overhead Baseline',
          status: 'completed',
          configSnapshot: {},
          warmupTrials: 2,
          measuredTrials: 10,
          cleanupStatus: 'cleaned',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          summary: {
            scenarioId: 'clean_proxy_baseline',
            scenarioName: 'Clean Proxy Overhead Baseline',
            category: 'overhead',
            warmupTrials: 2,
            measuredTrials: 10,
            reproductionRate: null,
            expectedFailureMatched: null,
            direct: {
              phase: 'direct_baseline',
              totalRequests: 10,
              successCount: 10,
              failureCount: 0,
              timeoutCount: 0,
              unexpectedErrorCount: 0,
              latency: {
                sampleCount: 10,
                min: 2.5,
                max: 4.1,
                mean: 3.2,
                median: 3.1,
                p90: 3.8,
                p95: 4.0,
                stdDev: 0.4,
              },
            },
            clean: {
              phase: 'clean_proxy',
              totalRequests: 10,
              successCount: 10,
              failureCount: 0,
              timeoutCount: 0,
              unexpectedErrorCount: 0,
              latency: {
                sampleCount: 10,
                min: 3.5,
                max: 6.2,
                mean: 4.8,
                median: 4.5,
                p90: 5.6,
                p95: 6.0,
                stdDev: 0.8,
              },
            },
            faulted: null,
            overhead: {
              directMedianMs: 3.1,
              cleanMedianMs: 4.5,
              faultedMedianMs: null,
              proxyOverheadMs: 1.4,
              proxyOverheadPercent: 45.16,
              faultLatencyIncreaseMs: null,
            },
            minimization: null,
            evaluationOutcome: 'pass',
            outcomeReason: 'Proxy overhead (1.4ms) remained within acceptable ceiling of ±50ms',
          },
        },
      ],
      total: 1,
      page: 1,
      limit: 10,
      totalPages: 1,
    });

    vi.spyOn(apiClient, 'getBenchmarkRun').mockResolvedValueOnce({
      id: 'bench-test-123',
      scenarioId: 'clean_proxy_baseline',
      scenarioName: 'Clean Proxy Overhead Baseline',
      status: 'completed',
      configSnapshot: {},
      warmupTrials: 2,
      measuredTrials: 10,
      cleanupStatus: 'cleaned',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      summary: {
        scenarioId: 'clean_proxy_baseline',
        scenarioName: 'Clean Proxy Overhead Baseline',
        category: 'overhead',
        warmupTrials: 2,
        measuredTrials: 10,
        reproductionRate: null,
        expectedFailureMatched: null,
        direct: {
          phase: 'direct_baseline',
          totalRequests: 10,
          successCount: 10,
          failureCount: 0,
          timeoutCount: 0,
          unexpectedErrorCount: 0,
          latency: {
            sampleCount: 10,
            min: 2.5,
            max: 4.1,
            mean: 3.2,
            median: 3.1,
            p90: 3.8,
            p95: 4.0,
            stdDev: 0.4,
          },
        },
        clean: {
          phase: 'clean_proxy',
          totalRequests: 10,
          successCount: 10,
          failureCount: 0,
          timeoutCount: 0,
          unexpectedErrorCount: 0,
          latency: {
            sampleCount: 10,
            min: 3.5,
            max: 6.2,
            mean: 4.8,
            median: 4.5,
            p90: 5.6,
            p95: 6.0,
            stdDev: 0.8,
          },
        },
        faulted: null,
        overhead: {
          directMedianMs: 3.1,
          cleanMedianMs: 4.5,
          faultedMedianMs: null,
          proxyOverheadMs: 1.4,
          proxyOverheadPercent: 45.16,
          faultLatencyIncreaseMs: null,
        },
        minimization: null,
        evaluationOutcome: 'pass',
        outcomeReason: 'Proxy overhead (1.4ms) remained within acceptable ceiling of ±50ms',
      },
    });

    vi.spyOn(apiClient, 'getBenchmarkTrials').mockResolvedValueOnce([]);

    renderWithProviders(<BenchmarkPage />);

    await waitFor(() => {
      expect(screen.getByText('Phase 1: Direct Baseline')).toBeInTheDocument();
      expect(screen.getByText('Phase 2: Clean Proxy')).toBeInTheDocument();
      expect(screen.getByText(/VERDICT: PASS/i)).toBeInTheDocument();
      expect(screen.getByText('+1.4 ms (45.16%)')).toBeInTheDocument();
    });
  });
});
