import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';

/**
 * Run an agent's binary for one answer: write `input` to it, read its
 * output a line at a time until `pick` finds what was asked for (or it
 * exits, or `timeoutMs` passes), then stop it. Resolves to what `pick`
 * found, or null; never rejects. Runs in the temp directory, so no project's
 * settings or instructions are loaded for it.
 */
export function readFromAgent<T>(
  bin: string,
  args: string[],
  input: string,
  pick: (line: string) => T | undefined,
  options: { timeoutMs: number; env?: Record<string, string | undefined>; whole?: boolean }
): Promise<{ found: T | null; stdout: string }> {
  return new Promise((resolve) => {
    let settled = false;
    let stdout = '';
    let pending = '';
    let child: ReturnType<typeof spawn>;
    const finish = (found: T | null): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGTERM');
      }
      resolve({ found, stdout });
    };
    const timer = setTimeout(() => finish(null), options.timeoutMs);
    timer.unref?.();
    try {
      child = spawn(bin, args, {
        cwd: tmpdir(),
        env: options.env ?? process.env,
        stdio: ['pipe', 'pipe', 'ignore'],
      });
    } catch {
      clearTimeout(timer);
      resolve({ found: null, stdout: '' });
      return;
    }
    child.on('error', () => finish(null));
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      stdout += chunk;
      pending += chunk;
      let at = pending.indexOf('\n');
      while (at >= 0) {
        const line = pending.slice(0, at);
        pending = pending.slice(at + 1);
        const found = line.trim() ? pick(line) : undefined;
        if (found !== undefined) {
          finish(found);
          return;
        }
        at = pending.indexOf('\n');
      }
    });
    child.on('close', () => {
      const found = pending.trim() ? pick(pending) : undefined;
      finish(found ?? null);
    });
    child.stdin?.on('error', () => undefined);
    if (input) {
      child.stdin?.write(input);
    }
    // A reader that wants the whole answer (plain text) closes its input at once;
    // one that talks a protocol keeps it open until it has its answer.
    if (options.whole) {
      child.stdin?.end();
    }
  });
}

/** A line of JSON as an object, or undefined. */
export function jsonLine(line: string): Record<string, unknown> | undefined {
  try {
    const v: unknown = JSON.parse(line);
    return v && typeof v === 'object' && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}
