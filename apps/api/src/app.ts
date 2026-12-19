/**
 * NetReplay Fastify Application Factory
 *
 * Initializes Fastify instance, registers Zod type provider, Swagger documentation,
 * centralized error handlers, and versioned REST routes.
 */

import Fastify, { FastifyInstance, FastifyServerOptions } from 'fastify';
import cors from '@fastify/cors';
import {
  serializerCompiler,
  validatorCompiler,
  ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { ZodError } from 'zod';
import { registerSwagger } from './plugins/swagger.js';
import { healthRoutes } from './routes/health.js';
import { engineRoutes } from './routes/engines.js';
import { profileRoutes } from './routes/profiles.js';
import { runRoutes } from './routes/runs.js';
import { reportRoutes } from './routes/reports.js';
import { minimizationRoutes } from './routes/minimizations.js';
import { benchmarkRoutes } from './routes/benchmarks.js';
import { scenarioRoutes } from './routes/scenarios.js';
import { comparisonRoutes } from './routes/comparisons.js';
import { rateLimitPlugin } from './plugins/rate-limit.js';
import { ApiError } from './errors/api-error.js';
import { recoveryService } from './services/recovery-service.js';
import { redact } from './services/redaction.js';
import { config } from './config.js';

export async function buildApp(options: FastifyServerOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    bodyLimit: config.requestBodyLimit,
    connectionTimeout: config.connectionTimeoutMs,
    logger: options.logger ?? {
      level: config.logLevel,
      serializers: {
        req: (req: any) => ({ method: req.method, url: req.routeOptions?.url || '[unmatched]' }),
        err: () => ({ type: 'Error', message: 'Request failed', stack: '' }),
      },
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'req.headers["x-api-key"]',
          'req.headers["x-auth-token"]',
          '*.password',
          '*.secret',
          '*.token',
          '*.apiKey',
          '*.api_key',
          '*.databaseUrl',
          '*.connectionString',
        ],
        censor: '[REDACTED]',
      },
    },
    ...options,
  }).withTypeProvider<ZodTypeProvider>();

  // Register Zod compilers
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  // Enhanced Defensive Security Headers
  app.addHook('onSend', async (_request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('X-XSS-Protection', '0');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    reply.header('Permissions-Policy', 'accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()');
    reply.header('Cross-Origin-Opener-Policy', 'same-origin');
    reply.header('Cross-Origin-Resource-Policy', 'same-origin');
    reply.header(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' http://127.0.0.1:* http://localhost:*; frame-ancestors 'none'; object-src 'none'; base-uri 'self'"
    );
  });

  app.addHook('preSerialization', async (_request, _reply, payload) => redact(payload));

  // Serialize job submissions and manual recovery while their async handlers
  // are awaiting the database and the runner has not yet claimed its slot.
  let submitting: object | undefined;
  app.addHook('preHandler', async (request, reply) => {
    if (request.method !== 'POST' ||
        !/\/(runs|replay|minimize|recovery|study|calibrate|regress)$/.test(request.routeOptions.url || '')) return;
    if (!request.routeOptions.url?.endsWith('/recovery') && recoveryService.getLastOutcome()?.engineHealthy === false) {
      return reply.code(503).send({
        statusCode: 503, error: 'RECOVERY_REQUIRED', message: 'Retry system recovery before starting jobs',
      });
    }
    if (submitting) {
      return reply.code(409).send({ statusCode: 409, error: 'CONFLICT', message: 'Another submission is in progress' });
    }
    submitting = request;
  });
  app.addHook('onResponse', async (request) => {
    if (submitting === request) submitting = undefined;
  });

  // Register In-Memory Sliding-Window Rate Limiting (Step 16)
  await app.register(rateLimitPlugin, {
    maxRequests: 300,
    expensiveMaxRequests: 30,
    windowMs: 60_000,
  });

  // Register CORS restricted to configured local frontend origins
  await app.register(cors, {
    origin: (origin, cb) => {
      // Allow requests with no origin (e.g. curl, test runners, server-to-server)
      if (!origin) {
        return cb(null, true);
      }
      if (config.corsOrigins.includes(origin)) {
        return cb(null, true);
      }
      return cb(new Error(`Origin '${origin}' not allowed by CORS`), false);
    },
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    credentials: true,
  });

  // Register Swagger documentation
  await registerSwagger(app);

  // Centralized Error Handling
  app.setErrorHandler((error, _request, reply) => {
    // Payload too large error (413)
    if (
      (error as any).code === 'FST_ERR_CTP_BODY_TOO_LARGE' ||
      (error as any).statusCode === 413
    ) {
      return reply.status(413).send({
        statusCode: 413,
        error: 'PAYLOAD_TOO_LARGE',
        message: 'Request payload exceeds the maximum permitted limit of 1MB',
      });
    }

    // CORS forbidden error
    const errorMessage = (error as any)?.message || '';
    if (errorMessage.includes('not allowed by CORS')) {
      return reply.status(403).send({
        statusCode: 403,
        error: 'FORBIDDEN',
        message: errorMessage,
      });
    }

    // Malformed JSON parsing error
    if (
      (error instanceof SyntaxError && (error as any).status === 400) ||
      (error as any).code === 'FST_ERR_CTP_EMPTY_JSON_BODY' ||
      ((error as any).statusCode === 400 && String((error as any).message).includes('JSON'))
    ) {
      return reply.status(400).send({
        statusCode: 400,
        error: 'BAD_REQUEST',
        message: 'Malformed or invalid JSON syntax in request body',
      });
    }

    // Schema / Zod validation errors
    if (
      error instanceof ZodError ||
      (error as any).name === 'ZodError' ||
      Array.isArray((error as any).validation)
    ) {
      const issues = (error as any).issues || (error as any).validation || [];
      return reply.status(400).send({
        statusCode: 400,
        error: 'BAD_REQUEST',
        message: 'Request validation failed',
        details: Array.isArray(issues)
          ? issues.map((i: any) => ({
              field: i.path
                ? Array.isArray(i.path)
                  ? i.path.join('.')
                  : String(i.path)
                : i.params?.issue?.path?.join('.') || 'body',
              message: i.message,
            }))
          : issues,
      });
    }

    // Typed Domain API Errors
    if (error instanceof ApiError) {
      return reply.status(error.statusCode).send({
        statusCode: error.statusCode,
        error: error.errorCode,
        message: error.message,
        details: error.details,
      });
    }

    // Fastify built-in HTTP errors (e.g. 404, 400)
    const errObj = error as any;
    if (typeof errObj?.statusCode === 'number' && errObj.statusCode < 500) {
      return reply.status(errObj.statusCode).send({
        statusCode: errObj.statusCode,
        error: errObj.name || 'CLIENT_ERROR',
        message: errObj.message || 'Client error',
      });
    }

    // Unexpected internal server errors (mask stack traces)
    app.log.error('Unexpected request failure');
    return reply.status(500).send({
      statusCode: 500,
      error: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected internal server error occurred',
    });
  });

  // Register REST routes
  if (process.env.NETREPLAY_CHECKOUT === '1') {
    const { checkoutRoutes } = await import('./routes/checkout.js');
    await app.register(checkoutRoutes);
    const { discoveryRoutes } = await import('./discovery/routes.js');
    await app.register(discoveryRoutes);
    const {incidentRoutes}=await import('./incidents/routes.js')
    await app.register(incidentRoutes)
  }
  await app.register(healthRoutes);
  await app.register(engineRoutes);
  await app.register(profileRoutes);
  await app.register(runRoutes);
  await app.register(reportRoutes);
  await app.register(minimizationRoutes);
  await app.register(benchmarkRoutes);
  await app.register(scenarioRoutes);
  await app.register(comparisonRoutes);

  return app;
}
