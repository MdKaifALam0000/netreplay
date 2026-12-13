import * as fs from 'node:fs';
import * as path from 'node:path';
import { EXIT_CODES, type ExitCode } from '../exit-codes.js';
import type { CliCommandContext } from '../types.js';
import { loadCiConfigFile, generateDefaultCiConfig } from '../ci/config.js';
import { runCiSuite } from '../ci/runner.js';

export function printCiHelp(ctx: CliCommandContext): void {
  const b = (s: string) => ctx.output.bold(s);
  const c = (s: string) => ctx.output.cyan(s);
  const d = (s: string) => ctx.output.dim(s);

  ctx.output.info(`
${b('netreplay ci')} — CI/CD Pipeline Integration & Automated Failure Testing

${b('USAGE:')}
  netreplay ci <subcommand> [options]

${b('SUBCOMMANDS:')}
  ${c('run')}        Execute a validated network-failure CI suite against target
  ${c('validate')}   Validate a CI configuration file offline without running experiments
  ${c('init')}       Generate a starter 'netreplay-ci.json' configuration template

${b('RUN OPTIONS:')}
  ${c('--config, -c')} <path>     Path to CI configuration JSON (default: 'netreplay-ci.json')
  ${c('--target')} <url/path>     Override target URL or path
  ${c('--fail-fast')}             Abort on first blocking scenario failure
  ${c('--report-md')} <path>      Path to export Markdown execution report
  ${c('--report-json')} <path>    Path to export JSON execution report
  ${c('--baseline')} <run-id>     Explicit reference run ID for regression comparisons

${b('DETERMINISTIC EXIT CODES:')}
  ${c('0')} — SUCCESS: All required assertions and regression policies passed
  ${c('1')} — REGRESSION_DETECTED: One or more blocking scenarios failed assertions
  ${c('2')} — INVALID_CONFIG: Malformed configuration file or invalid arguments
  ${c('3')} — DEPENDENCY_UNAVAILABLE: NetReplay API, engine, or target is unreachable
  ${c('4')} — TIMEOUT: Total execution runtime exceeded deadline
  ${c('5')} — EXECUTION_ERROR: Infrastructure or test execution crashed
  ${c('6')} — CANCELLED: Process interrupted by SIGINT / SIGTERM

${b('EXAMPLES:')}
  ${d('# Execute default netreplay-ci.json suite')}
  netreplay ci run

  ${d('# Execute custom suite with custom report output')}
  netreplay ci run --config my-suite.json --report-md reports/ci.md

  ${d('# Validate configuration syntax without running experiments')}
  netreplay ci validate --config my-suite.json

  ${d('# Scaffold a starter netreplay-ci.json template')}
  netreplay ci init
`);
}

export async function handleCiCommand(
  args: string[],
  ctx: CliCommandContext
): Promise<ExitCode> {
  const subcommand = args[0]?.toLowerCase();
  const subArgs = args.slice(1);

  if (!subcommand || subcommand === '--help' || subcommand === '-h') {
    printCiHelp(ctx);
    return EXIT_CODES.SUCCESS;
  }

  switch (subcommand) {
    case 'init':
      return handleCiInit(subArgs, ctx);

    case 'validate':
      return handleCiValidate(subArgs, ctx);

    case 'run':
      return handleCiRun(subArgs, ctx);

    default:
      ctx.output.error(`Unknown subcommand 'ci ${subcommand}'. Run 'netreplay ci --help' for usage.`);
      return EXIT_CODES.INVALID_ARGUMENTS;
  }
}

function handleCiInit(args: string[], ctx: CliCommandContext): ExitCode {
  let outputPath = 'netreplay-ci.json';
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--output' || args[i] === '-o') {
      outputPath = args[i + 1] || outputPath;
      i++;
    }
  }

  const resolved = path.resolve(process.cwd(), outputPath);
  if (fs.existsSync(resolved)) {
    ctx.output.warn(`Configuration file already exists at '${resolved}'. Overwriting...`);
  }

  const template = generateDefaultCiConfig();
  fs.writeFileSync(resolved, JSON.stringify(template, null, 2), 'utf8');

  if (ctx.options.json) {
    ctx.output.json({ status: 'created', path: resolved, config: template });
  } else {
    ctx.output.success(`Scaffolded starter CI configuration: ${resolved}`);
    ctx.output.info(`Run 'netreplay ci validate' or 'netreplay ci run' to execute.`);
  }

  return EXIT_CODES.SUCCESS;
}

function handleCiValidate(args: string[], ctx: CliCommandContext): ExitCode {
  let configPath = 'netreplay-ci.json';
  for (let i = 0; i < args.length; i++) {
    if ((args[i] === '--config' || args[i] === '-c') && args[i + 1]) {
      configPath = args[i + 1]!;
      i++;
    }
  }

  try {
    const config = loadCiConfigFile(configPath);
    if (ctx.options.json) {
      ctx.output.json({ valid: true, path: configPath, config });
    } else {
      ctx.output.success(`Configuration file '${configPath}' is VALID.`);
      ctx.output.info(`Suite Name: ${config.name}`);
      ctx.output.info(`Scenarios (${config.scenarios.length}): ${config.scenarios.map((s) => s.scenarioId).join(', ')}`);
    }
    return EXIT_CODES.SUCCESS;
  } catch (err: any) {
    if (ctx.options.json) {
      ctx.output.json({ valid: false, path: configPath, error: err.message });
    } else {
      ctx.output.error(`Validation Failed: ${err.message}`);
    }
    return EXIT_CODES.INVALID_CONFIG;
  }
}

async function handleCiRun(args: string[], ctx: CliCommandContext): Promise<ExitCode> {
  let configPath = 'netreplay-ci.json';
  let overrideTarget: string | undefined;
  let overrideBaseline: string | undefined;
  let overrideMdReport: string | undefined;
  let overrideJsonReport: string | undefined;
  let failFast = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if ((a === '--config' || a === '-c') && args[i + 1]) {
      configPath = args[i + 1]!;
      i++;
    } else if (a === '--target' && args[i + 1]) {
      overrideTarget = args[i + 1]!;
      i++;
    } else if (a === '--baseline' && args[i + 1]) {
      overrideBaseline = args[i + 1]!;
      i++;
    } else if (a === '--report-md' && args[i + 1]) {
      overrideMdReport = args[i + 1]!;
      i++;
    } else if (a === '--report-json' && args[i + 1]) {
      overrideJsonReport = args[i + 1]!;
      i++;
    } else if (a === '--fail-fast') {
      failFast = true;
    }
  }

  let config: any;
  try {
    config = loadCiConfigFile(configPath);
  } catch (err: any) {
    ctx.output.error(`Failed to load CI configuration: ${err.message}`);
    if (ctx.options.json) {
      ctx.output.json({ error: err.message, exitCode: EXIT_CODES.INVALID_CONFIG });
    }
    return EXIT_CODES.INVALID_CONFIG;
  }

  // Apply CLI overrides
  if (overrideTarget) {
    if (overrideTarget.startsWith('/')) {
      config.target = { ...(config.target || {}), path: overrideTarget };
    } else {
      config.target = { ...(config.target || {}), url: overrideTarget };
    }
  }
  if (overrideBaseline) {
    config.baseline = { ...(config.baseline || {}), runId: overrideBaseline };
  }
  if (overrideMdReport) {
    config.reporting = { ...(config.reporting || {}), markdownPath: overrideMdReport };
  }
  if (overrideJsonReport) {
    config.reporting = { ...(config.reporting || {}), jsonPath: overrideJsonReport };
  }
  if (failFast) {
    config.execution = { ...(config.execution || {}), stopOnFirstFailure: true };
  }

  const { report, exitCode } = await runCiSuite(config, ctx.client, ctx.output, ctx.options);

  if (ctx.options.json) {
    ctx.output.json(report);
  }

  return exitCode;
}
