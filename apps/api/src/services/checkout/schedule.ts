import { setTimeout as wait } from 'node:timers/promises';
export interface Window {
  connection: string;
  at: number;
  until: number;
}
export class Schedule {
  private origin: number;
  readonly log: {
    action: string;
    connection: string;
    planned: number;
    actual: number;
    drift: number;
    timestamp: number;
  }[] = [];
  constructor(
    readonly windows: Window[],
    private signal: AbortSignal,
    private clock = () => performance.now(),
  ) {
    this.origin = clock();
    if (
      !windows.length ||
      windows.length > 4 ||
      new Set(windows.map((w) => w.connection)).size !== windows.length ||
      windows.some(
        (w, i) =>
          !Number.isInteger(w.at) ||
          !Number.isInteger(w.until) ||
          w.at < (windows[i - 1]?.at ?? 0) ||
          w.until <= windows.at(-1)!.at ||
          w.until > 8000,
      )
    )
      throw Error('Invalid schedule');
  }
  async due(planned: number) {
    this.signal.throwIfAborted();
    const left = planned - (this.clock() - this.origin);
    if (left > 0) await wait(left, undefined, { signal: this.signal });
    this.signal.throwIfAborted();
  }
  mark(action: string, connection: string, planned: number) {
    const actual = Math.round(this.clock() - this.origin);
    this.log.push({ action, connection, planned, actual, drift: actual - planned, timestamp: Date.now() });
  }
}
