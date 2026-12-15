import { closeSync, openSync, readSync, statSync } from 'node:fs';

import { bundleDir } from '../paths';
import {
  ServerHello,
  ServerRecord,
  formatUptime,
  isAlive,
  probeServer,
  readServerRecord,
  serverLogPath,
} from '../serverRecord';
import { CHECK_EVERY_MS, FIRST_CHECK_MS } from '../update/autoUpdate';
import { busySessions } from '../update/quiet';
import { isNewer } from '../update/semver';
import { Updater, autoUpdateOff, isCheckout } from '../update/updater';
import { Check, check, warn } from './checks';

/**
 * The auto-update part of `agentopia doctor`: why this machine is, or is not,
 * on the latest agentopia. Updates are checked for only inside the floor
 * server, so most of it is about that server: whether one runs, how it was
 * started, what its updater last heard from npm, and what it is waiting on.
 */

/** A floor server and what it said when asked who it is. */
export interface ServerSeen {
  record: ServerRecord;
  hello: ServerHello | 'busy' | null;
}

export interface UpdateDoctorOptions {
  updater?: Updater;
  env?: Record<string, string | undefined>;
  now?: number;
  /** The folder this agentopia runs from. */
  here?: string | null;
  server?: () => Promise<ServerSeen | null>;
  busy?: (now: number) => string[];
  logPath?: string;
}

/** The floor server on the record, alive or not. */
async function seeServer(): Promise<ServerSeen | null> {
  const record = readServerRecord();
  if (!record || !isAlive(record.pid)) {
    return null;
  }
  return { record, hello: await probeServer(record.port) };
}

/** "21:10 (2h 5m ago)", "03:10 (in 3h 50m)": a time, local, and how far off it is. */
export function when(ts: number, now: number): string {
  const d = new Date(ts);
  const clock = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const span = formatUptime(Math.abs(now - ts));
  return ts <= now ? `${clock} (${span} ago)` : `${clock} (in ${span})`;
}

/** What a log line says about updating, from the server's own log. */
const UPDATE_LINE =
  /update|downloading agentopia|is ready|switching the office|handed the office|did not start|could not download/;

/**
 * The last few lines of the background server's log about updating, written
 * since `since` (the log runs on across servers; a line with no stamp is kept).
 */
export function updateLogLines(path: string, since = 0, count = 3, bytes = 64 * 1024): string[] {
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return [];
  }
  try {
    const size = statSync(path).size;
    const span = Math.min(size, bytes);
    const buf = Buffer.alloc(span);
    readSync(fd, buf, 0, span, size - span);
    const ansi = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
    return buf
      .toString('utf8')
      .split('\n')
      .map((line) => line.replace(ansi, '').trim())
      .filter((line) => UPDATE_LINE.test(line))
      .filter((line) => {
        const stamp = /^\[([^\]]+)\]/.exec(line);
        const ts = stamp ? Date.parse(stamp[1]) : NaN;
        return Number.isNaN(ts) || ts >= since;
      })
      .slice(-count);
  } catch {
    return [];
  } finally {
    closeSync(fd);
  }
}

export async function autoUpdateChecks(options: UpdateDoctorOptions = {}): Promise<Check[]> {
  const updater = options.updater ?? new Updater();
  const env = options.env ?? process.env;
  const now = options.now ?? Date.now();
  const here = options.here === undefined ? bundleDir() : options.here;
  const store = updater.store;
  const checks: Check[] = [];

  checks.push(
    here !== null && isCheckout(here)
      ? warn('agentopia', `${updater.version}, built from a clone of the repo: it never updates`)
      : check('agentopia', true, `${updater.version}${here ? `, from ${here}` : ''}`)
  );

  const off = autoUpdateOff(env);
  checks.push(
    off
      ? warn('auto-update', `off in this shell: ${off}`)
      : check('auto-update', true, 'on in this shell')
  );

  // The server: the only place updates are checked for and switched to.
  const seen = await (options.server ?? seeServer)();
  const status = seen && typeof seen.hello === 'object' ? (seen.hello?.update ?? null) : null;
  if (!seen) {
    checks.push(
      warn(
        'office server',
        'not running, so nothing checks for updates; agentopia start runs it in the background'
      )
    );
  } else {
    const { record } = seen;
    const about = `${record.version}, pid ${record.pid}, up ${formatUptime(now - record.startedAt)}`;
    checks.push(
      record.detached
        ? check('office server', true, `${about}, in the background: it switches itself over`)
        : warn(
            'office server',
            `${about}, in the foreground (agentopia watch): it downloads updates but runs ` +
              'them only once started again; agentopia start runs it in the background'
          )
    );
    checks.push(
      status
        ? status.off
          ? warn('server auto-update', `off: ${status.off}`)
          : check('server auto-update', true, 'on')
        : check(
            'server auto-update',
            true,
            `not reported by ${record.version}; it reads AGENTOPIA_AUTO_UPDATE and CI from where it started`
          )
    );
  }

  const current = store.current();
  checks.push(
    check(
      'downloaded',
      true,
      current
        ? `${current}, in ${store.root}`
        : `nothing; every command runs the installed ${updater.version}`
    )
  );
  const bad = store.badList();
  if (bad.length > 0) {
    checks.push(warn('failed versions', `${bad.join(', ')} would not start; never tried again`));
  }

  // npm's last answer, as the server keeps it: it asks again only once it is stale.
  const last = updater.lastCheck();
  const staleAt = updater.staleAt();
  const next =
    staleAt === null
      ? ''
      : staleAt <= now
        ? `; due again at the server's next look (hourly)`
        : `; next asks npm after ${when(staleAt, now)}`;
  if (!last) {
    checks.push(
      warn(
        'last npm check',
        `never; the office server checks ${FIRST_CHECK_MS / 1000}s after it starts, ` +
          `then every ${formatUptime(CHECK_EVERY_MS)}`
      )
    );
  } else if (last.latest) {
    checks.push(
      check(
        'last npm check',
        true,
        `${when(last.checkedAt, now)}: latest was ${last.latest.version}${next}`
      )
    );
  } else {
    checks.push(
      warn(
        'last npm check',
        `${when(last.checkedAt, now)} failed: ${last.error ?? 'no reason kept'}${next}`
      )
    );
  }

  // npm right now, without touching what the server keeps.
  const held = updater.newestHeld();
  try {
    const latest = await updater.peekLatest();
    checks.push(
      store.isBad(latest.version)
        ? warn('npm latest', `${latest.version}, which would not start here before`)
        : isNewer(latest.version, held)
          ? warn(
              'npm latest',
              `${latest.version}, newer than ${held} here; agentopia update installs it now`
            )
          : check('npm latest', true, `${latest.version}; up to date`)
    );
  } catch (err) {
    checks.push(warn('npm latest', `could not ask ${updater.registry}: ${(err as Error).message}`));
  }

  // A download the server has yet to switch to.
  if (seen && current && isNewer(current, seen.record.version)) {
    if (!seen.record.detached) {
      checks.push(
        warn('pending switch', `${current} is downloaded; start agentopia watch again to run it`)
      );
    } else {
      const busy = (options.busy ?? busySessions)(now);
      const by = status?.ready?.switchBy;
      const deadline = by ? `by ${when(by, now)}` : 'within a day of seeing it';
      checks.push(
        busy.length === 0
          ? check(
              'pending switch',
              true,
              `${current} is downloaded and no session is busy; it switches within a minute`
            )
          : warn(
              'pending switch',
              `${current} waits for ${busy.length} busy ${busy.length === 1 ? 'session' : 'sessions'} ` +
                `(${busy.map((name) => name.slice(0, 40)).join(', ')}); it switches ${deadline} at the latest`
            )
      );
    }
  }

  if (seen?.record.detached) {
    const lines = updateLogLines(options.logPath ?? serverLogPath(), seen.record.startedAt);
    lines.forEach((line, i) => {
      checks.push(check(i === 0 ? 'server log' : '', true, line));
    });
  }

  return checks;
}
