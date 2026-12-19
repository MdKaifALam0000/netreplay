/**
 * NetReplay In-Memory Sliding-Window Rate Limiter Plugin (Step 16)
 *
 * Protects API against resource exhaustion, denial of service, and rapid automated abuse
 * on resource-intensive endpoints (runs, minimizations, benchmarks, comparisons).
 * Returns HTTP 429 with standard Retry-After and X-RateLimit headers.
 */

import fp from 'fastify-plugin';
import { FastifyPluginAsync, FastifyRequest, FastifyReply } from 'fastify';

export interface RateLimitOptions {
  windowMs?: number;
  maxRequests?: number;
  expensiveMaxRequests?: number;
  expensiveWindowMs?: number;
  skipLocalhost?: boolean;
}

interface ClientBucket {
  timestamps: number[];
  expensiveTimestamps: number[];
}

const rawRateLimitPlugin: FastifyPluginAsync<RateLimitOptions> = async (app, options = {}) => {
  const windowMs = options.windowMs || 60_000; // 1 minute
  const maxRequests = options.maxRequests || 300; // 300 requests/min for general API
  const expensiveWindowMs = options.expensiveWindowMs || 60_000;
  const expensiveMaxRequests = options.expensiveMaxRequests || 30; // 30 runs/min for expensive operations

  const buckets = new Map<string, ClientBucket>();

  // Periodic pruning of stale client buckets (every 2 minutes)
  const pruneInterval = setInterval(() => {
    const now = Date.now();
    for (const [ip, bucket] of buckets.entries()) {
      bucket.timestamps = bucket.timestamps.filter((t) => now - t < windowMs);
      bucket.expensiveTimestamps = bucket.expensiveTimestamps.filter((t) => now - t < expensiveWindowMs);
      if (bucket.timestamps.length === 0 && bucket.expensiveTimestamps.length === 0) {
        buckets.delete(ip);
      }
    }
  }, 120_000);
  pruneInterval.unref();

  app.addHook('onClose', (_instance, done) => {
    clearInterval(pruneInterval);
    done();
  });

  const isExpensiveRoute = (method: string, url: string): boolean => {
    if (method !== 'POST') return false;
    const cleanUrl = (url.split('?')[0] ?? '');
    return (
      cleanUrl === '/api/v1/checkout' ||
      (cleanUrl.startsWith('/api/v1/checkout/incidents') && !cleanUrl.endsWith('/cancel')) ||
      (cleanUrl.startsWith('/api/v1/checkout/discovery/') && !/\/(pause|cancel|estimate)$/.test(cleanUrl)) ||
      cleanUrl === '/api/v1/runs' ||
      cleanUrl.endsWith('/replay') ||
      cleanUrl.endsWith('/minimize') ||
      cleanUrl === '/api/v1/benchmarks/runs' ||
      cleanUrl === '/api/v1/comparisons' ||
      cleanUrl.endsWith('/diagnose')
    );
  };

  app.addHook('onRequest', async (req: FastifyRequest, reply: FastifyReply) => {
    // Determine client identifier
    const clientIp = req.ip || req.headers['x-forwarded-for']?.toString() || '127.0.0.1';
    const now = Date.now();

    let bucket = buckets.get(clientIp);
    if (!bucket) {
      bucket = { timestamps: [], expensiveTimestamps: [] };
      buckets.set(clientIp, bucket);
    }

    // 1. General API Rate Limit
    bucket.timestamps = bucket.timestamps.filter((t) => now - t < windowMs);
    if (bucket.timestamps.length >= maxRequests) {
      const oldest = bucket.timestamps[0] || now;
      const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
      reply.header('Retry-After', retryAfterSeconds);
      reply.header('X-RateLimit-Limit', maxRequests);
      reply.header('X-RateLimit-Remaining', 0);
      return reply.status(429).send({
        statusCode: 429,
        error: 'TOO_MANY_REQUESTS',
        message: `Too many requests from IP '${clientIp}'. Please retry in ${retryAfterSeconds} seconds.`,
      });
    }

    // 2. Expensive Operations Rate Limit
    const expensive = isExpensiveRoute(req.method, req.url);
    if (expensive) {
      bucket.expensiveTimestamps = bucket.expensiveTimestamps.filter((t) => now - t < expensiveWindowMs);
      if (bucket.expensiveTimestamps.length >= expensiveMaxRequests) {
        const oldest = bucket.expensiveTimestamps[0] || now;
        const retryAfterSeconds = Math.max(1, Math.ceil((expensiveWindowMs - (now - oldest)) / 1000));
        reply.header('Retry-After', retryAfterSeconds);
        reply.header('X-RateLimit-Limit', expensiveMaxRequests);
        reply.header('X-RateLimit-Remaining', 0);
        return reply.status(429).send({
          statusCode: 429,
          error: 'TOO_MANY_REQUESTS',
          message: `Rate limit exceeded for resource-intensive experiment operations. Please retry in ${retryAfterSeconds} seconds.`,
        });
      }
      bucket.expensiveTimestamps.push(now);
    }

    bucket.timestamps.push(now);
    reply.header('X-RateLimit-Limit', maxRequests);
    reply.header('X-RateLimit-Remaining', Math.max(0, maxRequests - bucket.timestamps.length));
  });
};

export const rateLimitPlugin = fp(rawRateLimitPlugin, {
  name: 'rate-limit',
  fastify: '5.x',
});
