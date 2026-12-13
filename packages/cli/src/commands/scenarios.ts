import * as fs from 'node:fs';
import * as path from 'node:path';
import type { CliCommandContext } from '../types.js';
import { EXIT_CODES, type ExitCode } from '../exit-codes.js';

export async function handleScenariosCommand(
  args: string[],
  ctx: CliCommandContext
): Promise<ExitCode> {
  const subAction = args[0] || 'list';

  // --- 1. List Scenarios ---
  if (subAction === 'list' || subAction.startsWith('-')) {
    let category: string | undefined;
    let tag: string | undefined;
    let engine: string | undefined;

    const parseArgs = subAction === 'list' ? args.slice(1) : args;
    for (let i = 0; i < parseArgs.length; i++) {
      const a = parseArgs[i]!;
      if (a === '--category' || a === '-c') {
        category = parseArgs[i + 1];
        i++;
      } else if (a === '--tag' || a === '-t') {
        tag = parseArgs[i + 1];
        i++;
      } else if (a === '--engine' || a === '-e') {
        engine = parseArgs[i + 1];
        i++;
      }
    }

    const res = await ctx.client.listScenarios({ category, tag, engine });
    const scenarios: any[] = Array.isArray(res) ? res : (res.scenarios || []);

    if (ctx.options.json) {
      ctx.output.json(res);
      return EXIT_CODES.SUCCESS;
    }

    ctx.output.info(
      ctx.output.bold(`\nReusable Network Failure Scenarios (${scenarios.length} available):\n`)
    );

    const rows = scenarios.map((s: any) => {
      const faultsDesc = Array.isArray(s.faults) && s.faults.length > 0
        ? s.faults.map((f: any) => `${f.type}${f.latencyMs ? ` (+${f.latencyMs}ms)` : ''}${f.rateKbps ? ` (${f.rateKbps}k)` : ''}`).join(', ')
        : 'none (baseline)';

      const statusBadge = s.isAvailable
        ? ctx.output.green('READY')
        : ctx.output.yellow(s.engineStatus?.toUpperCase() || 'UNAVAILABLE');

      return [
        s.id,
        s.name,
        s.category,
        s.engine || 'toxiproxy',
        statusBadge,
        faultsDesc,
      ];
    });

    ctx.output.table(['Scenario ID', 'Name', 'Category', 'Engine', 'Status', 'Configured Faults'], rows);
    ctx.output.info(`\nTo inspect scenario details: netreplay scenarios get <scenario-id>`);
    ctx.output.info(`To run scenario directly:     netreplay scenarios run <scenario-id>\n`);
    return EXIT_CODES.SUCCESS;
  }

  // --- 2. Get Scenario Details ---
  if (subAction === 'get') {
    const id = args[1];
    if (!id || id.startsWith('-')) {
      ctx.output.error('Scenario ID is required. Usage: netreplay scenarios get <scenario-id>');
      return EXIT_CODES.INVALID_ARGUMENTS;
    }

    const scenario = await ctx.client.getScenario(id);
    if (ctx.options.json) {
      ctx.output.json(scenario);
      return EXIT_CODES.SUCCESS;
    }

    ctx.output.info(ctx.output.bold(`\nFailure Scenario: ${scenario.name} (${scenario.id})\n`));
    ctx.output.info(`- Category:       ${scenario.category}`);
    ctx.output.info(`- Schema Version: v${scenario.version}`);
    ctx.output.info(`- Target:         ${scenario.target?.method || 'GET'} ${scenario.target?.path || '/'}`);
    ctx.output.info(`- Engine:         ${scenario.engine} (${scenario.isAvailable ? ctx.output.green('READY') : ctx.output.red('UNAVAILABLE')})`);
    ctx.output.info(`- Default Trials: ${scenario.requestCount} requests (timeout: ${scenario.requestTimeoutMs}ms)`);
    ctx.output.info(`- Description:    ${scenario.description}`);
    ctx.output.info(`- Expected:       ${scenario.expectedBehavior}`);
    ctx.output.info(`- Procedure:      ${scenario.suggestedProcedure}`);
    ctx.output.info(`- Faults:         ${JSON.stringify(scenario.faults, null, 2)}`);

    if (scenario.editableParameters && Object.keys(scenario.editableParameters).length > 0) {
      ctx.output.info(`\nEditable Parameters & Bounds:`);
      for (const [key, spec] of Object.entries<any>(scenario.editableParameters)) {
        ctx.output.info(`  • ${ctx.output.bold(key)}: default ${spec.default}${spec.unit ? spec.unit : ''} (min: ${spec.min ?? '-'}, max: ${spec.max ?? '-'}) - ${spec.description}`);
      }
    }

    ctx.output.info('');
    return EXIT_CODES.SUCCESS;
  }

  // --- 3. Validate Parameter Overrides ---
  if (subAction === 'validate') {
    const id = args[1];
    if (!id || id.startsWith('-')) {
      ctx.output.error('Scenario ID is required. Usage: netreplay scenarios validate <scenario-id> [--file <path>]');
      return EXIT_CODES.INVALID_ARGUMENTS;
    }

    let overrides: any = undefined;
    for (let i = 2; i < args.length; i++) {
      if (args[i] === '--file' || args[i] === '-f') {
        const filePath = args[i + 1];
        if (!filePath) {
          ctx.output.error('Missing path for --file flag');
          return EXIT_CODES.INVALID_ARGUMENTS;
        }
        const resolved = path.resolve(process.cwd(), filePath);
        if (!fs.existsSync(resolved)) {
          ctx.output.error(`Override file not found: ${resolved}`);
          return EXIT_CODES.INVALID_ARGUMENTS;
        }
        try {
          overrides = JSON.parse(fs.readFileSync(resolved, 'utf-8'));
        } catch (err: any) {
          ctx.output.error(`Failed to parse override JSON file: ${err.message}`);
          return EXIT_CODES.INVALID_ARGUMENTS;
        }
        i++;
      }
    }

    const validation = await ctx.client.validateScenario(id, overrides);

    if (ctx.options.json) {
      ctx.output.json(validation);
      return validation.valid ? EXIT_CODES.SUCCESS : EXIT_CODES.INVALID_ARGUMENTS;
    }

    if (validation.valid) {
      ctx.output.success(`Scenario '${id}' configuration is VALID and ready for execution.`);
      if (validation.resolvedConfig) {
        ctx.output.info(ctx.output.bold('\nResolved Configuration Snapshot:'));
        ctx.output.info(`- Profile Name:   ${validation.resolvedConfig.profileName}`);
        ctx.output.info(`- Target:         ${validation.resolvedConfig.target.method} ${validation.resolvedConfig.target.path}`);
        ctx.output.info(`- Request Count:  ${validation.resolvedConfig.requestCount}`);
        ctx.output.info(`- Timeout:        ${validation.resolvedConfig.requestTimeoutMs}ms`);
        ctx.output.info(`- Faults:         ${JSON.stringify(validation.resolvedConfig.faults, null, 2)}\n`);
      }
      return EXIT_CODES.SUCCESS;
    }

    ctx.output.error(`Scenario '${id}' validation FAILED:`);
    for (const err of validation.errors || []) {
      ctx.output.error(`  ✖ ${err}`);
    }
    return EXIT_CODES.INVALID_ARGUMENTS;
  }

  // --- 4. Run Scenario ---
  if (subAction === 'run') {
    const id = args[1];
    if (!id || id.startsWith('-')) {
      ctx.output.error('Scenario ID is required. Usage: netreplay scenarios run <scenario-id> [--file <path>] [--no-wait]');
      return EXIT_CODES.INVALID_ARGUMENTS;
    }

    let overrides: any = undefined;
    let noWait = false;

    for (let i = 2; i < args.length; i++) {
      if (args[i] === '--file' || args[i] === '-f') {
        const filePath = args[i + 1];
        if (!filePath) {
          ctx.output.error('Missing path for --file flag');
          return EXIT_CODES.INVALID_ARGUMENTS;
        }
        const resolved = path.resolve(process.cwd(), filePath);
        if (!fs.existsSync(resolved)) {
          ctx.output.error(`Override file not found: ${resolved}`);
          return EXIT_CODES.INVALID_ARGUMENTS;
        }
        try {
          overrides = JSON.parse(fs.readFileSync(resolved, 'utf-8'));
        } catch (err: any) {
          ctx.output.error(`Failed to parse override JSON file: ${err.message}`);
          return EXIT_CODES.INVALID_ARGUMENTS;
        }
        i++;
      } else if (args[i] === '--no-wait') {
        noWait = true;
      }
    }

    ctx.output.debug(`Executing scenario '${id}'...`);
    const initialRun = await ctx.client.executeScenario(id, overrides);

    if (ctx.options.json && noWait) {
      ctx.output.json(initialRun);
      return EXIT_CODES.SUCCESS;
    }

    ctx.output.info(
      `${ctx.output.bold('Scenario Run Started:')} ID ${ctx.output.cyan(initialRun.id)} (Status: ${initialRun.status})`
    );

    if (noWait) {
      ctx.output.info(`To check progress later: netreplay runs get ${initialRun.id}`);
      return EXIT_CODES.SUCCESS;
    }

    // Follow to completion
    ctx.output.info(ctx.output.dim('Waiting for scenario experiment to complete... (Press Ctrl+C to stop following)'));

    let isInterrupted = false;
    const onSigInt = () => {
      isInterrupted = true;
      process.stderr.write('\n');
      ctx.output.warn(
        `Interrupted. Experiment is still executing on server with ID '${initialRun.id}'.`
      );
      ctx.output.info(
        `To inspect status: netreplay runs get ${initialRun.id}\nTo cancel run:    netreplay runs cancel ${initialRun.id}`
      );
    };

    process.once('SIGINT', onSigInt);

    try {
      let currentRun = initialRun;
      const pollIntervalMs = 400;

      while (!isInterrupted) {
        await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
        if (isInterrupted) break;

        currentRun = await ctx.client.getRun(initialRun.id);

        if (['completed', 'failed', 'cancelled'].includes(currentRun.status)) {
          break;
        }
      }

      process.removeListener('SIGINT', onSigInt);

      if (isInterrupted) {
        return EXIT_CODES.INTERRUPTED;
      }

      if (ctx.options.json) {
        ctx.output.json(currentRun);
        return currentRun.status === 'completed'
          ? EXIT_CODES.SUCCESS
          : EXIT_CODES.OPERATION_FAILED;
      }

      ctx.output.info(
        `\n${ctx.output.bold('Scenario Experiment Finished:')} ${currentRun.id}`
      );
      ctx.output.info(`- Status:         ${currentRun.status.toUpperCase()}`);

      if (currentRun.summary) {
        const s = currentRun.summary;
        ctx.output.info(`- Total Requests: ${s.totalRequests}`);
        ctx.output.info(`- Success Count:  ${s.successCount}`);
        ctx.output.info(`- Failure Count:  ${s.failureCount}`);
        ctx.output.info(`- Timeout Count:  ${s.timeoutCount}`);
        ctx.output.info(`- Median Latency: ${s.medianLatencyMs.toFixed(1)}ms`);
        ctx.output.info(`- Min / Max:      ${s.minLatencyMs.toFixed(1)}ms / ${s.maxLatencyMs.toFixed(1)}ms`);
      }

      if (currentRun.status === 'failed') {
        ctx.output.error(`Experiment failed: ${currentRun.errorMessage || currentRun.errorCode || 'Unknown failure'}`);
        return EXIT_CODES.OPERATION_FAILED;
      }

      ctx.output.info(`\nTo diagnose results: netreplay runs diagnose ${currentRun.id}`);
      ctx.output.info(`To export report:     netreplay runs report ${currentRun.id} --format markdown\n`);
      return EXIT_CODES.SUCCESS;
    } finally {
      process.removeListener('SIGINT', onSigInt);
    }
  }

  ctx.output.error(`Unknown scenarios action: '${subAction}'. Available actions: list, get, validate, run`);
  return EXIT_CODES.INVALID_ARGUMENTS;
}
