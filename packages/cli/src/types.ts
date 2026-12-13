import type { CliApiClient } from './client.js';
import type { OutputFormatter } from './output.js';
import type { ExitCode } from './exit-codes.js';

export interface GlobalOptions {
  apiUrl: string;
  json: boolean;
  quiet: boolean;
  verbose: boolean;
  timeoutMs: number;
  noColor: boolean;
}

export interface CliCommandContext {
  options: GlobalOptions;
  client: CliApiClient;
  output: OutputFormatter;
}

export type CommandHandler = (args: string[], ctx: CliCommandContext) => Promise<ExitCode>;

export interface CommandDefinition {
  name: string;
  summary: string;
  description: string;
  usage: string;
  examples: string[];
  requiresApi: boolean;
  handler: CommandHandler;
}
