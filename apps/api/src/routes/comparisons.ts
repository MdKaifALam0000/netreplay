/**
 * NetReplay Experiment Comparison and Regression Detection Routes (Step 13)
 *
 * REST API endpoints for comparing experiment runs, analyzing metric differences,
 * detecting regressions, executing statistical tests, and exporting reports.
 */

import { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { comparisonService } from '../services/comparison/comparison-service.js';
import {
  CreateComparisonBodySchema,
  ComparisonResponseSchema,
  ListComparisonsQuerySchema,
  ComparisonReportQuerySchema,
} from '../schemas/comparison.js';
import { IdParamSchema, ErrorResponseSchema } from '../schemas/common.js';

export const comparisonRoutes: FastifyPluginAsyncZod = async (app) => {
  // 1. Create a new experiment comparison
  app.post(
    '/api/v1/comparisons',
    {
      schema: {
        tags: ['Comparisons'],
        summary: 'Compare two experiment runs',
        description:
          'Evaluates compatibility, calculates metric variances, runs regression rules, and evaluates statistical significance between reference and candidate runs.',
        body: CreateComparisonBodySchema,
        response: {
          201: ComparisonResponseSchema,
          400: ErrorResponseSchema,
          404: ErrorResponseSchema,
        },
      },
    },
    async (req, res) => {
      const comparison = await comparisonService.createComparison(req.body);
      return res.status(201).send(comparison);
    }
  );

  // 2. List historical comparisons with filters and pagination
  app.get(
    '/api/v1/comparisons',
    {
      schema: {
        tags: ['Comparisons'],
        summary: 'List experiment comparisons',
        description: 'Retrieves historical comparisons with optional filtering by run ID, mode, and classification.',
        querystring: ListComparisonsQuerySchema,
        response: {
          200: z.object({
            items: z.array(ComparisonResponseSchema),
            total: z.number(),
            page: z.number(),
            limit: z.number(),
            totalPages: z.number(),
          }),
        },
      },
    },
    async (req, res) => {
      const result = await comparisonService.listComparisons(req.query);
      return res.status(200).send(result);
    }
  );

  // 3. Get comparison details by ID
  app.get(
    '/api/v1/comparisons/:id',
    {
      schema: {
        tags: ['Comparisons'],
        summary: 'Get comparison details',
        description: 'Retrieves full comparison details, metric differences, regression findings, and statistical test outputs.',
        params: IdParamSchema,
        response: {
          200: ComparisonResponseSchema,
          404: ErrorResponseSchema,
        },
      },
    },
    async (req, res) => {
      const comparison = await comparisonService.getComparison(req.params.id);
      return res.status(200).send(comparison);
    }
  );

  // 4. Export comparison report (Markdown or JSON)
  app.get(
    '/api/v1/comparisons/:id/report',
    {
      schema: {
        tags: ['Comparisons'],
        summary: 'Export comparison report',
        description: 'Exports a formatted Markdown report or structured JSON report for a comparison.',
        params: IdParamSchema,
        querystring: ComparisonReportQuerySchema,
        response: {
          200: z.any(),
          404: ErrorResponseSchema,
        },
      },
    },
    async (req, res) => {
      const comparison = await comparisonService.getComparison(req.params.id);
      const format = req.query.format || 'markdown';
      const report = comparisonService.generateReport(comparison, format);

      if (format === 'markdown') {
        return res
          .status(200)
          .header('Content-Type', 'text/markdown; charset=utf-8')
          .header(
            'Content-Disposition',
            `attachment; filename="comparison-${comparison.id}.md"`
          )
          .send(report);
      }

      return res
        .status(200)
        .header('Content-Type', 'application/json; charset=utf-8')
        .send(report);
    }
  );

  // 5. List comparisons for a specific run
  app.get(
    '/api/v1/runs/:id/comparisons',
    {
      schema: {
        tags: ['Comparisons'],
        summary: 'List comparisons involving a run',
        description: 'Retrieves all comparisons where the specified run was either the reference or candidate.',
        params: IdParamSchema,
        response: {
          200: z.object({
            comparisons: z.array(ComparisonResponseSchema),
          }),
          404: ErrorResponseSchema,
        },
      },
    },
    async (req, res) => {
      const comparisons = await comparisonService.getRunComparisons(req.params.id);
      return res.status(200).send({ comparisons });
    }
  );
};
