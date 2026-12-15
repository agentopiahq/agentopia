import { paint } from '../format';

/** One line of `agentopia doctor`. */
export interface Check {
  label: string;
  ok: boolean;
  detail: string;
  /** Worth a look, but not broken: shown as `warn` and never fails the doctor. */
  warn?: boolean;
}

export function check(label: string, ok: boolean, detail: string): Check {
  return { label, ok, detail };
}

export function warn(label: string, detail: string): Check {
  return { label, ok: true, detail, warn: true };
}

export function printChecks(checks: Check[]): void {
  for (const item of checks) {
    const mark = !item.ok
      ? paint.red('fail')
      : item.warn
        ? paint.amber('warn')
        : paint.green('ok  ');
    process.stdout.write(`${mark} ${item.label.padEnd(22)} ${paint.dim(item.detail)}\n`);
  }
}
