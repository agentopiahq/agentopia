import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { RecordedBoard } from '../board';
import { busPath } from '../paths';
import { createSession } from '../session';
import {
  ClaudeCodeUsage,
  FileUsageCache,
  JsonlFollower,
  OfficeUsage,
  UsageSnapshot,
  decodeSnapshot,
  encodeSnapshot,
} from '../usage';
import { VERSION } from '../version';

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
    expect(first.places()).toEqual([{ path, offset: 8, tail: expect.any(String) }]);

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

describe('usage snapshots', () => {
  const snapshot: UsageSnapshot = {
    entries: [
      {
        harness: 'claude',
        key: 'msg_a:req_a',
        ts: 1_800_000_000_000,
        session: 'sid-1',
        agent: 'lead',
        model: 'claude-opus-5-5',
        tokens: { input: 1, output: 2, cacheWrite5m: 3, cacheWrite1h: 4, cacheRead: 5 },
        cwd: '/Users/me/git/demo',
      },
      {
        harness: 'claude',
        key: 'msg_b:req_b',
        ts: 1_800_000_000_100,
        session: 'sid-1',
        agent: 'Explore',
        model: 'claude-opus-5-5',
        tokens: { input: 6, output: 7, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0 },
        fast: true,
      },
    ],
    sources: [['/t/sid-1.jsonl'], ['/t/sid-1.jsonl', '/t/sid-2.jsonl']],
    titles: [['sid-1', 'Fix the build']],
    cwds: [['sid-1', '/Users/me/git/demo']],
    files: [{ path: '/t/sid-1.jsonl', offset: 120, tail: 'YWJj' }],
  };

  it('comes back as it went in', () => {
    const raw = JSON.parse(JSON.stringify(encodeSnapshot('claude', snapshot)));
    expect(decodeSnapshot('claude', raw)).toEqual(snapshot);
  });

  it.each([
    ['another version', { version: `${VERSION}-other` }],
    ['another harness', { harness: 'codex' }],
    ['another shape', { schema: 0 }],
    ['a damaged entry', { entries: [['msg_a', 'not a time']] }],
  ])('is passed over from %s', (_, patch) => {
    const raw = { ...JSON.parse(JSON.stringify(encodeSnapshot('claude', snapshot))), ...patch };
    expect(decodeSnapshot('claude', raw)).toBeNull();
  });

  it('reads nothing back from a missing or damaged file', async () => {
    const cache = new FileUsageCache(dir);
    expect(await cache.load('claude')).toBeNull();
    writeFileSync(cache.path('claude'), '{"half');
    expect(await cache.load('claude')).toBeNull();
  });
});

describe('usage kept between runs', () => {
  let root: string;
  let transcript: string;

  beforeEach(() => {
    root = join(dir, 'projects');
    const project = join(root, '-Users-me-git-demo');
    mkdirSync(project, { recursive: true });
    transcript = join(project, 'sid-1.jsonl');
  });

  const run = async (cache: FileUsageCache) => {
    const usage = new OfficeUsage(
      [new ClaudeCodeUsage([root], async () => undefined)],
      undefined,
      0,
      cache
    );
    const report = await usage.report(Date.now());
    return report.days[report.days.length - 1];
  };

  it('picks up where the last run left off, priced afresh', async () => {
    const cache = new FileUsageCache(join(dir, 'cache'));
    writeFileSync(
      transcript,
      assistant('a', 'sid-1') +
        `${JSON.stringify({ type: 'custom-title', customTitle: 'Fix the build', sessionId: 'sid-1' })}\n`
    );
    expect((await run(cache)).requests).toBe(1);

    // Only appended to since: what was kept is trusted, and only the new line read.
    scrambleStart(transcript, 40);
    appendFileSync(transcript, assistant('b', 'sid-1'));
    const day = await run(cache);
    expect(day.requests).toBe(2);
    expect(day.cost).toBeCloseTo(0.048);
    expect(day.projects.flatMap((p) => p.sessions).map((s) => s.label)).toEqual(['Fix the build']);
  });

  it('reads a transcript rewritten since again, counting only what it says now', async () => {
    const cache = new FileUsageCache(join(dir, 'cache'));
    writeFileSync(transcript, assistant('a', 'sid-1') + assistant('b', 'sid-1'));
    await run(cache);
    writeFileSync(
      transcript,
      assistant('a', 'sid-1') + assistant('c', 'sid-1') + assistant('d', 'sid-1')
    );
    expect((await run(cache)).requests).toBe(3);
  });

  it('drops a deleted transcript, keeping what another transcript also holds', async () => {
    const cache = new FileUsageCache(join(dir, 'cache'));
    // A resumed session copies the old one's lines into its own transcript.
    const resumed = join(dirname(transcript), 'sid-2.jsonl');
    writeFileSync(transcript, assistant('a', 'sid-1') + assistant('b', 'sid-1'));
    writeFileSync(resumed, assistant('a', 'sid-1') + assistant('c', 'sid-2'));
    const usage = new OfficeUsage(
      [new ClaudeCodeUsage([root], async () => undefined)],
      undefined,
      0,
      cache
    );
    const today = async () => (await usage.report(Date.now())).days.at(-1)!;
    expect((await today()).requests).toBe(3);

    rmSync(transcript);
    // In the same run, and in the next one from what was kept.
    expect((await today()).requests).toBe(2);
    const day = await run(cache);
    expect(day.requests).toBe(2);
    expect(
      day.projects
        .flatMap((p) => p.sessions)
        .map((s) => s.id)
        .sort()
    ).toEqual(['claude:sid-1', 'claude:sid-2']);

    rmSync(resumed);
    expect((await run(cache)).requests).toBe(0);
  });
});

describe('the board kept between runs', () => {
  beforeEach(() => {
    process.env.AGENTOPIA_HOME = dir;
  });

  afterEach(() => {
    delete process.env.AGENTOPIA_HOME;
  });

  it('reads a bus again only once it has changed', async () => {
    const { id } = createSession('claude', []);
    appendFileSync(
      busPath(id),
      `${JSON.stringify({ ts: Date.now(), ev: 'UserPromptSubmit', sid: 'sid-1', msg: 'Fix the login bug' })}\n`
    );
    // On a whole second, which setting the time back to keeps exactly.
    utimesSync(busPath(id), 1_800_000_000, 1_800_000_000);
    const cachePath = join(dir, 'cache', 'board.json');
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
