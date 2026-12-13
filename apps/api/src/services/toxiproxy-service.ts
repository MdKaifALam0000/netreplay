/**
 * NetReplay Toxiproxy Adapter Service Wrapper (Step 9 Compatible)
 *
 * Provides backwards-compatible bridge to ToxiproxyFaultEngine, ensuring existing
 * services and tests continue operating without regressions.
 */

import { toxiproxyEngine, ToxiproxyFaultEngine } from '../engines/index.js';

export interface ToxiproxyHealth {
  id: string;
  name: string;
  version: string;
  healthy: boolean;
  controlUrl: string;
  proxyName: string;
  trafficUrl: string;
}

export interface EngineInfo {
  id: string;
  name: string;
  configured: boolean;
  healthy: boolean;
  description: string;
}

export class ToxiproxyService {
  private engine: ToxiproxyFaultEngine;

  constructor(engine?: ToxiproxyFaultEngine) {
    this.engine = engine || toxiproxyEngine;
  }

  public get controlUrl(): string {
    return this.engine.controlUrl;
  }

  public get proxyName(): string {
    return this.engine.proxyName;
  }

  public get trafficUrl(): string {
    return this.engine.trafficUrl;
  }

  async getEngineInfo(): Promise<EngineInfo> {
    const meta = this.engine.getMetadata();
    const health = await this.engine.checkHealth();
    return {
      id: meta.id,
      name: meta.name,
      configured: true,
      healthy: health.healthy,
      description: meta.description,
    };
  }

  async getHealth(): Promise<ToxiproxyHealth> {
    const health = await this.engine.checkHealth();
    return {
      id: 'toxiproxy',
      name: 'Shopify Toxiproxy',
      version: health.version,
      healthy: health.healthy,
      controlUrl: this.engine.controlUrl,
      proxyName: this.engine.proxyName,
      trafficUrl: this.engine.trafficUrl,
    };
  }

  async ensureProxyReady(): Promise<any> {
    return await this.engine.ensureProxyReady();
  }

  async applyFault(fault: any): Promise<any> {
    return await this.engine.applyFault(fault);
  }

  async removeFault(faultName: string): Promise<boolean> {
    return await this.engine.removeFault(faultName);
  }

  async clearFaults(): Promise<number> {
    return await this.engine.clearAllFaults();
  }

  async withFault<T>(fault: any, callback: () => Promise<T>): Promise<T> {
    const applied = await this.applyFault(fault);
    try {
      return await callback();
    } finally {
      await this.removeFault(applied.name);
    }
  }
}

export const toxiproxyService = new ToxiproxyService();
