import { UsageLoading } from '@agentopia/core';
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

import { BOARD_FULL_SCAN_MS, BOARD_WINDOW_MS, RecordedBoard } from '../board';
import { busPath } from '../paths';
import { createSession } from '../session';
import {
  ClaudeCodeUsage,
  FileUsageStore,
  JsonlFollower,
  OfficeUsage,
  USAGE_WINDOW_MS,
  UsageMonth,
  UsageReader,
  decodeMonth,
  encodeMonth,
  fingerprint,
  monthsFor,
  packSeen,
  unpackSeen,
} from '../usage';

/** An assistant line shaped the way Claude Code writes one. */
function assistant(id: string, sid: string, extra: Record<string, unknown> = {}): string {
  return `${JSON.stringify({
    type: 'assistant',
    sessionId: sid,
    cwd: '/Users/me/git/demo',
    timestamp: new Date().toISOString(),
    requestId: `req_${id}`,
    message: {
      id: `msg_${id}`,
      model: 'claude-opus-5-5',
      usage: { input_tokens: 1000, output_tokens: 1000 },
    },
    ...extra,
  })}\n`;
}

/** Blank the first `n` bytes, keeping the size and the time, so only reading the bytes tells. */
function scrambleStart(path: string, n: number): void {
  const bytes = readFileSync(path);
  bytes.fill(0x20, 0, Math.min(n, bytes.length));
  const { mtime } = statSync(path);
  writeFileSync(path, bytes);
  utimesSync(path, mtime, mtime);
}

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agentopia-cache-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('JsonlFollower places', () => {
  const lines = async (follower: JsonlFollower, path: string): Promise<string[]> => {
    const seen: string[] = [];
    await follower.follow(path, (line) => seen.push(line));
    return seen;
  };

  it('carries on from a kept place, and only from the end of a whole line', async () => {
    const path = join(dir, 'a.jsonl');
    writeFileSync(path, 'one\ntwo\nhal');
    const first = new JsonlFollower();
    expect(await lines(first, path)).toEqual(['one', 'two']);
    expect(first.places()).toEqual([
      { path, offset: 8, tail: expect.any(String), mtimeMs: statSync(path).mtimeMs },
    ]);

    const next = new JsonlFollower();
    next.restore(first.places());
    appendFileSync(path, 'f\nthree\n');
    expect(await lines(next, path)).toEqual(['half', 'three']);
  });

  it.each([
    ['rewritten under its kept place', (path: string) => writeFileSync(path, 'new\nlines\n')],
    ['shorter than its kept place', (path: string) => writeFileSync(path, 'x\n')],
  ])('reads a file %s again from the start', async (_, change) => {
    const path = join(dir, 'b.jsonl');
    writeFileSync(path, 'old\nones\n');
    const first = new JsonlFollower();
    await lines(first, path);
    change(path);
    const next = new JsonlFollower();
    next.restore(first.places());
    expect(await lines(next, path)).toEqual(readFileSync(path, 'utf8').trim().split('\n'));
  });
});

describe('kept months', () => {
  const month: UsageMonth = {
    transcripts: [
      {
        path: '/t/sid-1.jsonl',
        session: 'sid-1',
        started: 1_800_000_000_000,
        offset: 120,
        tail: 'YWJj',
        mtimeMs: 1_800_000_000_000,
        days: [
          {
            day: '2027-01-15',
            session: 'sid-1',
            agent: 'lead',
            model: 'claude-opus-5-5',
            prompt: 15,
            tokens: { input: 1, output: 2, cacheWrite5m: 3, cacheWrite1h: 4, cacheRead: 5 },
            requests: 3,
          },
          {
            day: '2027-01-15',
            session: 'sid-1',
            agent: 'Explore',
            model: 'claude-opus-5-5',
            fast: true,
            prompt: 6,
            tokens: { input: 6, output: 7, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0 },
            requests: 1,
          },
        ],
      },
    ],
    titles: [['sid-1', 'Fix the build']],
    cwds: [['sid-1', '/Users/me/git/demo']],
  };

  it('comes back as it went in', () => {
    const raw = JSON.parse(JSON.stringify(encodeMonth('claude', month)));
    expect(decodeMonth('claude', raw)).toEqual(month);
  });

  it.each([
    ['another harness', { harness: 'codex' }],
    ['another shape', { schema: 0 }],
    ['a damaged transcript', { transcripts: [[0, 'not a session']] }],
  ])('is passed over from %s', (_, patch) => {
    const raw = { ...JSON.parse(JSON.stringify(encodeMonth('claude', month))), ...patch };
    expect(decodeMonth('claude', raw)).toBeNull();
  });

  it('packs fingerprints 8 bytes apiece', () => {
    const fps = [fingerprint('msg_a:req_a'), fingerprint('msg_b:req_b')];
    expect(fps[0]).toMatch(/^[0-9a-f]{16}$/);
    expect(packSeen(fps)).toHaveLength(16);
    expect(unpackSeen(packSeen(fps))).toEqual(fps);
  });

  it.each([
    ['mid-month', Date.UTC(2026, 9, 12, 9), ['2026-10']],
    ['minutes before the month ends', Date.UTC(2026, 9, 31, 23, 55), ['2026-10', '2026-11']],
    ['minutes into a month', Date.UTC(2026, 10, 1, 0, 5), ['2026-10', '2026-11']],
  ])('looks for a response made %s in its month', (_, ts, months) => {
    expect(monthsFor(ts)).toEqual(months);
  });

  it('reads nothing back from a missing or damaged file', async () => {
    const store = new FileUsageStore('claude', dir);
    expect(await store.loadMonth('2026-12')).toBeNull();
    mkdirSync(dir, { recursive: true });
    writeFileSync(store.path('2026-12', 'json'), '{"half');
    expect(await store.loadMonth('2026-12')).toBeNull();
    expect(await store.loadSeen('2026-12')).toHaveLength(0);
  });
});

describe('usage kept between runs', () => {
  let root: string;
  let project: string;
  let transcript: string;
  let cache: string;

  beforeEach(() => {
    root = join(dir, 'projects');
    project = join(root, '-Users-me-git-demo');
    mkdirSync(project, { recursive: true });
    transcript = join(project, 'sid-1.jsonl');
    cache = join(dir, 'cache');
  });

  /** A store that notes which months' fingerprints are read. */
  const store = (seenRead: string[] = []) => {
    const files = new FileUsageStore('claude', cache);
    const loadSeen = files.loadSeen.bind(files);
    files.loadSeen = (month: string) => {
      seenRead.push(month);
      return loadSeen(month);
    };
    return files;
  };

  const office = (seenRead?: string[]) =>
    new OfficeUsage([new ClaudeCodeUsage([root], async () => undefined)], undefined, 0, () =>
      store(seenRead)
    );

  const today = async (usage: OfficeUsage) => (await usage.report(Date.now())).days.at(-1)!;
  const run = (seenRead?: string[]) => today(office(seenRead));
  const sessions = (day: {
    projects: Array<{ sessions: Array<{ id: string; requests: number }> }>;
  }) =>
    day.projects
      .flatMap((p) => p.sessions)
      .map((s) => [s.id, s.requests])
      .sort();

  it('trusts a transcript untouched since without reading it, priced afresh', async () => {
    writeFileSync(
      transcript,
      assistant('a', 'sid-1') +
        assistant('b', 'sid-1') +
        `${JSON.stringify({ type: 'custom-title', customTitle: 'Fix the build', sessionId: 'sid-1' })}\n`
    );
    // On a whole second, which setting the time back to keeps exactly.
    utimesSync(transcript, 1_800_000_000, 1_800_000_000);
    expect((await run()).requests).toBe(2);

    // The same size and time as when it was read: what was kept is shown, not the bytes.
    scrambleStart(transcript, Infinity);
    const day = await run();
    expect(day.requests).toBe(2);
    expect(day.cost).toBeCloseTo(0.048);
    expect(day.projects.flatMap((p) => p.sessions).map((s) => s.label)).toEqual(['Fix the build']);
  });

  it('reads on from where it stopped, counting a response split across a restart once', async () => {
    // A response's first content block, then (after the restart) its second.
    writeFileSync(transcript, assistant('a', 'sid-1'));
    expect((await run()).requests).toBe(1);
    // What was read before is not read again: only what follows the place it stopped.
    scrambleStart(transcript, 40);
    appendFileSync(transcript, assistant('a', 'sid-1') + assistant('b', 'sid-1'));
    expect((await run()).requests).toBe(2);
  });

  it('reads a rewritten transcript again, counting only what is new in it, and keeping what was', async () => {
    writeFileSync(transcript, assistant('a', 'sid-1') + assistant('b', 'sid-1'));
    await run();
    // As long again and more, but not what was read: its last bytes read are not where they were.
    writeFileSync(
      transcript,
      assistant('a', 'sid-1') +
        assistant('c', 'sid-1', { gitBranch: 'main' }) +
        assistant('d', 'sid-1')
    );
    // b stays counted (it was made), a is known by its fingerprint, c and d are new.
    expect((await run()).requests).toBe(4);
  });

  it("keeps a deleted session's usage in the history", async () => {
    writeFileSync(transcript, assistant('a', 'sid-1') + assistant('b', 'sid-1'));
    const usage = office();
    expect((await today(usage)).requests).toBe(2);
    rmSync(transcript);
    expect((await today(usage)).requests).toBe(2);
    expect(sessions(await run())).toEqual([['claude:sid-1', 2]]);
  });

  it('counts a response a forked session copied once, in the session it was made in', async () => {
    writeFileSync(transcript, assistant('a', 'sid-1') + assistant('b', 'sid-1'));
    // A fork copies the old session's lines under its own id.
    const fork = join(project, 'sid-2.jsonl');
    writeFileSync(fork, assistant('a', 'sid-2') + assistant('c', 'sid-2'));
    expect(sessions(await run())).toEqual([
      ['claude:sid-1', 2],
      ['claude:sid-2', 1],
    ]);
  });

  it('leaves a transcript last written over a year ago unread, and reads it once resumed', async () => {
    writeFileSync(transcript, assistant('a', 'sid-1'));
    const old = join(project, 'sid-2.jsonl');
    writeFileSync(old, assistant('b', 'sid-2'));
    const longAgo = (Date.now() - USAGE_WINDOW_MS - 86_400_000) / 1000;
    utimesSync(old, longAgo, longAgo);
    expect(sessions(await run())).toEqual([['claude:sid-1', 1]]);

    appendFileSync(old, assistant('c', 'sid-2'));
    expect(sessions(await run())).toEqual([
      ['claude:sid-1', 1],
      ['claude:sid-2', 2],
    ]);
  });

  it("keeps each month's sessions as soon as they are read, letting go of its fingerprints", async () => {
    const at = (month: number, day: number) => Date.UTC(2025, month, day, 9);
    writeFileSync(
      transcript,
      assistant('a', 'sid-1', { timestamp: new Date(at(9, 12)).toISOString() })
    );
    // A session begun in November, which copied October's response.
    writeFileSync(
      join(project, 'sid-2.jsonl'),
      assistant('a', 'sid-2', { timestamp: new Date(at(9, 12)).toISOString() }) +
        assistant('b', 'sid-2', { timestamp: new Date(at(10, 3)).toISOString() })
    );
    const births: Record<string, number> = { 'sid-1.jsonl': at(9, 12), 'sid-2.jsonl': at(10, 3) };
    class Dated extends ClaudeCodeUsage {
      protected override bornAt(path: string, st: { birthtimeMs: number; mtimeMs: number }) {
        return births[basename(path)] ?? super.bornAt(path, st);
      }
    }
    const events: string[] = [];
    const files = new FileUsageStore('claude', cache);
    const saveMonth = files.saveMonth.bind(files);
    files.saveMonth = (month, data) => {
      events.push(`kept ${month}`);
      return saveMonth(month, data);
    };
    const loadSeen = files.loadSeen.bind(files);
    files.loadSeen = (month) => {
      events.push(`looked in ${month}`);
      return loadSeen(month);
    };
    const usage = new OfficeUsage(
      [new Dated([root], async () => undefined)],
      undefined,
      0,
      () => files,
      undefined,
      // Back in 2025: shown in full, not just the last year.
      null
    );
    expect((await usage.report(Date.now())).allTime.requests).toBe(2);
    // October is kept before November is read, and its fingerprints let go
    // of: looked in again for the copy.
    expect(events.slice(0, 4)).toEqual([
      'looked in 2025-10',
      'kept 2025-10',
      'looked in 2025-10',
      'looked in 2025-11',
    ]);
  });

  it('reports what it has counted so far during a long read, and how far it has got', async () => {
    let calls = 0;
    let finish = (): void => undefined;
    let loading: UsageLoading | null = { done: 1, total: 4, through: 123 };
    const reader: UsageReader = {
      harness: 'claude',
      get loading() {
        return loading;
      },
      refresh: () =>
        calls++ === 0
          ? new Promise<void>((resolve) => {
              finish = () => {
                loading = null;
                resolve();
              };
            })
          : Promise.resolve(),
      entries: () => [],
      sessionLabel: (session) => ({ label: session }),
    };
    const usage = new OfficeUsage([reader], undefined, 0, null, 0);
    expect((await usage.report(Date.now())).loading).toEqual({ done: 1, total: 4, through: 123 });
    finish();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((await usage.report(Date.now())).loading).toBeUndefined();
  });

  it("looks for an old response's copy only in the month it was made in", async () => {
    const october = new Date(Date.UTC(2026, 9, 12, 9)).toISOString();
    writeFileSync(transcript, assistant('a', 'sid-1', { timestamp: october }));
    const usage = office();
    await usage.report(Date.now());

    // A later run: a session forked today from October's, and a new one.
    writeFileSync(
      join(project, 'sid-2.jsonl'),
      assistant('a', 'sid-2', { timestamp: october }) + assistant('c', 'sid-2')
    );
    writeFileSync(join(project, 'sid-3.jsonl'), assistant('d', 'sid-3'));
    const seenRead: string[] = [];
    const report = await office(seenRead).report(Date.now());
    expect(report.allTime.requests).toBe(3);
    expect(new Set(seenRead)).toEqual(new Set([...monthsFor(Date.now()), '2026-10']));
  });

  it('keeps each session in the month it started', async () => {
    writeFileSync(transcript, assistant('a', 'sid-1'));
    await run();
    const month = monthsFor(statSync(transcript).birthtimeMs).find((m) =>
      new Date(statSync(transcript).birthtimeMs).toISOString().startsWith(m)
    );
    expect(await new FileUsageStore('claude', cache).months()).toEqual([month]);
  });

  it('adds responses up by day, keeping long prompts apart from short ones', async () => {
    const reader = new ClaudeCodeUsage([root], async () => undefined);
    const big = { input_tokens: 150_000, output_tokens: 10 };
    const haiku = (id: string, usage: Record<string, number>) =>
      assistant(id, 'sid-1', { message: { id: `msg_${id}`, model: 'claude-haiku-5-5', usage } });
    writeFileSync(
      transcript,
      assistant('a', 'sid-1') +
        assistant('b', 'sid-1') +
        haiku('c', big) +
        haiku('d', big) +
        haiku('e', { input_tokens: 10, output_tokens: 10 })
    );
    await reader.refresh();
    const rows = [...reader.entries()].map((e) => [e.model, e.requests]);
    expect(rows).toEqual([
      ['claude-opus-5-5', 2],
      ['claude-haiku-5-5', 2],
      ['claude-haiku-5-5', 1],
    ]);
    // Priced as each response would be: two long prompts at the long rate, one short.
    const usage = new OfficeUsage([reader], undefined, 0);
    const day = (await usage.report(Date.now())).days.at(-1)!;
    expect(day.requests).toBe(5);
    expect(day.cost).toBeCloseTo(
      0.048 + 2 * (0.15 * 0.5 + 10 * 2.5e-6) + 10 * 0.1e-6 + 10 * 0.5e-6
    );
  });
});

describe('the board kept between runs', () => {
  beforeEach(() => {
    process.env.AGENTOPIA_HOME = dir;
  });

  afterEach(() => {
    delete process.env.AGENTOPIA_HOME;
  });

  it('reports the sessions read so far during a long read, newest first, keeping each month', async () => {
    const ids = [0, 1, 2].map((i) => {
      const { id } = createSession('claude', []);
      appendFileSync(
        busPath(id),
        `${JSON.stringify({ ts: Date.now(), ev: 'UserPromptSubmit', sid: `sid-${i}`, msg: `Task ${i}` })}\n`
      );
      return id;
    });
    const cacheDir = join(dir, 'cache', 'board');
    const board = new RecordedBoard([], cacheDir, 0);
    const first = await board.report(Date.now());
    const shown = Object.values(first.stages).flat().length;
    expect(first.loading).toEqual({ done: shown, total: ids.length });
    let last = first;
    while (last.loading) {
      last = await board.report(Date.now());
    }
    expect(Object.values(last.stages).flat()).toHaveLength(ids.length);
    const month = new Date().toISOString().slice(0, 7);
    expect(
      Object.keys(JSON.parse(readFileSync(join(cacheDir, `${month}.json`), 'utf8')).buses).sort()
    ).toEqual([...ids].sort());
  });

  it('reads only the sessions written within its window, and an old one again once resumed', async () => {
    const write = (msg: string): string => {
      const { id } = createSession('claude', []);
      appendFileSync(
        busPath(id),
        `${JSON.stringify({ ts: Date.now(), ev: 'UserPromptSubmit', sid: msg, msg })}\n`
      );
      return id;
    };
    write('Fix the login bug');
    const old = write('Tidy the old tests');
    const now = Date.now();
    const longAgo = (now - BOARD_WINDOW_MS - 24 * 60 * 60 * 1000) / 1000;
    utimesSync(busPath(old), longAgo, longAgo);
    const cacheDir = join(dir, 'cache', 'board');
    const board = new RecordedBoard([], cacheDir, 0);
    const names = async (at: number): Promise<Array<string | undefined>> => {
      let report = await board.report(at);
      while (report.loading) {
        report = await board.report(at);
      }
      expect(report.since).toBe(at - BOARD_WINDOW_MS);
      return Object.values(report.stages).flatMap((cards) => cards.map((c) => c.name));
    };
    expect(await names(now)).toEqual(['Fix the login bug']);
    const kept = readdirSync(cacheDir)
      .filter((name) => name !== 'archives.json')
      .flatMap((name) => Object.keys(JSON.parse(readFileSync(join(cacheDir, name), 'utf8')).buses));
    expect(kept).not.toContain(old);

    // Resumed: it is back on the board at the next full look.
    appendFileSync(busPath(old), '\n');
    expect((await names(now + BOARD_FULL_SCAN_MS)).sort()).toEqual([
      'Fix the login bug',
      'Tidy the old tests',
    ]);
  });

  it('reads a bus again only once it has changed', async () => {
    const { id } = createSession('claude', []);
    appendFileSync(
      busPath(id),
      `${JSON.stringify({ ts: Date.now(), ev: 'UserPromptSubmit', sid: 'sid-1', msg: 'Fix the login bug' })}\n`
    );
    // On a whole second, which setting the time back to keeps exactly.
    utimesSync(busPath(id), 1_800_000_000, 1_800_000_000);
    const cachePath = join(dir, 'cache', 'board');
    const names = async (): Promise<Array<string | undefined>> => {
      const report = await new RecordedBoard([], cachePath).report(Date.now());
      return Object.values(report.stages).flatMap((cards) => cards.map((c) => c.name));
    };
    expect(await names()).toEqual(['Fix the login bug']);

    // Unchanged as far as a stat can tell: what was kept is shown, not the bytes.
    scrambleStart(busPath(id), Infinity);
    expect(await names()).toEqual(['Fix the login bug']);

    // Written to: read again, and now there is nothing readable in it.
    appendFileSync(busPath(id), '\n');
    expect(await names()).toEqual([]);
  });
});
