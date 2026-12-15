import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Check } from '../commands/checks';
import { ServerSeen, autoUpdateChecks, updateLogLines } from '../commands/doctorUpdate';
import { ServerRecord } from '../serverRecord';
import { AutoUpdateStatus, SWITCH_WITHIN_MS } from '../update/autoUpdate';
import { Fetch } from '../update/registry';
import { VersionStore } from '../update/store';
import { CHECK_RETRY_MS, Updater } from '../update/updater';

const REGISTRY = 'https://registry.example.test';
const NOW = 1_800_000_000_000;

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'agentopia-doctor-update-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** A registry whose latest is `version`, or one that cannot be reached. */
function npm(version: string | null): Fetch {
  return (url) =>
    version === null
      ? Promise.reject(new Error('fetch failed'))
      : Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({ version, dist: { tarball: `${url}.tgz`, integrity: 'sha512-x' } }),
          arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
        });
}

function updater(latest: string | null, version = '0.6.0'): Updater {
  return new Updater({
    store: new VersionStore(join(root, 'versions')),
    fetch: npm(latest),
    registry: REGISTRY,
    cachePath: join(root, 'cache', 'update.json'),
    version,
  });
}

function server(
  version: string,
  detached: boolean,
  update: AutoUpdateStatus | null = null
): () => Promise<ServerSeen> {
  const record: ServerRecord = {
    pid: 4242,
    port: 7777,
    url: 'http://localhost:7777',
    version,
    startedAt: NOW - 3 * 60 * 60 * 1000,
    detached,
  };
  return () => Promise.resolve({ record, hello: { pid: 4242, version, update } });
}

function line(checks: Check[], label: string): Check | undefined {
  return checks.find((c) => c.label === label);
}

function run(u: Updater, options: Partial<Parameters<typeof autoUpdateChecks>[0]> = {}) {
  return autoUpdateChecks({
    updater: u,
    env: {},
    now: NOW,
    here: null,
    server: () => Promise.resolve(null),
    busy: () => [],
    logPath: join(root, 'server.log'),
    ...options,
  });
}

describe('autoUpdateChecks', () => {
  it('says nothing checks for updates with no office running, and what npm has', async () => {
    const checks = await run(updater('0.7.0'));
    expect(line(checks, 'office server')).toMatchObject({ warn: true });
    expect(line(checks, 'office server')?.detail).toMatch(/not running/);
    expect(line(checks, 'last npm check')).toMatchObject({ warn: true });
    expect(line(checks, 'npm latest')?.detail).toMatch(/0\.7\.0, newer than 0\.6\.0/);
    expect(line(checks, 'pending switch')).toBeUndefined();
    expect(checks.every((c) => c.ok)).toBe(true);
  });

  it('is all ok when the background office is on the latest', async () => {
    const u = updater('0.6.0');
    await u.check(NOW - 60_000);
    const checks = await run(u, {
      server: server('0.6.0', true, { off: null, detached: true, ready: null }),
    });
    expect(checks.filter((c) => c.warn)).toEqual([]);
    expect(line(checks, 'last npm check')?.detail).toMatch(/latest was 0\.6\.0; next asks npm/);
    expect(line(checks, 'npm latest')?.detail).toMatch(/up to date/);
  });

  it('keeps why the last check failed, and when it tries again', async () => {
    const u = updater(null);
    await u.check(NOW - 10 * 60_000);
    const checks = await run(u);
    expect(line(checks, 'last npm check')).toMatchObject({ warn: true });
    expect(line(checks, 'last npm check')?.detail).toMatch(/failed: fetch failed; next asks npm/);
    expect(line(checks, 'npm latest')?.detail).toMatch(/could not ask .*: fetch failed/);
    expect(u.staleAt()).toBe(NOW - 10 * 60_000 + CHECK_RETRY_MS);
  });

  it.each([
    ['this shell', { AGENTOPIA_AUTO_UPDATE: '0' }, null, 'auto-update'],
    ['the server', {}, 'running in CI', 'server auto-update'],
  ])('warns when auto-update is off in %s', async (_, env, serverOff, label) => {
    const checks = await run(updater('0.6.0'), {
      env,
      server: server('0.6.0', true, { off: serverOff, detached: true, ready: null }),
    });
    expect(line(checks, label)).toMatchObject({ warn: true });
  });

  it('names the busy sessions a downloaded update waits for, and its deadline', async () => {
    const u = updater('0.7.0');
    u.store.install('0.7.0', new Map([['dist/agentopia.mjs', Buffer.from('// cli')]]));
    u.store.setCurrent('0.7.0');
    const since = NOW - 60 * 60 * 1000;
    const checks = await run(u, {
      server: server('0.6.0', true, {
        off: null,
        detached: true,
        ready: { version: '0.7.0', since, switchBy: since + SWITCH_WITHIN_MS },
      }),
      busy: () => ['Fix Safari export button', 'agentopia'],
    });
    const pending = line(checks, 'pending switch');
    expect(pending).toMatchObject({ warn: true });
    expect(pending?.detail).toMatch(
      /0\.7\.0 waits for 2 busy sessions \(Fix Safari export button, agentopia\); it switches by .*\(in 23h 0m\)/
    );
    expect(line(checks, 'npm latest')?.detail).toMatch(/up to date/);
  });

  it('says a foreground office only runs a download once started again', async () => {
    const u = updater('0.7.0');
    u.store.install('0.7.0', new Map([['dist/agentopia.mjs', Buffer.from('// cli')]]));
    u.store.setCurrent('0.7.0');
    const checks = await run(u, { server: server('0.6.0', false) });
    expect(line(checks, 'office server')).toMatchObject({ warn: true });
    expect(line(checks, 'server auto-update')?.detail).toMatch(/not reported by 0\.6\.0/);
    expect(line(checks, 'pending switch')?.detail).toMatch(/start agentopia watch again/);
  });

  it("shows the background server's update lines from its own run", async () => {
    writeFileSync(
      join(root, 'server.log'),
      [
        `[${new Date(NOW - 5 * 60 * 60 * 1000).toISOString()}] update check failed: old news`,
        `[${new Date(NOW - 60_000).toISOString()}] agentopia 0.6.0, pid 4242: office`,
        `[${new Date(NOW - 30_000).toISOString()}] \u001b[2mupdate check failed: fetch failed\u001b[22m`,
      ].join('\n')
    );
    const checks = await run(updater('0.6.0'), { server: server('0.6.0', true) });
    const log = checks.filter((c) => c.label === 'server log' || c.label === '');
    expect(log.map((c) => c.detail)).toEqual([
      `[${new Date(NOW - 30_000).toISOString()}] update check failed: fetch failed`,
    ]);
  });
});

describe('updateLogLines', () => {
  it('reads nothing from a missing log', () => {
    expect(updateLogLines(join(root, 'nope.log'))).toEqual([]);
  });

  it('keeps the last few update lines', () => {
    const path = join(root, 'server.log');
    writeFileSync(
      path,
      ['downloading agentopia 0.5.0', 'x', 'a', 'b', 'c'].map((l) => `${l} is ready`).join('\n')
    );
    expect(updateLogLines(path, 0, 2)).toEqual(['b is ready', 'c is ready']);
  });
});
