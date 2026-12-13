import { CliApiClient, CliApiError, CliConnectionError, CliTimeoutError } from './client.js';
import { OutputFormatter } from './output.js';
import { EXIT_CODES, type ExitCode } from './exit-codes.js';
import type { GlobalOptions, CliCommandContext } from './types.js';

import { handleDoctorCommand } from './commands/doctor.js';
import { handleEnginesCommand } from './commands/engines.js';
import { handleProfilesCommand } from './commands/profiles.js';
import { handleRunCommand } from './commands/run.js';
import { handleRunsCommand } from './commands/runs.js';
import { handleBenchmarksCommand } from './commands/benchmarks.js';
import { handleScenariosCommand } from './commands/scenarios.js';
import { handleCompareCommand } from './commands/compare.js';
import { handleCiCommand } from './commands/ci.js';

export const CLI_VERSION = '1.0.0';

export function printHelp(formatter: OutputFormatter): void {
  const b = (s: string) => formatter.bold(s);
  const c = (s: string) => formatter.cyan(s);
  const d = (s: string) => formatter.dim(s);

  formatter.info(`
${b('NetReplay CLI')} — Production Network Failure Reproduction Interface (v${CLI_VERSION})

${b('USAGE:')}
  netreplay <command> [subcommand] [arguments...] [options]

${b('COMMANDS:')}
  ${c('doctor')}                               Run preflight environment & dependency diagnostics
  ${c('engines')} [list|status]                 Inspect pluggable fault-injection backends
  ${c('profiles')} [list|get|create|delete]     Manage experiment profiles
  ${c('scenarios')} [list|get|validate|run]     Discover, validate, and execute predefined scenarios
  ${c('run')} --profile <id>                   Execute experiment run and follow live progress
  ${c('runs')} [list|get|replay|cancel|report|diagnose|minimize]
                                           Inspect, replay, diagnose, or minimize runs
  ${c('benchmarks')} [list|run]                 Execute research-grade benchmark evaluation scenarios
  ${c('compare')} <ref-id> <cand-id>           Compare two runs and detect latency/error regressions
  ${c('ci')} [run|validate|init]                Execute automated failure testing in CI/CD pipelines

${b('GLOBAL OPTIONS:')}
  ${c('--api-url')} <url>       NetReplay REST API base URL (default: http://127.0.0.1:3100)
  ${c('--json')}                Output results strictly as machine-readable JSON
  ${c('--quiet')}               Suppress non-error informational messages
  ${c('--verbose')}             Enable verbose debug diagnostics on stderr
  ${c('--timeout')} <ms>        HTTP request timeout in milliseconds (default: 15000)
  ${c('--no-color')}            Disable ANSI colors in terminal output
  ${c('--help, -h')}            Show this help reference
  ${c('--version, -v')}         Show CLI version

${b('EXAMPLES:')}
  ${d('# Verify backend and test target readiness')}
  netreplay doctor

  ${d('# List predefined network failure scenarios')}
  netreplay scenarios list

  ${d('# Validate scenario overrides before execution')}
  netreplay scenarios validate added_latency --file overrides.json

  ${d('# Execute a predefined scenario')}
  netreplay scenarios run added_latency

  ${d('# List registered experiment profiles')}
  netreplay profiles list

  ${d('# Run an experiment profile and follow live progress')}
  netreplay run --profile cmvb0qrp80000bcf4xhsmvrwl

  ${d('# Inspect granular telemetry for a specific run')}
  netreplay runs get cmvb135jc001abc2grlu47gsr

  ${d('# Perform deterministic root-cause analysis on an experiment')}
  netreplay runs diagnose cmvb135jc001abc2grlu47gsr

  ${d('# Export experiment report in Markdown format')}
  netreplay runs report cmvb135jc001abc2grlu47gsr --format markdown -o report.md

  ${d('# Execute a deterministic benchmark evaluation scenario')}
  netreplay benchmarks run fixed_latency --measured 10

  ${d('# Output results as machine-readable JSON')}
  netreplay runs list --json
`);
}

export function parseGlobalOptions(args: string[]): {
  options: GlobalOptions;
  remainingArgs: string[];
  isHelp: boolean;
  isVersion: boolean;
} {
  const options: GlobalOptions = {
    apiUrl: process.env.NETREPLAY_API_URL || 'http://127.0.0.1:3100',
    json: false,
    quiet: false,
    verbose: false,
    timeoutMs: 15000,
    noColor: false,
  };

  const remainingArgs: string[] = [];
  let isHelp = false;
  let isVersion = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;

    if (arg === '--help' || arg === '-h') {
      isHelp = true;
    } else if (arg === '--version' || arg === '-v') {
      isVersion = true;
    } else if (arg === '--json') {
      options.json = true;
    } else if (arg === '--quiet' || arg === '-q') {
      options.quiet = true;
    } else if (arg === '--verbose') {
      options.verbose = true;
    } else if (arg === '--no-color') {
      options.noColor = true;
    } else if (arg === '--api-url') {
      if (args[i + 1] && !args[i + 1]?.startsWith('-')) {
        options.apiUrl = args[i + 1]!;
        i++;
      }
    } else if (arg === '--timeout') {
      if (args[i + 1]) {
        const val = parseInt(args[i + 1]!, 10);
        if (!isNaN(val) && val > 0) {
          options.timeoutMs = val;
        }
        i++;
      }
    } else {
      remainingArgs.push(arg);
    }
  }

  return { options, remainingArgs, isHelp, isVersion };
}

export async function runCli(argv: string[] = process.argv.slice(2)): Promise<ExitCode> {
  const { options, remainingArgs, isHelp, isVersion } = parseGlobalOptions(argv);
  const formatter = new OutputFormatter(options);

  // 1. Version Output (Offline, zero backend required)
  if (isVersion) {
    if (options.json) {
      formatter.json({ name: 'netreplay', version: CLI_VERSION });
    } else {
      formatter.info(`netreplay v${CLI_VERSION}`);
    }
    return EXIT_CODES.SUCCESS;
  }

  // 2. Help Output (Offline, zero backend required)
  if (isHelp || remainingArgs.length === 0) {
    printHelp(formatter);
    return EXIT_CODES.SUCCESS;
  }

  const command = remainingArgs[0]!.toLowerCase();
  const subArgs = remainingArgs.slice(1);

  const client = new CliApiClient(options);
  const ctx: CliCommandContext = {
    options,
    client,
    output: formatter,
  };

  try {
    switch (command) {
      case 'doctor':
        return await handleDoctorCommand(subArgs, ctx);

      case 'engines':
        return await handleEnginesCommand(subArgs, ctx);

      case 'profiles':
        return await handleProfilesCommand(subArgs, ctx);

      case 'run':
        return await handleRunCommand(subArgs, ctx);

      case 'runs':
        return await handleRunsCommand(subArgs, ctx);

      case 'benchmarks':
        return await handleBenchmarksCommand(subArgs, ctx);

      case 'scenarios':
        return await handleScenariosCommand(subArgs, ctx);

      case 'compare':
        return await handleCompareCommand(subArgs, ctx);

      case 'ci':
        return await handleCiCommand(subArgs, ctx);

      default:
        formatter.error(`Unknown command: '${command}'. See 'netreplay --help' for available commands.`);
        return EXIT_CODES.INVALID_ARGUMENTS;
    }
  } catch (err: any) {
    if (err instanceof CliConnectionError) {
      formatter.error(err.message);
      return EXIT_CODES.DEPENDENCY_UNAVAILABLE;
    }

    if (err instanceof CliTimeoutError) {
      formatter.error(err.message);
      return EXIT_CODES.TIMEOUT;
    }

    if (err instanceof CliApiError) {
      formatter.error(`API Error (${err.statusCode}): ${err.message}`);
      if (options.verbose && err.details) {
        formatter.debug(`Details: ${JSON.stringify(err.details, null, 2)}`);
      }
      return err.statusCode === 400 || err.statusCode === 404
        ? EXIT_CODES.INVALID_ARGUMENTS
        : EXIT_CODES.OPERATION_FAILED;
    }

    formatter.error(`Unexpected error: ${err.message || String(err)}`);
    if (options.verbose && err.stack) {
      formatter.debug(err.stack);
    }
    return EXIT_CODES.OPERATION_FAILED;
  }
}
