/**
 * NetReplay Fault Engine Inspection Routes (Step 9 Pluggable Architecture)
 *
 * REST API endpoints exposing registered engine backends, metadata, capabilities,
 * and live health checks.
 */

import { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { engineRegistry } from '../engines/registry.js';
import { IdParamSchema, ErrorResponseSchema } from '../schemas/common.js';

export const EngineCapabilitySchema = z.object({
  supportedFaultTypes: z.array(z.string()),
  supportedStreams: z.array(z.string()),
  parameterLimits: z.object({
    minLatencyMs: z.number().optional(),
    maxLatencyMs: z.number().optional(),
    minJitterMs: z.number().optional(),
    maxJitterMs: z.number().optional(),
    minTimeoutMs: z.number().optional(),
    maxTimeoutMs: z.number().optional(),
    minBandwidthKbps: z.number().optional(),
    maxBandwidthKbps: z.number().optional(),
    maxPacketLossPercentage: z.number().optional(),
  }),
  supportsStateCapture: z.boolean(),
  supportsStateRestore: z.boolean(),
  supportsTrafficShaping: z.boolean(),
  requiresPrivilegedAccess: z.boolean(),
  executionBoundary: z.enum(['user_space_proxy', 'kernel_namespace']),
});

export const EngineSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  version: z.string(),
  type: z.enum(['proxy', 'kernel_netem', 'mock']),
  description: z.string(),
  configured: z.boolean(),
  healthy: z.boolean(),
  interfaceVersion: z.string(),
  capabilities: EngineCapabilitySchema,
  healthMessage: z.string().optional(),
});

export const engineRoutes: FastifyPluginAsyncZod = async (app) => {
  // List all available engines with capabilities and live health
  app.get(
    '/api/v1/engines',
    {
      schema: {
        tags: ['Engines'],
        summary: 'List available fault injection engines',
        description: 'Returns metadata, capabilities, and live health status for all registered network failure backends.',
        response: {
          200: z.object({
            engines: z.array(EngineSummarySchema),
          }),
        },
      },
    },
    async (_req, res) => {
      const summaries = await engineRegistry.getEngineSummaries();

      return res.status(200).send({
        engines: summaries.map((s) => ({
          id: s.metadata.id,
          name: s.metadata.name,
          version: s.health?.version || s.metadata.version,
          type: s.metadata.type,
          description: s.metadata.description,
          configured: true,
          healthy: Boolean(s.health?.healthy),
          interfaceVersion: s.metadata.interfaceVersion,
          capabilities: s.capabilities,
          healthMessage: s.health?.message,
        })),
      });
    }
  );

  // Inspect specific engine by identifier (e.g. /api/v1/engines/toxiproxy or /api/v1/engines/tc_netem)
  app.get(
    '/api/v1/engines/:id',
    {
      schema: {
        tags: ['Engines'],
        summary: 'Inspect specific engine details, health, and capabilities',
        description: 'Retrieves metadata, live health, and supported fault capabilities for a registered engine backend.',
        params: IdParamSchema,
        response: {
          200: z.object({
            id: z.string(),
            name: z.string(),
            version: z.string(),
            type: z.enum(['proxy', 'kernel_netem', 'mock']),
            description: z.string(),
            healthy: z.boolean(),
            interfaceVersion: z.string(),
            capabilities: EngineCapabilitySchema,
            trafficUrl: z.string().optional(),
            proxyName: z.string().optional(),
            health: z.object({
              healthy: z.boolean(),
              version: z.string(),
              message: z.string().optional(),
              details: z.record(z.unknown()).optional(),
              timestamp: z.string(),
            }),
          }),
          404: ErrorResponseSchema,
          503: z.object({
            id: z.string(),
            name: z.string(),
            healthy: z.literal(false),
            message: z.string(),
          }),
        },
      },
    },
    async (req, res) => {
      const { id } = req.params;
      if (!engineRegistry.has(id)) {
        return res.status(404).send({
          statusCode: 404,
          error: 'NOT_FOUND',
          message: `Engine '${id}' is not registered`,
        });
      }

      const engine = engineRegistry.get(id);
      const meta = engine.getMetadata();
      const capabilities = engine.listCapabilities();

      let health;
      try {
        health = await engine.checkHealth();
      } catch (err: any) {
        return res.status(503).send({
          id: meta.id,
          name: meta.name,
          healthy: false,
          message: `Engine '${id}' probe error: ${err.message}`,
        });
      }

      // Backward compatibility for existing toxiproxy tests expecting specific fields
      return res.status(200).send({
        id: meta.id,
        name: meta.name,
        version: health.version,
        type: meta.type,
        description: meta.description,
        healthy: health.healthy,
        interfaceVersion: meta.interfaceVersion,
        capabilities,
        trafficUrl: (health as any).trafficUrl,
        proxyName: (health as any).proxyName,
        health,
      });
    }
  );
};
