/**
 * NetReplay Fault Engine Registry (Step 9)
 *
 * Manages registered fault-injection engine backends (Toxiproxy, Linux tc-netem, etc.),
 * enforcing strict identifier validation, avoiding arbitrary code execution, and providing
 * lifecycle coordination.
 */

import {
  FaultEngine,
  EngineMetadata,
  EngineCapabilities,
  EngineHealthResult,
  EngineNotFoundError,
} from './types.js';

export interface EngineSummary {
  metadata: EngineMetadata;
  capabilities: EngineCapabilities;
  health: EngineHealthResult | null;
}

export class EngineRegistry {
  private engines = new Map<string, FaultEngine>();
  private defaultEngineId = 'toxiproxy';

  /**
   * Registers a fault engine backend.
   * Identifier must be alphanumeric + underscores/hyphens.
   */
  public register(engine: FaultEngine, allowOverride = false): void {
    const meta = engine.getMetadata();
    const id = meta.id.trim();

    if (!/^[a-z0-9_-]+$/.test(id)) {
      throw new Error(`Invalid engine ID '${id}'. Engine IDs must only contain lowercase alphanumeric characters, dashes, or underscores.`);
    }

    if (this.engines.has(id) && !allowOverride) {
      throw new Error(`Engine "${id}" is already registered. Set allowOverride to true to replace it.`);
    }

    this.engines.set(id, engine);
  }

  /**
   * Retrieves an engine by identifier.
   * Throws EngineNotFoundError if the engine is not registered.
   */
  public get(id: string): FaultEngine {
    const normalizedId = id.trim().toLowerCase();
    const engine = this.engines.get(normalizedId);

    if (!engine) {
      throw new EngineNotFoundError(normalizedId);
    }

    return engine;
  }

  /**
   * Checks whether an engine is registered.
   */
  public has(id: string): boolean {
    return this.engines.has(id.trim().toLowerCase());
  }

  /**
   * Returns all registered engine instances.
   */
  public list(): FaultEngine[] {
    return Array.from(this.engines.values());
  }

  /**
   * Returns list of registered engine IDs.
   */
  public listIds(): string[] {
    return Array.from(this.engines.keys());
  }

  /**
   * Returns the designated default engine.
   */
  public getDefault(): FaultEngine {
    const engine = this.engines.get(this.defaultEngineId);
    if (!engine) {
      const first = this.engines.values().next().value;
      if (!first) {
        throw new Error('No fault engines registered in NetReplay');
      }
      return first;
    }
    return engine;
  }

  /**
   * Sets the designated default engine.
   */
  public setDefault(id: string): void {
    const normalizedId = id.trim().toLowerCase();
    if (!this.engines.has(normalizedId)) {
      throw new EngineNotFoundError(normalizedId);
    }
    this.defaultEngineId = normalizedId;
  }

  /**
   * Retrieves summary metadata, capabilities, and live health across all registered engines.
   */
  public async getEngineSummaries(): Promise<EngineSummary[]> {
    const summaries: EngineSummary[] = [];

    for (const engine of this.engines.values()) {
      let health: EngineHealthResult | null = null;
      try {
        health = await engine.checkHealth();
      } catch (err: any) {
        const meta = engine.getMetadata();
        health = {
          engineId: meta.id,
          healthy: false,
          version: meta.version,
          message: err.message || 'Health check probe failed',
          timestamp: new Date().toISOString(),
        };
      }

      summaries.push({
        metadata: engine.getMetadata(),
        capabilities: engine.listCapabilities(),
        health,
      });
    }

    return summaries;
  }

  /**
   * Closes all registered engines safely.
   */
  public async closeAll(): Promise<void> {
    for (const engine of this.engines.values()) {
      try {
        await engine.close();
      } catch (err) {
        console.error(`[EngineRegistry] Error closing engine '${engine.getMetadata().id}':`);
      }
    }
  }

  /**
   * Cleans all active faults across all engines (e.g. during emergency shutdown).
   */
  public async clearAllFaults(): Promise<number> {
    let totalCleared = 0;
    for (const engine of this.engines.values()) {
      try {
        const count = await engine.clearAllFaults();
        totalCleared += (count || 0);
      } catch (err) {
        console.error(`[EngineRegistry] Error clearing faults on engine '${engine.getMetadata().id}':`);
      }
    }
    return totalCleared;
  }
}

export const engineRegistry = new EngineRegistry();
