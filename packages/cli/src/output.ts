import type { GlobalOptions } from './types.js';

export class OutputFormatter {
  private options: GlobalOptions;
  public colorEnabled: boolean;

  constructor(options: GlobalOptions) {
    this.options = options;
    this.colorEnabled =
      !options.noColor &&
      Boolean(process.stdout.isTTY) &&
      !process.env.NO_COLOR &&
      process.env.TERM !== 'dumb';
  }

  // --- Styling Helpers ---
  private colorize(code: number, text: string): string {
    if (!this.colorEnabled) return text;
    return `\x1b[${code}m${text}\x1b[0m`;
  }

  bold(text: string): string {
    return this.colorize(1, text);
  }

  dim(text: string): string {
    return this.colorize(2, text);
  }

  green(text: string): string {
    return this.colorize(32, text);
  }

  red(text: string): string {
    return this.colorize(31, text);
  }

  yellow(text: string): string {
    return this.colorize(33, text);
  }

  cyan(text: string): string {
    return this.colorize(36, text);
  }

  magenta(text: string): string {
    return this.colorize(35, text);
  }

  blue(text: string): string {
    return this.colorize(34, text);
  }

  // --- Output Channels ---

  /**
   * Strictly outputs machine-readable JSON to stdout.
   * Standard error is reserved for diagnostics and warnings.
   */
  json(data: unknown): void {
    process.stdout.write(JSON.stringify(data, null, 2) + '\n');
  }

  info(msg: string): void {
    if (!this.options.json && !this.options.quiet) {
      process.stdout.write(msg + '\n');
    }
  }

  success(msg: string): void {
    if (!this.options.json && !this.options.quiet) {
      process.stdout.write(`${this.green('✔')} ${msg}\n`);
    }
  }

  warn(msg: string): void {
    process.stderr.write(`${this.yellow('⚠')} ${this.yellow(msg)}\n`);
  }

  error(msg: string): void {
    process.stderr.write(`${this.red('✖')} ${this.red(msg)}\n`);
  }

  debug(msg: string): void {
    if (this.options.verbose) {
      process.stderr.write(`${this.dim('[debug]')} ${msg}\n`);
    }
  }

  /**
   * Formats and prints an aligned human-readable text table.
   */
  table(headers: string[], rows: (string | number | undefined | null)[][]): void {
    if (this.options.json || this.options.quiet) return;

    if (rows.length === 0) {
      process.stdout.write(this.dim('No records found.\n\n'));
      return;
    }

    const colWidths = headers.map((h, i) => {
      const maxRowLen = rows.reduce((max, row) => {
        const cell = row[i] !== undefined && row[i] !== null ? String(row[i]) : '-';
        return Math.max(max, cell.length);
      }, 0);
      return Math.max(h.length, maxRowLen);
    });

    // Format header
    const headerLine = headers
      .map((h, i) => (h + ' '.repeat(colWidths[i]! - h.length)))
      .join('   ');
    process.stdout.write(this.bold(headerLine) + '\n');

    // Separator line
    const sepLine = colWidths.map((w) => '─'.repeat(w)).join('   ');
    process.stdout.write(this.dim(sepLine) + '\n');

    // Rows
    for (const row of rows) {
      const rowLine = row
        .map((cell, i) => {
          const str = cell !== undefined && cell !== null ? String(cell) : '-';
          return str + ' '.repeat(colWidths[i]! - str.length);
        })
        .join('   ');
      process.stdout.write(rowLine + '\n');
    }
    process.stdout.write('\n');
  }
}
