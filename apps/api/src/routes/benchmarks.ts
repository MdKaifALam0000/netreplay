/**
 * NetReplay Benchmark Evaluation Routes
 *
 * REST API endpoints for scenario inspection, benchmark execution,
 * granular trial measurement inspection, and research-grade report exports.
 */

import { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { benchmarkService } from '../services/benchmark-service.js';
import {
  BenchmarkScenarioDefinitionSchema,
  StartBenchmarkInputSchema,
  BenchmarkRunResponseSchema,
  BenchmarkTrialResponseSchema,
  ListBenchmarkRunsQuerySchema,
} from '../schemas/benchmark.js';
import { IdParamSchema, ErrorResponseSchema } from '../schemas/common.js';

export const benchmarkRoutes: FastifyPluginAsyncZod = async (app) => {
  // List available benchmark scenarios
  app.get(
    '/api/v1/benchmarks/scenarios',
    {
      schema: {
        tags: ['Benchmarks'],
        summary: 'List available benchmark scenarios',
        description: 'Retrieves all deterministic benchmark scenarios supported by the local environment.',
        response: {
          200: z.object({
            scenarios: z.array(BenchmarkScenarioDefinitionSchema),
          }),
        },
      },
    },
    async (_req, res) => {
      const scenarios = benchmarkService.listScenarios();
      return res.status(200).send({ scenarios });
    }
  );

  // Get specific scenario details
  app.get(
    '/api/v1/benchmarks/scenarios/:id',
    {
      schema: {
        tags: ['Benchmarks'],
        summary: 'Get scenario details',
        description: 'Retrieves configuration parameters and expected outcomes for a specific scenario.',
        params: IdParamSchema,
        response: {
          200: BenchmarkScenarioDefinitionSchema,
          404: ErrorResponseSchema,
        },
      },
    },
    async (req, res) => {
      const scenario = benchmarkService.getScenario(req.params.id);
      return res.status(200).send(scenario);
    }
  );

  // Start a benchmark execution
  app.post(
    '/api/v1/benchmarks/runs',
    {
      schema: {
        tags: ['Benchmarks'],
        summary: 'Start benchmark evaluation run',
        description: 'Queues a multi-phase benchmark run (direct baseline, clean proxy, and faulted proxy). Returns HTTP 202 Accepted.',
        body: StartBenchmarkInputSchema,
        response: {
          202: BenchmarkRunResponseSchema,
          400: ErrorResponseSchema,
          404: ErrorResponseSchema,
          409: ErrorResponseSchema,
        },
      },
    },
    async (req, res) => {
      const run = await benchmarkService.start(req.body);
      return res.status(202).send(run);
    }
  );

  // List historical benchmark runs
  app.get(
    '/api/v1/benchmarks/runs',
    {
      schema: {
        tags: ['Benchmarks'],
        summary: 'List benchmark runs',
        description: 'Retrieves a paginated list of historical benchmark evaluations.',
        querystring: ListBenchmarkRunsQuerySchema,
        response: {
          200: z.object({
            items: z.array(BenchmarkRunResponseSchema),
            total: z.number(),
            page: z.number(),
            limit: z.number(),
            totalPages: z.number(),
          }),
        },
      },
    },
    async (req, res) => {
      const result = await benchmarkService.list(req.query);
      return res.status(200).send(result);
    }
  );

  // Retrieve single benchmark run details & summary
  app.get(
    '/api/v1/benchmarks/runs/:id',
    {
      schema: {
        tags: ['Benchmarks'],
        summary: 'Retrieve benchmark run details',
        description: 'Retrieves execution status, latency statistics, comparative overhead, and evaluation outcome.',
        params: IdParamSchema,
        response: {
          200: BenchmarkRunResponseSchema,
          404: ErrorResponseSchema,
        },
      },
    },
    async (req, res) => {
      const run = await benchmarkService.getById(req.params.id);
      return res.status(200).send(run);
    }
  );

  // Retrieve individual trial results
  app.get(
    '/api/v1/benchmarks/runs/:id/trials',
    {
      schema: {
        tags: ['Benchmarks'],
        summary: 'Retrieve individual trial measurements',
        description: 'Returns granular trials recorded during the benchmark (direct, clean, and faulted phases).',
        params: IdParamSchema,
        response: {
          200: z.array(BenchmarkTrialResponseSchema),
          404: ErrorResponseSchema,
        },
      },
    },
    async (req, res) => {
      const trials = await benchmarkService.getTrials(req.params.id);
      return res.status(200).send(trials);
    }
  );

  // Export benchmark report
  app.get(
    '/api/v1/benchmarks/runs/:id/report',
    {
      schema: {
        tags: ['Benchmarks'],
        summary: 'Export benchmark evaluation report',
        description: 'Exports a research-grade evaluation report in JSON or Markdown format.',
        params: IdParamSchema,
        querystring: z.object({
          format: z.enum(['json', 'markdown']).default('json'),
        }),
      },
    },
    async (req, res) => {
      const format = req.query.format || 'json';
      const report = await benchmarkService.getReport(req.params.id, format);

      if (format === 'markdown') {
        res.header('Content-Type', 'text/markdown; charset=utf-8');
        return res.status(200).send(report);
      }

      return res.status(200).send(report);
    }
  );

  // Cancel an active benchmark run
  app.post(
    '/api/v1/benchmarks/runs/:id/cancel',
    {
      schema: {
        tags: ['Benchmarks'],
        summary: 'Cancel active benchmark run',
        description: 'Requests immediate cancellation of a running benchmark and triggers fault cleanup.',
        params: IdParamSchema,
        response: {
          200: BenchmarkRunResponseSchema,
          400: ErrorResponseSchema,
          404: ErrorResponseSchema,
        },
      },
    },
    async (req, res) => {
      const run = await benchmarkService.cancel(req.params.id);
      return res.status(200).send(run);
    }
  );
};
