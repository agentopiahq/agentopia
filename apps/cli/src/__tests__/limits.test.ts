import { PlanLimits, WEEK_MS } from '@agentopia/core';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  ClaudeLimits,
  CodexLimits,
  LimitsReader,
  MIN_READ_GAP_MS,
  OfficeLimits,
  READ_EVERY_MS,
  claudeAccount,
  limitsFile,
  loadLimits,
  rolloutFiles,
  rolloutReadings,
} from '../limits';

let home: string;
const before = process.env.AGENTOPIA_HOME;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'agentopia-limits-'));
  process.env.AGENTOPIA_HOME = join(home, 'agentopia');
});

afterEach(() => {
  process.env.AGENTOPIA_HOME = before;
  rmSync(home, { recursive: true, force: true });
});

const RESET = Date.parse('2026-12-20T13:00:00Z');

const reading = (readAt: number, used: number, account = 'acct1'): PlanLimits => ({
  harness: 'claude',
  account,
  plan: 'max',
  readAt,
  source: 'get_usage',
  windows: [
    {
      id: 'all',
      kind: 'all',
      label: 'All models',
      usedPercent: used,
      resetsAt: RESET,
      windowMs: WEEK_MS,
    },
  ],
});

/** A reader that answers from a list, one answer per ask. */
class ListReader implements LimitsReader {
  readonly harness = 'claude';
  asks = 0;
  constructor(
    private readonly answers: Array<PlanLimits | null>,
    private readonly older: PlanLimits[] = []
  ) {}
  read(): Promise<PlanLimits | null> {
    const answer = this.answers[Math.min(this.asks, this.answers.length - 1)];
    this.asks += 1;
    return Promise.resolve(answer);
  }
  async *past(): AsyncIterable<PlanLimits> {
    yield* this.older;
  }
}

describe('OfficeLimits', () => {
  it('keeps each answer in the account file, with what the agent remembered', async () => {
    const now = RESET - 2 * 86_400_000;
    const reader = new ListReader(
      [reading(now, 30)],
      [
        {
          ...reading(RESET - WEEK_MS - 3_600_000, 70),
          windows: [{ ...reading(0, 70).windows[0], resetsAt: RESET - WEEK_MS }],
        },
      ]
    );
    const limits = new OfficeLimits([{ reader, label: 'Claude Code' }], {
      now: () => now,
      tick: false,
    });
    const report = await limits.refresh();
    expect(report.harnesses[0]).toMatchObject({
      harness: 'claude',
      label: 'Claude Code',
      reading: false,
      checkedAt: now,
    });
    expect(report.harnesses[0].history?.periods.map((p) => [p.resetsAt, p.used])).toEqual([
      [RESET - WEEK_MS, 70],
      [RESET, 30],
    ]);
    const stored = await loadLimits('claude', 'acct1');
    expect(stored.backfilled).toBe(true);
    expect(stored.history.latest?.readAt).toBe(now);
  });

  it('keeps every period, however old', async () => {
    const now = RESET - 2 * 86_400_000;
    const old = RESET - 104 * WEEK_MS;
    const reader = new ListReader(
      [reading(now, 30)],
      [
        {
          ...reading(old - 3_600_000, 55),
          windows: [{ ...reading(0, 55).windows[0], resetsAt: old }],
        },
      ]
    );
    const limits = new OfficeLimits([{ reader, label: 'Claude Code' }], {
      now: () => now,
      tick: false,
    });
    await limits.refresh();
    const stored = await loadLimits('claude', 'acct1');
    expect(stored.history.periods.map((p) => [p.resetsAt, p.used])).toEqual([
      [old, 55],
      [RESET, 30],
    ]);
  });

  it('asks at most once a minute on refresh', async () => {
    let now = RESET - 86_400_000;
    const reader = new ListReader([reading(now, 10)]);
    const limits = new OfficeLimits([{ reader, label: 'Claude Code' }], {
      now: () => now,
      tick: false,
    });
    await limits.refresh();
    await limits.refresh();
    expect(reader.asks).toBe(1);
    now += MIN_READ_GAP_MS;
    await limits.refresh('claude');
    expect(reader.asks).toBe(2);
  });

  it.each([
    ['in use and due', 5 * 60_000, READ_EVERY_MS, 2],
    ['in use but asked lately', 5 * 60_000, READ_EVERY_MS - 1, 1],
    ['quiet for half an hour', 31 * 60_000, READ_EVERY_MS, 1],
  ])('asks on the timer when %s', async (_, sinceEvent, sinceAsk, asks) => {
    let now = RESET - 86_400_000;
    const reader = new ListReader([reading(now, 10)]);
    const limits = new OfficeLimits([{ reader, label: 'Claude Code' }], {
      now: () => now,
      tick: false,
      lastEvent: () => now - sinceEvent,
    });
    await limits.refresh();
    now += sinceAsk;
    limits.tick();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(reader.asks).toBe(asks);
  });

  it('says when the agent gave nothing, keeping what it had', async () => {
    let now = RESET - 86_400_000;
    const reader = new ListReader([reading(now, 10), null]);
    const limits = new OfficeLimits([{ reader, label: 'Claude Code' }], {
      now: () => now,
      tick: false,
    });
    await limits.refresh();
    now += MIN_READ_GAP_MS;
    const report = await limits.refresh();
    expect(report.harnesses[0].problem).toBe('unavailable');
    expect(report.harnesses[0].history?.latest?.windows[0].usedPercent).toBe(10);
  });

  it('keeps a second account apart, and starts from the newest one kept', async () => {
    let now = RESET - 86_400_000;
    const reader = new ListReader([
      reading(now, 10, 'one'),
      reading(now + MIN_READ_GAP_MS, 50, 'two'),
    ]);
    const limits = new OfficeLimits([{ reader, label: 'Claude Code' }], {
      now: () => now,
      tick: false,
    });
    await limits.refresh();
    now += MIN_READ_GAP_MS;
    const report = await limits.refresh();
    expect(report.harnesses[0].history?.account).toBe('two');
    expect(readdirSync(join(home, 'agentopia', 'cache', 'limits')).sort()).toEqual([
      'claude-one.json',
      'claude-two.json',
    ]);
    const again = new OfficeLimits([{ reader: new ListReader([null]), label: 'Claude Code' }], {
      tick: false,
    });
    expect((await again.refresh()).harnesses[0].history?.account).toBe('two');
  });
});

describe('limitsFile', () => {
  it.each([
    ['claude', 'eb60b6d4', 'claude-eb60b6d4.json'],
    ['codex', undefined, 'codex-default.json'],
    ['claude', '../../x', 'claude-x.json'],
  ])('names %s %s', (harness, account, name) => {
    expect(limitsFile(harness, account)).toBe(join(home, 'agentopia', 'cache', 'limits', name));
  });
});

describe('claudeAccount', () => {
  it('reads a short account id, never more', async () => {
    const file = join(home, '.claude.json');
    writeFileSync(
      file,
      JSON.stringify({ oauthAccount: { accountUuid: 'cdbcf9c7-aaaa-bbbb', emailAddress: 'x@y.z' } })
    );
    expect(await claudeAccount(file)).toBe('cdbcf9c7');
    expect(await claudeAccount(join(home, 'missing.json'))).toBeUndefined();
  });
});

/** A stand-in agent binary: a node script that answers what it is asked. */
function fakeAgent(name: string, body: string): string {
  const path = join(home, name);
  writeFileSync(path, `#!/usr/bin/env node\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

describe('ClaudeLimits', () => {
  const config = (): string => {
    const file = join(home, '.claude.json');
    writeFileSync(file, JSON.stringify({ oauthAccount: { accountUuid: 'abcdef12-3456' } }));
    return file;
  };

  it('asks get_usage over stream-json', async () => {
    const bin = fakeAgent(
      'claude',
      `process.stdin.on('data', (d) => {
        const req = JSON.parse(String(d).trim());
        process.stdout.write(JSON.stringify({ type: 'system' }) + '\\n');
        process.stdout.write(JSON.stringify({ type: 'control_response', response: {
          subtype: 'success', request_id: req.request_id, response: {
            subscription_type: 'pro',
            rate_limits: { seven_day: { utilization: 12, resets_at: '2026-12-20T13:00:00+00:00' } },
          } } }) + '\\n');
      });`
    );
    const limits = await new ClaudeLimits(() => bin, { configFile: config() }).read(RESET - 1000);
    expect(limits).toMatchObject({ account: 'abcdef12', plan: 'pro', source: 'get_usage' });
    expect(limits?.windows.map((w) => w.usedPercent)).toEqual([12]);
  });

  it('falls back to what /usage prints', async () => {
    const bin = fakeAgent(
      'claude',
      `if (process.argv.includes('/usage')) {
        console.log('Current week (all models): 41% used · resets Dec 20 at 5am (America/Los_Angeles)');
      } else {
        process.stdin.on('data', () => {
          console.log(JSON.stringify({ type: 'control_response', response: { subtype: 'error', request_id: 'agentopia-limits', error: 'unknown' } }));
        });
      }`
    );
    const limits = await new ClaudeLimits(() => bin, { configFile: config() }).read(RESET - 1000);
    expect(limits).toMatchObject({ source: 'usage-text', account: 'abcdef12' });
    expect(limits?.windows[0]).toMatchObject({ usedPercent: 41, resetsAt: RESET });
  });

  it.each([
    ['not installed', null],
    ['silent', 'SILENT'],
  ])('gives null when Claude Code is %s', async (_, kind) => {
    const bin = kind ? fakeAgent('claude', 'setTimeout(() => {}, 10000);') : null;
    const limits = await new ClaudeLimits(() => bin, { configFile: config(), timeoutMs: 300 }).read(
      RESET
    );
    expect(limits).toBeNull();
  });
});

const tokenCount = (timestamp: string, used: number, resetsAt: number, window = 10080): string =>
  JSON.stringify({
    timestamp,
    type: 'event_msg',
    payload: {
      type: 'token_count',
      rate_limits: {
        limit_id: 'codex',
        primary: { used_percent: used, window_minutes: window, resets_at: resetsAt },
        plan_type: 'plus',
      },
    },
  });

describe('Codex limits', () => {
  it('keeps the last reading of each window in a rollout', () => {
    const text = [
      tokenCount('2026-12-01T10:00:00Z', 5, 1765000000),
      '{"type":"response_item"}',
      tokenCount('2026-12-01T11:00:00Z', 9, 1765000000),
      tokenCount('2026-12-09T11:00:00Z', 2, 1765600000),
    ].join('\n');
    expect(rolloutReadings(text).map((r) => r.windows[0].usedPercent)).toEqual([9, 2]);
  });

  it('finds rollouts by day and archived, oldest first', async () => {
    const codex = join(home, '.codex');
    const day = join(codex, 'sessions', '2026', '12', '01');
    mkdirSync(day, { recursive: true });
    mkdirSync(join(codex, 'archived_sessions'), { recursive: true });
    writeFileSync(join(day, 'rollout-2026-12-01T10-00-00-b.jsonl'), '');
    writeFileSync(join(codex, 'archived_sessions', 'rollout-2026-11-01T10-00-00-a.jsonl'), '');
    writeFileSync(join(day, 'notes.txt'), '');
    expect((await rolloutFiles(codex)).map((p) => p.slice(p.lastIndexOf('rollout-')))).toEqual([
      'rollout-2026-11-01T10-00-00-a.jsonl',
      'rollout-2026-12-01T10-00-00-b.jsonl',
    ]);
  });

  it('asks the app server, else reads the newest rollout', async () => {
    const codex = join(home, '.codex');
    const day = join(codex, 'sessions', '2026', '12', '01');
    mkdirSync(day, { recursive: true });
    writeFileSync(
      join(day, 'rollout-2026-12-01T10-00-00-b.jsonl'),
      tokenCount('2026-12-01T11:00:00Z', 9, 1765000000)
    );
    const server = fakeAgent(
      'codex',
      `let buf = '';
      process.stdin.on('data', (d) => {
        buf += d;
        for (const line of buf.split('\\n').slice(0, -1)) {
          const m = JSON.parse(line);
          if (m.id === 0) console.log(JSON.stringify({ id: 0, result: {} }));
          if (m.id === 1) console.log(JSON.stringify({ id: 1, result: { accountId: '1234567890', rateLimits: {
            limitId: 'codex', primary: { usedPercent: 3, windowDurationMins: 43200, resetsAt: 1800323764 }, planType: 'free' } } }));
        }
        buf = buf.slice(buf.lastIndexOf('\\n') + 1);
      });`
    );
    const live = await new CodexLimits(() => server, { home: codex }).read(RESET);
    expect(live).toMatchObject({ source: 'app-server', account: '12345678', plan: 'free' });
    const offline = await new CodexLimits(() => null, { home: codex }).read(RESET);
    expect(offline).toMatchObject({ source: 'rollout', plan: 'plus' });
    expect(offline?.windows[0].usedPercent).toBe(9);
  });
});
