/**
 * NetReplay Built-in Benchmark Scenarios (Step 9 Pluggable Architecture)
 *
 * Deterministic scenarios designed to evaluate fault-injection correctness,
 * proxy overhead, failure reproducibility, and minimization quality.
 * Scenarios explicitly declare their required engine and capabilities.
 */

import { BenchmarkScenarioDefinition } from '../schemas/benchmark.js';

export const BENCHMARK_SCENARIOS: Record<string, BenchmarkScenarioDefinition> = {
  clean_proxy_baseline: {
    id: 'clean_proxy_baseline',
    name: 'Clean Proxy Overhead Baseline',
    description: 'Measures pure L4/L7 TCP proxy latency overhead by comparing direct target requests with clean Toxiproxy pass-through requests.',
    category: 'overhead',
    engine: 'toxiproxy',
    requiredCapabilities: [],
    target: { path: '/ok', method: 'GET' },
    faults: [],
    defaultWarmupTrials: 3,
    defaultMeasuredTrials: 15,
    defaultTimeoutMs: 3000,
    expectedLatencyIncreaseMs: 0,
    acceptableTimingToleranceMs: 150,
    includesMinimization: false,
  },

  fixed_latency: {
    id: 'fixed_latency',
    name: 'Fixed Added Latency Correctness (+150ms)',
    description: 'Validates fault-injection timing correctness by measuring whether an injected +150ms downstream latency produces the expected latency delta.',
    category: 'correctness',
    engine: 'toxiproxy',
    requiredCapabilities: ['latency'],
    target: { path: '/ok', method: 'GET' },
    faults: [
      {
        type: 'latency',
        name: 'bench_latency_150ms',
        latencyMs: 150,
        jitterMs: 0,
        stream: 'downstream',
        toxicity: 1.0,
      },
    ],
    defaultWarmupTrials: 2,
    defaultMeasuredTrials: 10,
    defaultTimeoutMs: 5000,
    expectedLatencyIncreaseMs: 150,
    acceptableTimingToleranceMs: 40,
    minReproductionRateThreshold: 1.0,
    includesMinimization: false,
  },

  deadline_exceeded: {
    id: 'deadline_exceeded',
    name: 'Application Deadline Exceeded Reproducibility',
    description: 'Injects +350ms downstream latency with a tight 200ms client timeout to evaluate the reproducibility of deadline exceeded failures.',
    category: 'reproducibility',
    engine: 'toxiproxy',
    requiredCapabilities: ['latency'],
    target: { path: '/ok', method: 'GET' },
    faults: [
      {
        type: 'latency',
        name: 'bench_deadline_latency',
        latencyMs: 350,
        jitterMs: 0,
        stream: 'downstream',
        toxicity: 1.0,
      },
    ],
    expectedPredicate: {
      type: 'deadline_exceeded',
      deadlineMs: 200,
    },
    defaultWarmupTrials: 2,
    defaultMeasuredTrials: 10,
    defaultTimeoutMs: 200,
    minReproductionRateThreshold: 0.9,
    includesMinimization: false,
  },

  connection_reset: {
    id: 'connection_reset',
    name: 'TCP Connection Reset Reproducibility',
    description: 'Injects downstream TCP RST packets (reset_peer) to evaluate connection reset error classification and reproduction reliability.',
    category: 'reproducibility',
    engine: 'toxiproxy',
    requiredCapabilities: ['reset'],
    target: { path: '/ok', method: 'GET' },
    faults: [
      {
        type: 'reset',
        name: 'bench_tcp_reset',
        stream: 'downstream',
        toxicity: 1.0,
      },
    ],
    expectedPredicate: {
      type: 'connection_reset',
    },
    defaultWarmupTrials: 1,
    defaultMeasuredTrials: 8,
    defaultTimeoutMs: 3000,
    minReproductionRateThreshold: 0.8,
    includesMinimization: false,
  },

  bandwidth_throttle: {
    id: 'bandwidth_throttle',
    name: 'Bandwidth Restriction Transfer Degradation',
    description: 'Throttles downstream bandwidth to 256 kbps on a bounded 64 KB payload to evaluate throughput degradation on large transfers.',
    category: 'correctness',
    engine: 'toxiproxy',
    requiredCapabilities: ['bandwidth'],
    target: { path: '/large?sizeKb=64', method: 'GET' },
    faults: [
      {
        type: 'bandwidth',
        name: 'bench_bandwidth_256k',
        rateKbps: 256,
        stream: 'downstream',
        toxicity: 1.0,
      },
    ],
    defaultWarmupTrials: 1,
    defaultMeasuredTrials: 5,
    defaultTimeoutMs: 15000,
    expectedLatencyIncreaseMs: 500, // 64KB over 256kbps takes ~2000ms
    acceptableTimingToleranceMs: 4000,
    includesMinimization: false,
  },

  minimization_quality: {
    id: 'minimization_quality',
    name: 'Minimization Quality & Component Reduction',
    description: 'Evaluates delta-debugging minimization by providing a failure with 3 fault components (where 2 are redundant) and verifying that the minimizer finds the minimal configuration.',
    category: 'minimization',
    engine: 'toxiproxy',
    requiredCapabilities: ['latency', 'bandwidth'],
    target: { path: '/ok', method: 'GET' },
    faults: [
      {
        type: 'latency',
        name: 'crucial_delay',
        latencyMs: 350,
        jitterMs: 10,
        stream: 'downstream',
        toxicity: 1.0,
      },
      {
        type: 'bandwidth',
        name: 'redundant_bandwidth',
        rateKbps: 800000,
        stream: 'downstream',
        toxicity: 1.0,
      },
      {
        type: 'latency',
        name: 'redundant_upstream',
        latencyMs: 0,
        jitterMs: 0,
        stream: 'upstream',
        toxicity: 1.0,
      },
    ],
    expectedPredicate: {
      type: 'deadline_exceeded',
      deadlineMs: 250,
    },
    defaultWarmupTrials: 2,
    defaultMeasuredTrials: 6,
    defaultTimeoutMs: 250,
    minReproductionRateThreshold: 0.8,
    includesMinimization: true,
  },
};

export function getScenario(scenarioId: string): BenchmarkScenarioDefinition | null {
  return BENCHMARK_SCENARIOS[scenarioId] || null;
}

export function listScenarios(): BenchmarkScenarioDefinition[] {
  return Object.values(BENCHMARK_SCENARIOS);
}
