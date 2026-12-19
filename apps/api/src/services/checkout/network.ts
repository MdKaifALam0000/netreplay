import { ToxiproxyFaultEngine, engineRegistry, NormalizedFault } from '../../engines/index.js';
import { links, Fault } from './catalog.js';

export const gateway = 'http://gateway:3000';
export class Link extends ToxiproxyFaultEngine {
  constructor(
    readonly link: (typeof links)[number],
    private journal?: (name: string) => void,
  ) {
    super({
      proxyName: link.proxyId,
      controlUrl: 'http://links:8474',
      trafficUrl: 'http://links:' + link.listen.split(':')[1],
    });
  }
  protected override allocateName() {
    const name = super.allocateName();
    this.journal?.(name);
    return name;
  }
  override async ensureProxyReady() {
    const { upstream, listen, proxyId: name } = this.link;
    const p = await this.adapter.getProxy(name);
    if (!p) return this.adapter.ensureProxy({ upstream, listen, name, enabled: true });
    if (
      p.upstream !== upstream ||
      ![listen, listen.replace('0.0.0.0', '[::]')].includes(p.listen) ||
      !p.enabled
    )
      throw Error('Unexpected proxy mapping');
    return p;
  }
  async recover(names: string[]) {
    const p = await this.ensureProxyReady();
    if (p.toxics.some((t: { name: string }) => names.includes(t.name))) {
      await this.adapter.clearFaults(this.proxyName, new Set(names));
      const remaining = await this.ensureProxyReady();
      if (remaining.toxics.some((t: { name: string }) => names.includes(t.name)))
        throw Error('Cleanup incomplete');
    }
  }
}

export function normalized(f: Fault): NormalizedFault {
  const stream = f.stream;
  const rule: NormalizedFault =
    f.type === 'latency'
      ? { type: f.type, latencyMs: f.ms!, stream }
      : f.type === 'timeout'
        ? { type: f.type, timeoutMs: f.ms!, stream }
        : { type: 'reset', stream };
  if (!engineRegistry.get('toxiproxy').validateFault(rule).valid) throw Error('Unsupported fault');
  return rule;
}

export async function topology() {
  const services = await Promise.all(
    ['gateway', ...links.map((l) => l.destination)].map(async (name) => {
      const healthy = await fetch('http://' + name + ':3000/health', {
        signal: AbortSignal.timeout(1500),
        redirect: 'error',
      }).then(
        (r) => r.ok,
        () => false,
      );
      return { name, healthy };
    }),
  );
  const connections = await Promise.all(
    links.map(async (link) => {
      const engine = new Link(link);
      const p = await engine.ensureProxyReady();
      return { ...link, enabled: p.enabled, active: p.toxics.map((t: { type: string }) => t.type) };
    }),
  );
  const health = await new Link(links[0]!).checkHealth();
  return {
    services,
    connections,
    engineVersion: health.version,
    healthy: health.healthy && services.every((s) => s.healthy),
  };
}
