import type { CliCommandContext } from '../types.js';
import { EXIT_CODES, type ExitCode } from '../exit-codes.js';

interface DoctorCheckResult {
  name: string;
  status: 'PASS' | 'WARN' | 'FAIL';
  description: string;
  action?: string;
}

export async function handleDoctorCommand(
  _args: string[],
  ctx: CliCommandContext
): Promise<ExitCode> {
  const checks: DoctorCheckResult[] = [];
  let hasCriticalFailure = false;

  // 1. Check CLI Environment & Node Runtime
  const nodeVersion = process.version;
  const majorVersion = parseInt(nodeVersion.replace(/^v/, '').split('.')[0] || '0', 10);
  if (majorVersion >= 20) {
    checks.push({
      name: 'CLI Runtime',
      status: 'PASS',
      description: `Node.js ${nodeVersion} (${process.platform} ${process.arch})`,
    });
  } else {
    hasCriticalFailure = true;
    checks.push({
      name: 'CLI Runtime',
      status: 'FAIL',
      description: `Node.js ${nodeVersion} is unsupported. NetReplay requires Node >= 20.0.0.`,
      action: 'Upgrade Node.js to >= 20.0.0 LTS.',
    });
  }

  // 2. Check API Reachability
  let apiHealth: any = null;
  try {
    apiHealth = await ctx.client.getHealth();
    checks.push({
      name: 'REST API',
      status: 'PASS',
      description: `Reachable at ${ctx.client.getBaseUrl()} (Status: ${apiHealth.status || 'ok'})`,
    });
  } catch (err: any) {
    hasCriticalFailure = true;
    checks.push({
      name: 'REST API',
      status: 'FAIL',
      description: `Unreachable at ${ctx.client.getBaseUrl()} (${err.message})`,
      action: 'Start backend service via: npm run dev:api (or docker compose up)',
    });
  }

  // 3. Check Database Readiness (via API)
  if (apiHealth) {
    if (apiHealth.database === 'connected') {
      checks.push({
        name: 'Database',
        status: 'PASS',
        description: 'SQLite database connected and responsive',
      });
    } else {
      hasCriticalFailure = true;
      checks.push({
        name: 'Database',
        status: 'FAIL',
        description: `Database status: ${apiHealth.database || 'disconnected'}`,
        action: 'Run: npm run prisma:migrate',
      });
    }
  } else {
    checks.push({
      name: 'Database',
      status: 'FAIL',
      description: 'Cannot verify database readiness because REST API is unreachable',
      action: 'Start API service first.',
    });
  }

  // 4. Check Pluggable Fault Engine (Shopify Toxiproxy & Linux tc-netem)
  if (apiHealth) {
    try {
      const enginesRes = await ctx.client.getEngines();
      const toxiproxy = enginesRes.engines?.find((e: any) => e.id === 'toxiproxy');
      if (toxiproxy && toxiproxy.healthy) {
        checks.push({
          name: 'Toxiproxy Engine',
          status: 'PASS',
          description: `Shopify Toxiproxy v${toxiproxy.version || '2.12.0'} operational`,
        });
      } else {
        hasCriticalFailure = true;
        checks.push({
          name: 'Toxiproxy Engine',
          status: 'FAIL',
          description: toxiproxy?.healthMessage || 'Toxiproxy control API is not responding on :8474',
          action: 'Run: docker compose up -d toxiproxy (or npm run check:setup)',
        });
      }

      // Linux tc-netem
      const tcNetem = enginesRes.engines?.find((e: any) => e.id === 'tc_netem');
      if (tcNetem) {
        if (tcNetem.healthy) {
          checks.push({
            name: 'Linux tc-netem',
            status: 'PASS',
            description: 'Kernel network namespace emulation enabled',
          });
        } else {
          checks.push({
            name: 'Linux tc-netem',
            status: 'WARN',
            description: tcNetem.healthMessage || 'Disabled (non-Linux platform or opt-in variable unset)',
            action: 'Optional. Set NETREPLAY_ENABLE_TC_NETEM=true on Linux with CAP_NET_ADMIN.',
          });
        }
      }
    } catch (err: any) {
      checks.push({
        name: 'Fault Engine',
        status: 'WARN',
        description: `Could not retrieve engine list: ${err.message}`,
      });
    }
  }

  // 5. Check Test Target Server (:3000)
  try {
    const targetUrl = process.env.TEST_TARGET_URL || 'http://127.0.0.1:3000/health';
    const targetRes = await fetch(targetUrl, { signal: AbortSignal.timeout(3000) });
    if (targetRes.ok) {
      checks.push({
        name: 'Test Target',
        status: 'PASS',
        description: `Responding on ${targetUrl}`,
      });
    } else {
      checks.push({
        name: 'Test Target',
        status: 'WARN',
        description: `Target returned HTTP ${targetRes.status}`,
        action: 'Check test target container logs.',
      });
    }
  } catch (err: any) {
    checks.push({
      name: 'Test Target',
      status: 'WARN',
      description: `Unreachable at :3000 (${err.message})`,
      action: 'Start test-target via: docker compose up -d test-target',
    });
  }

  const overallStatus = hasCriticalFailure ? 'UNAVAILABLE' : 'READY';

  if (ctx.options.json) {
    ctx.output.json({
      status: overallStatus,
      apiUrl: ctx.client.getBaseUrl(),
      checks,
      timestamp: new Date().toISOString(),
    });
    return hasCriticalFailure ? EXIT_CODES.DEPENDENCY_UNAVAILABLE : EXIT_CODES.SUCCESS;
  }

  ctx.output.info(ctx.output.bold('\nNetReplay Doctor — Environment Diagnostics\n'));

  const rows = checks.map((c) => {
    let coloredStatus: string = c.status;
    if (c.status === 'PASS') coloredStatus = ctx.output.green('PASS');
    else if (c.status === 'WARN') coloredStatus = ctx.output.yellow('WARN');
    else coloredStatus = ctx.output.red('FAIL');

    let desc = c.description;
    if (c.action) {
      desc += ` -> ${ctx.output.dim(c.action)}`;
    }
    return [c.name, coloredStatus, desc];
  });

  ctx.output.table(['Component', 'Status', 'Diagnostic Details'], rows);

  if (hasCriticalFailure) {
    ctx.output.error(`Overall Status: ${overallStatus} — One or more critical dependencies failed.`);
    return EXIT_CODES.DEPENDENCY_UNAVAILABLE;
  }

  ctx.output.success(`Overall Status: ${overallStatus} — System is fully functional.\n`);
  return EXIT_CODES.SUCCESS;
}
