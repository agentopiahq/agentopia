import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as zlib from 'node:zlib';

import { CodexContext } from '../context';
import { CodexUsage, OfficeUsage, codexThreadName } from '../usage';

const zstd = zlib as unknown as { zstdCompressSync?: (buf: Buffer) => Buffer };
const ROOT = '01a29129-b3b3-7c93-ba82-0d1c4213defb';
const CHILD = '01a29129-e9ae-7fd3-8b2e-ff408c462b03';

/** A rollout file's lines, as Codex writes them: the thread, its turn's model, its responses. */
function rollout(thread: string, responses: string[], spawned?: string): string {
  const at = new Date().toISOString();
  const line = (type: string, payload: object) =>
    `${JSON.stringify({ timestamp: at, type, payload })}\n`;
  return (
    line('session_meta', {
      id: thread,
      session_id: ROOT,
      cwd: '/Users/me/git/demo',
      source: spawned ? { subagent: { thread_spawn: { agent_role: spawned } } } : 'cli',
    }) +
    line('turn_context', { model: 'gpt-6-luna', cwd: '/Users/me/git/demo' }) +
    line('event_msg', { type: 'task_started', model_context_window: 258400 }) +
    responses
      .map((id) =>
        line('token_usage_record', {
          thread_id: thread,
          session_id: ROOT,
          response_id: id,
          usage: { input_tokens: 1_000_000, cached_input_tokens: 0, output_tokens: 1_000_000 },
        })
      )
      .join('')
  );
}

let home: string;
let day: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'agentopia-codex-usage-'));
  const now = new Date();
  day = join(
    home,
    'sessions',
    String(now.getFullYear()),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0')
  );
  mkdirSync(day, { recursive: true });
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

describe('Codex usage', () => {
  it('counts each thread’s responses once, a helper’s under its role, archives too', async () => {
    writeFileSync(
      join(day, `rollout-2026-12-19T17-55-59-${ROOT}.jsonl`),
      rollout(ROOT, ['r1', 'r2'])
    );
    // The helper's file starts with a copy of its parent's history.
    writeFileSync(
      join(day, `rollout-2026-12-19T17-56-12-${CHILD}.jsonl`),
      rollout(CHILD, ['r3'], 'explorer') + rollout(ROOT, ['r1'])
    );
    writeFileSync(
      join(home, 'session_index.jsonl'),
      `${JSON.stringify({ id: ROOT, thread_name: 'Tidy the README' })}\n`
    );
    if (zstd.zstdCompressSync) {
      mkdirSync(join(home, 'archived_sessions'));
      writeFileSync(
        join(home, 'archived_sessions', 'rollout-2026-12-18T09-00-00-old.jsonl.zst'),
        zstd.zstdCompressSync(Buffer.from(rollout(ROOT, ['r4'])))
      );
    }

    const report = await new OfficeUsage([new CodexUsage(home)], undefined, 0).report(Date.now());
    const today = report.days[report.days.length - 1]!;
    const requests = zstd.zstdCompressSync ? 4 : 3;

    expect(today.requests).toBe(requests);
    // A million in at $0.20 and a million out at $0.75 (the long rate), per response.
    expect(today.cost).toBeCloseTo(0.95 * requests);
    expect(today.agents.map((r) => r.label).sort()).toEqual(['Lead', 'explorer']);
    expect(today.projects.flatMap((p) => p.sessions)).toMatchObject([
      { id: `codex:${ROOT}`, harness: 'codex', label: 'Tidy the README', detail: 'demo' },
    ]);
  });

  it('reads a thread’s name from the session index, the latest one', async () => {
    writeFileSync(
      join(home, 'session_index.jsonl'),
      [
        { id: ROOT, thread_name: 'Old' },
        { id: ROOT, thread_name: 'New' },
      ]
        .map((r) => JSON.stringify(r))
        .join('\n')
    );
    expect(await codexThreadName(ROOT, home)).toBe('New');
    expect(await codexThreadName('missing', home)).toBeUndefined();
  });
});

describe('Codex context', () => {
  it('finds a thread’s rollout by its id and reports its window', async () => {
    writeFileSync(join(day, `rollout-2026-12-19T17-55-59-${ROOT}.jsonl`), rollout(ROOT, ['r1']));
    const report = await new CodexContext(home).report(ROOT);
    expect(report).toMatchObject({ harness: 'codex', session: ROOT, window: 258400 });
    expect(await new CodexContext(home).report('nope')).toBeNull();
  });
});
