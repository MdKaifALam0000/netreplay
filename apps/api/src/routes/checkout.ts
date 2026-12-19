import { randomUUID } from 'node:crypto';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ApiError } from '../errors/api-error.js';
import { experimentRunner } from '../services/experiment-runner.js';
import { benchmarkRunner } from '../services/benchmark-runner.js';
import { minimizerEngine } from '../services/minimizer.js';
import { catalog, request, resolve } from '../services/checkout/catalog.js';
import { topology } from '../services/checkout/network.js';
import { initialize, load, recent, run } from '../services/checkout/runner.js';

export const checkoutRoutes: FastifyPluginAsyncZod = async (app) => {
  const base = '/api/v1/checkout';
  const tags = ['Distributed checkout'];
  const params = z.object({ id: z.string().regex(/^\d{13}-[a-f0-9-]{36}$/) });
  await initialize();
  let active: { id: string; token: string; done: Promise<void> } | undefined;
  app.addHook('onClose', async () => {
    if (active) {
      experimentRunner.cancel(active.id);
      await active.done;
    }
  });
  app.get(
    base,
    { schema: { tags, summary: 'Inspect checkout links, scenarios and recent trial groups' } },
    async () => ({
      ...(await topology()),
      catalog,
      recent: recent(),
    }),
  );
  app.post(
    base,
    {
      schema: {
        tags,
        body: request.extend({ token: z.string().uuid().optional() }),
        summary: 'Start a bounded checkout run, comparison or minimization',
        response: { 202: z.object({ id: z.string() }) },
      },
    },
    async (req, res) => {
      if (
        (await import('../discovery/routes.js')).discovering() ||
        active ||
        experimentRunner.isBusy() ||
        benchmarkRunner.isBusy() ||
        minimizerEngine.isBusy() ||
        load('journal')
      )
        throw new ApiError(409, 'BUSY', 'Runner busy or cleanup pending');
      const id = Date.now() + '-' + randomUUID(),
        token = req.body.token ?? randomUUID();
      const spec = resolve(
        request.parse(Object.fromEntries(Object.entries(req.body).filter(([key]) => key !== 'token'))),
      );
      const done = experimentRunner
        .withCheckout(id, (signal) => run(id, spec, signal))
        .catch(() => app.log.error('Checkout persistence failure'))
        .finally(() => {
          active = undefined;
        });
      active = { id, token, done };
      return res.header('cache-control', 'no-store').status(202).send({ id });
    },
  );
  app.get(
    base + '/:id',
    { schema: { tags, params, summary: 'Read checkout evidence, invariants and trace spans' } },
    async (req) => {
      const job = load(req.params.id + '.json');
      if (!job) throw new ApiError(404, 'NOT_FOUND', 'Unknown checkout');
      return job;
    },
  );
  app.post(
    base + '/:id/cancel',
    {
      schema: {
        tags,
        params,
        body: z.object({ token: z.string().uuid() }).strict(),
        summary: 'Cancel with the creation token',
      },
    },
    async (req) => {
      if (!active || active.id !== req.params.id || active.token !== req.body.token)
        throw new ApiError(403, 'FORBIDDEN', 'Invalid owner or inactive checkout');
      return { accepted: experimentRunner.cancel(active.id) };
    },
  );
};
