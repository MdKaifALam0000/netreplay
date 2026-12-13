/**
 * NetReplay Pluggable Fault Engine Subsystem (Step 9)
 *
 * Exports unified engine interfaces, default registry, and engine implementations.
 */

import { engineRegistry } from './registry.js';
import { ToxiproxyFaultEngine } from './toxiproxy-engine.js';
import { TcNetemFaultEngine } from './tc-netem-engine.js';

// Initialize and register default engines
export const toxiproxyEngine = new ToxiproxyFaultEngine();
export const tcNetemEngine = new TcNetemFaultEngine();

engineRegistry.register(toxiproxyEngine);
engineRegistry.register(tcNetemEngine);
engineRegistry.setDefault('toxiproxy');

export * from './types.js';
export * from './registry.js';
export * from './toxiproxy-engine.js';
export * from './tc-netem-engine.js';
export * from './mock-engine.js';
