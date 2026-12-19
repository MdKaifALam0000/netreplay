/**
 * NetReplay API Server Entrypoint
 *
 * Bootstraps Fastify server on configured host and port, registers graceful
 * shutdown hooks to disconnect database and clean up active faults.
 */

import { buildApp } from './app.js';
import { config } from './config.js';
import { disconnectDb } from './services/db.js';
import { engineRegistry } from './engines/index.js';
import { recoveryService } from './services/recovery-service.js';

async function start() {
  const app = await buildApp();

  // Run safe crash recovery sweep to clear any stale toxics and recover interrupted runs
  await recoveryService.performStartupRecovery();

  try {
    const address = await app.listen({
      port: config.port,
      host: config.host,
    });
    console.log(`\n============================================================`);
    console.log(`  🚀 NetReplay API Service listening on ${address}`);
    console.log(`  📖 Swagger Documentation: ${address}/docs`);
    console.log(`  🩺 Health Endpoint: ${address}/health`);
    console.log(`============================================================\n`);
  } catch (err) {
    app.log.error('API startup failed');
    process.exit(1);
  }

  // Graceful shutdown with bounded 5-second timeout
  const shutdown = async (signal: string) => {
    console.log(`\n[API] Received ${signal}. Shutting down gracefully...`);
    const forceExitTimer = setTimeout(() => {
      console.error('[API] Graceful shutdown deadline exceeded (5s). Forcing termination.');
      process.exit(1);
    }, 5000);
    forceExitTimer.unref();

    try {
      await app.close();
      // Ensure any lingering faults across all registered engines are cleared
      await engineRegistry.clearAllFaults().catch(() => {});
      await engineRegistry.closeAll().catch(() => {});
      await disconnectDb().catch(() => {});
      console.log('[API] Shutdown complete.');
      process.exit(0);
    } catch (err) {
      console.error('[API] Error during shutdown:');
      process.exit(1);
    }
  };

  // Windows has no POSIX SIGTERM delivery for child processes. Support
  // the same shutdown path over a private parent/child IPC channel.
  if (process.send) process.on('message', message => {
    if (message === 'shutdown') void shutdown('IPC');
  });
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

start();
