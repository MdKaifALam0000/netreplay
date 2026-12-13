/**
 * NetReplay Failure Scenario Library Routes (Step 12)
 *
 * REST API endpoints for scenario discovery, parameter override validation,
 * safe experiment execution, and profile cloning.
 */

import { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { scenarioService } from '../services/scenario-service.js';
import {
  ScenarioResponseSchema,
  ScenarioValidationResultSchema,
  ValidateScenarioBodySchema,
  ExecuteScenarioBodySchema,
  SaveScenarioAsProfileBodySchema,
  ListScenariosQuerySchema,
} from '../schemas/scenario.js';
import { RunResponseSchema } from '../schemas/run.js';
import { ProfileResponseSchema } from '../schemas/profile.js';
import { IdParamSchema, ErrorResponseSchema } from '../schemas/common.js';

export const scenarioRoutes: FastifyPluginAsyncZod = async (app) => {
  // 1. List available scenarios with query filters and engine readiness
  app.get(
    '/api/v1/scenarios',
    {
      schema: {
        tags: ['Scenarios'],
        summary: 'List available failure scenarios',
        description: 'Retrieves all reusable failure scenarios with engine readiness evaluated dynamically.',
        querystring: ListScenariosQuerySchema,
        response: {
          200: z.object({
            scenarios: z.array(ScenarioResponseSchema),
          }),
        },
      },
    },
    async (req, res) => {
      const scenarios = await scenarioService.listScenarios(req.query);
      return res.status(200).send({ scenarios });
    }
  );

  // 2. Get scenario details by ID
  app.get(
    '/api/v1/scenarios/:id',
    {
      schema: {
        tags: ['Scenarios'],
        summary: 'Get failure scenario details',
        description: 'Retrieves complete configuration, parameters, and expected observations for a scenario.',
        params: IdParamSchema,
        response: {
          200: ScenarioResponseSchema,
          404: ErrorResponseSchema,
        },
      },
    },
    async (req, res) => {
      const scenario = await scenarioService.getScenario(req.params.id);
      return res.status(200).send(scenario);
    }
  );

  // 3. Validate parameter overrides against scenario schema and engine capabilities
  app.post(
    '/api/v1/scenarios/:id/validate',
    {
      schema: {
        tags: ['Scenarios'],
        summary: 'Validate scenario parameter overrides',
        description: 'Validates overrides without running the scenario, producing a resolved ConfigSnapshot if valid.',
        params: IdParamSchema,
        body: ValidateScenarioBodySchema,
        response: {
          200: ScenarioValidationResultSchema,
          404: ErrorResponseSchema,
        },
      },
    },
    async (req, res) => {
      const result = await scenarioService.validateOverrides(
        req.params.id,
        req.body?.overrides
      );
      return res.status(200).send(result);
    }
  );

  // 4. Execute scenario run through the real experiment runner
  app.post(
    '/api/v1/scenarios/:id/runs',
    {
      schema: {
        tags: ['Scenarios'],
        summary: 'Execute a failure scenario',
        description: 'Validates overrides and enqueues an asynchronous experiment run on the active fault engine.',
        params: IdParamSchema,
        body: ExecuteScenarioBodySchema,
        response: {
          202: RunResponseSchema,
          400: ErrorResponseSchema,
          404: ErrorResponseSchema,
          409: ErrorResponseSchema,
        },
      },
    },
    async (req, res) => {
      const run = await scenarioService.executeScenario(
        req.params.id,
        req.body?.overrides
      );
      return res.status(202).send(run);
    }
  );

  // 5. Clone scenario and overrides into a user-owned Profile
  app.post(
    '/api/v1/scenarios/:id/save-profile',
    {
      schema: {
        tags: ['Scenarios'],
        summary: 'Save scenario as user profile',
        description: 'Clones a built-in scenario and custom overrides into a persistent user-owned profile.',
        params: IdParamSchema,
        body: SaveScenarioAsProfileBodySchema,
        response: {
          201: ProfileResponseSchema,
          400: ErrorResponseSchema,
          404: ErrorResponseSchema,
        },
      },
    },
    async (req, res) => {
      const profile = await scenarioService.saveAsProfile(
        req.params.id,
        req.body?.overrides,
        req.body?.name,
        req.body?.description
      );
      return res.status(201).send(profile);
    }
  );
};
