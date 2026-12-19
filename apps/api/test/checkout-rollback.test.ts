import { expect, it, vi } from 'vitest';
import { request, resolve } from '../src/services/checkout/catalog.js';
import { load, run } from '../src/services/checkout/runner.js';

const { files, removed } = vi.hoisted(() => ({
  files: new Map<string, string>(),
  removed: [] as string[],
}));

vi.mock('node:fs', async (original) => ({
  ...await original<typeof import('node:fs')>(),
  existsSync: (key: string) => files.has(key),
  readFileSync: (key: string) => files.get(key),
  writeFileSync: (key: string, value: string) => files.set(key, value),
  renameSync: (src: string, dest: string) => files.set(dest, files.get(src)!),
}));
vi.mock('../src/services/checkout/network.js', () => ({
  topology: async () => ({ healthy: true, connections: [] }),
  normalized: (rule: unknown) => rule,
  gateway: 'unused',
  Link: class {
    constructor(public link: {id: string}, private journal: (name: string) => void) {}
    async applyFault() {
      this.journal('nr-' + this.link.id);
      if (this.link.id === 'order-to-inventory') throw Error('Simulated lost control response');
    }
    async clearAllFaults() { removed.push(this.link.id); }
  },
}));
vi.mock('../src/services/minimizer.js', () => ({minimizerEngine: {}}));

it('rolls back the applied and ambiguous links when a compound installation fails', async () => {
  vi.stubGlobal('fetch', async () => { throw Error('No gateway in unit tests'); });
  try {
    await run('test', resolve(request.parse({scenario:'compound'})), new AbortController().signal);
    const report = load('test.json');
    expect(report.status).toBe('failed');
    expect(report.trials[0].cleanup).toBe(true);
    expect(removed).toEqual(['order-to-payment', 'order-to-inventory']);
    expect(report.trials[0].events.map((e:{event:string})=>e.event)).toEqual([
      'applied', 'apply failed', 'removed', 'removed',
    ]);
    expect(load('journal')).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});
