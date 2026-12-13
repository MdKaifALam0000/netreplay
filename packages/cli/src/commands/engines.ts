import type { CliCommandContext } from '../types.js';
import { EXIT_CODES, type ExitCode } from '../exit-codes.js';

export async function handleEnginesCommand(
  args: string[],
  ctx: CliCommandContext
): Promise<ExitCode> {
  const subAction = args[0] || 'list';

  if (subAction === 'list') {
    const res = await ctx.client.getEngines();
    if (ctx.options.json) {
      ctx.output.json(res);
      return EXIT_CODES.SUCCESS;
    }

    ctx.output.info(ctx.output.bold('\nRegistered Fault Injection Engines:\n'));
    const rows = (res.engines || []).map((e: any) => [
      e.id,
      e.name,
      e.version || 'unknown',
      e.healthy ? ctx.output.green('healthy') : ctx.output.yellow('unavailable'),
      e.type,
      e.capabilities?.supportedFaultTypes || '-',
    ]);

    ctx.output.table(['Engine ID', 'Name', 'Version', 'Status', 'Type', 'Supported Faults'], rows);
    return EXIT_CODES.SUCCESS;
  }

  if (subAction === 'status') {
    const engineId = args[1] || 'toxiproxy';
    const res = await ctx.client.getEngineStatus(engineId);

    if (ctx.options.json) {
      ctx.output.json(res);
      return EXIT_CODES.SUCCESS;
    }

    ctx.output.info(ctx.output.bold(`\nEngine Status: ${res.name} (${res.id})\n`));
    ctx.output.info(`- Status:       ${res.healthy ? ctx.output.green('HEALTHY') : ctx.output.red('UNHEALTHY')}`);
    ctx.output.info(`- Version:      ${res.version}`);
    ctx.output.info(`- Type:         ${res.type}`);
    ctx.output.info(`- Description:  ${res.description}`);
    ctx.output.info(`- Health Note:  ${res.healthMessage || 'Operational'}`);
    ctx.output.info(`- Supported:    ${res.capabilities?.supportedFaultTypes || '-'}`);
    ctx.output.info(`- Streams:      ${res.capabilities?.supportedStreams || '-'}`);
    if (res.capabilities?.parameterLimits) {
      ctx.output.info(`- Limits:       ${JSON.stringify(res.capabilities.parameterLimits)}`);
    }
    ctx.output.info('');
    return EXIT_CODES.SUCCESS;
  }

  ctx.output.error(`Unknown engines action '${subAction}'. Expected 'list' or 'status'.`);
  return EXIT_CODES.INVALID_ARGUMENTS;
}
