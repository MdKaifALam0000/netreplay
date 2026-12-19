import { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { version } from '../config.js';
import { z } from 'zod';
import { prisma } from '../services/db.js';
import { toxiproxyService } from '../services/toxiproxy-service.js';
import { recoveryService } from '../services/recovery-service.js';

export const healthRoutes: FastifyPluginAsyncZod = async (app) => {
  // Root liveness check
  app.get(
    '/health',
    {
      schema: {
        tags: ['Health'],
        summary: 'Root liveness check',
        description: 'Returns HTTP 200 indicating that the API process is alive.',
        response: {
          200: z.object({
            status: z.literal('ok'),
            service: z.string(),
            version: z.string(),
            uptimeSeconds: z.number(),
            timestamp: z.string(),
          }),
        },
      },
    },
    async (_req, res) => {
      return res.status(200).send({
        status: 'ok',
        service: 'netreplay-api',
        version,
        uptimeSeconds: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
      });
    }
  );

  // Versioned readiness check inspecting critical dependencies (database and engine)
  app.get(
    '/api/v1/health',
    {
      schema: {
        tags: ['Health'],
        summary: 'Application readiness check',
        description: 'Verifies API status and dependency connectivity (database and Toxiproxy engine).',
        response: {
          200: z.object({
            status: z.literal('ok'),
            database: z.enum(['connected', 'disconnected']),
            engine: z.enum(['connected', 'disconnected']).optional(),
            uptimeSeconds: z.number(),
            timestamp: z.string(),
          }),
          503: z.object({
            status: z.literal('unhealthy'),
            database: z.enum(['connected', 'disconnected']),
            engine: z.enum(['connected', 'disconnected']).optional(),
            message: z.string(),
            timestamp: z.string(),
          }),
        },
      },
    },
    async (_req, res) => {
      let dbStatus: 'connected' | 'disconnected' = 'disconnected';
      let engineStatus: 'connected' | 'disconnected' = 'disconnected';

      try {
        await prisma.$queryRaw`SELECT 1`;
        dbStatus = 'connected';
      } catch {
        dbStatus = 'disconnected';
      }

      try {
        const engineHealth = await toxiproxyService.getHealth();
        if (engineHealth.healthy) {
          engineStatus = 'connected';
        }
      } catch {
        engineStatus = 'disconnected';
      }

      const isReady = dbStatus === 'connected' && recoveryService.getLastOutcome()?.engineHealthy !== false;

      if (!isReady) {
        return res.status(503).send({
          status: 'unhealthy',
          database: dbStatus,
          engine: engineStatus,
          message: dbStatus === 'disconnected' ? 'Database dependency is unavailable' : 'System recovery required',
          timestamp: new Date().toISOString(),
        });
      }

      return res.status(200).send({
        status: 'ok',
        database: dbStatus,
        engine: engineStatus,
        uptimeSeconds: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
      });
    }
  );

  // System Recovery Audit & Trigger Endpoint
  app.get(
    '/api/v1/system/recovery',
    {
      schema: {
        tags: ['Health'],
        summary: 'Inspect crash recovery status',
        description: 'Returns the status and metrics of the last crash recovery sweep.',
        response: {
          200: z.object({
            status: z.literal('ok'),
            lastOutcome: z.record(z.string(), z.unknown()).nullable(),
          }),
        },
      },
    },
    async (_req, res) => {
      const lastOutcome = recoveryService.getLastOutcome();
      return res.status(200).send({
        status: 'ok',
        lastOutcome: lastOutcome as any,
      });
    }
  );

  app.post(
    '/api/v1/system/recovery',
    {
      schema: {
        tags: ['Health'],
        summary: 'Trigger manual crash recovery sweep',
        description: 'Sweeps reserved NetReplay faults when no job is active and marks interrupted jobs.',
        response: {
          503: z.object({
            status: z.literal('unhealthy'),
            outcome: z.record(z.string(), z.unknown()),
          }),
          200: z.object({
            status: z.literal('ok'),
            outcome: z.record(z.string(), z.unknown()),
          }),
        },
      },
    },
    async (_req, res) => {
      const outcome = await recoveryService.performStartupRecovery();
      if (!outcome.engineHealthy) {
        return res.status(503).send({ status: 'unhealthy', outcome: { ...outcome } });
      }
      return res.status(200).send({
        status: 'ok',
        outcome: outcome as any,
      });
    }
  );
};
