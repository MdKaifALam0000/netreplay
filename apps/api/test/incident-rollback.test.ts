import { it, expect, vi } from 'vitest';
import { request, resolve } from '../src/services/checkout/catalog.js';
import { run, load } from '../src/services/checkout/runner.js';
const mock = vi.hoisted(() => ({
  files: new Map<string, string>(),
  removed: [] as string[],
  fail: false,
  cancel: false,
  controller: new AbortController(),
}));
vi.mock('node:fs', async (original) => ({
  ...(await original<typeof import('node:fs')>()),
  existsSync: (path: string) => mock.files.has(path),
  readFileSync: (path: string) => mock.files.get(path),
  writeFileSync: (path: string, data: string) => mock.files.set(path, data),
  renameSync: (a: string, b: string) => mock.files.set(b, mock.files.get(a)!),
}));
vi.mock('../src/services/checkout/network.js', () => ({
  topology: async () => ({ healthy: true, connections: [] }),
  normalized: (x: unknown) => x,
  Link: class {
    constructor(
      public link: { id: string },
      private own: (name: string) => void,
    ) {}
    async applyFault() {
      this.own('owned');
      if (mock.cancel) mock.controller.abort();
      if (this.link.id === 'order-to-inventory') throw Error('second apply');
    }
    async clearAllFaults() {
      mock.removed.push(this.link.id);
      if (mock.fail) throw Error('cleanup');
    }
  },
}));
it.each(['cancel', 'partial failure', 'cleanup failure'])(
  'rolls back temporal changes on %s',
  async (kind) => {
    mock.files.clear();
    mock.removed = [];
    mock.controller = new AbortController();
    mock.cancel = kind === 'cancel';
    mock.fail = kind === 'cleanup failure';
    const windows = ['order-to-payment', 'order-to-inventory'].map((connection) => ({
      connection,
      at: 0,
      until: 1200,
    }));
    const spec = resolve(
      request.parse({
        scenario: 'baseline',
        faults: windows.map(({ connection }) => ({ connection, type: 'reset' })),
      }),
    );
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('no network')));
    try {
      await run('isolated', spec, mock.controller.signal, windows);
      expect(load('isolated.json').status).toBe(mock.cancel ? 'cancelled' : 'failed');
      expect(mock.removed).toEqual(mock.cancel ? ['order-to-payment'] : windows.map((w) => w.connection));
      expect(!!load('journal')).toBe(mock.fail);
      expect(load('isolated.json').trials[0].cleanup).toBe(!mock.fail);
    } finally {
      vi.unstubAllGlobals();
    }
  },
);
