import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { codexToolKind, commandKind, normalizeCodex } from '../adapters/codex';
import { RawRecord, isSessionHeader, parseRecords } from '../bus';
import { codexContext } from '../context';
import { LEAD_WORKER } from '../events';
import { BusReader } from '../reader';
import { emptySession, reduce } from '../state';
import { CODEX_PRICES, LEAD_AGENT, UsageLineContext, codexUsage, costIn } from '../usage';

const FIXTURE = join(__dirname, '..', '..', 'fixtures', '07-codex-session.jsonl');
const lines = (): string[] => readFileSync(FIXTURE, 'utf8').trim().split('\n');

const record = (over: Partial<RawRecord>): RawRecord => ({
  ev: 'PreToolUse',
  ts: 1,
  sid: 's',
  ...over,
});

describe('normalizeCodex', () => {
  it('replays a recorded Codex session through to closed', () => {
    const events = new BusReader(normalizeCodex).pushAll(lines());
    const state = events.reduce((acc, { event }) => reduce(acc, event), emptySession());

    expect(events.map(({ event }) => event.kind)).toEqual([
      'session.start',
      'turn.user',
      ...Array(10).fill(expect.stringMatching(/^tool\./)),
      'worker.start',
      'tool.start',
      'tool.start',
      'tool.end',
      'worker.stop',
      'tool.end',
      'turn.stop',
      'session.end',
    ]);
    expect(state.phase).toBe('closed');
    expect(state.counters.byKind).toMatchObject({ search: 1, read: 2, edit: 2 });
  });

  it('puts the subagent’s work on its own desk and the spawn on the lead’s', () => {
    const events = new BusReader(normalizeCodex).pushAll(lines()).map(({ event }) => event);
    const spawn = events.find((e) => e.tool?.name === 'spawn_agent');
    const helper = events.find((e) => e.kind === 'worker.start');
    const wc = events.find((e) => e.tool?.detail === 'wc -l README.md');

    expect(spawn?.worker).toBe(LEAD_WORKER);
    expect(helper?.worker).not.toBe(LEAD_WORKER);
    expect(wc?.worker).toBe(helper?.worker);
  });

  it('keeps the fixture header-first', () => {
    const records = parseRecords(lines().join('\n'));
    expect(isSessionHeader(records[0]!)).toBe(true);
  });

  it.each([
    ['Interrupt', record({ ev: 'Interrupt' }), 'turn.stop'],
    ['a failed model request', record({ ev: 'PostModelRequest', src: 'failed' }), 'notify'],
    ['a completed model request', record({ ev: 'PostModelRequest', src: 'completed' }), null],
    ['a model request starting', record({ ev: 'PreModelRequest' }), null],
    [
      'a failed call',
      record({ ev: 'PostToolUse', tool: 'Bash', detail: 'false', ok: false }),
      'tool.end',
    ],
  ])('maps %s', (_name, raw, kind) => {
    expect(normalizeCodex(raw)?.kind ?? null).toBe(kind);
  });

  it('marks an interrupt and a failed call', () => {
    expect(normalizeCodex(record({ ev: 'Interrupt' }))?.meta?.interrupted).toBe(true);
    expect(
      normalizeCodex(record({ ev: 'PostToolUse', tool: 'Bash', detail: 'false', ok: false }))?.tool
        ?.status
    ).toBe('failed');
  });
});

describe('codex tool kinds', () => {
  it.each([
    ['ls -la', 'search'],
    ['rg -n TODO src', 'search'],
    ['git grep foo', 'search'],
    ['cat README.md', 'read'],
    ["sed -n '1,20p' a.ts", 'read'],
    ["sed -i 's/a/b/' a.ts", 'execute'],
    ['yarn test', 'execute'],
    ['FOO=1 cat x', 'read'],
    ['cd src && rg foo', 'search'],
  ])('reads %j as %s', (command, kind) => {
    expect(commandKind(command)).toBe(kind);
  });

  it.each([
    ['apply_patch', 'edit'],
    ['view_image', 'read'],
    ['web_search', 'fetch'],
    ['collaborationspawn_agent', 'think'],
    ['update_plan', 'think'],
    ['mcp__linear__list_issues', 'other'],
  ])('maps the %s tool to %s', (tool, kind) => {
    expect(codexToolKind(record({ tool }))).toBe(kind);
  });
});

/** A rollout file's lines, shaped the way Codex writes them. */
const rollout = {
  meta: (id: string, spawned?: string) =>
    JSON.stringify({
      timestamp: '2026-12-19T17:56:00.000Z',
      type: 'session_meta',
      payload: {
        id,
        session_id: 'root',
        cwd: '/work/demo',
        base_instructions: { text: 'x'.repeat(4000) },
        ...(spawned
          ? { source: { subagent: { thread_spawn: { agent_role: spawned } } } }
          : { source: 'exec' }),
      },
    }),
  turn: (model: string) =>
    JSON.stringify({
      timestamp: '2026-12-19T17:56:01.000Z',
      type: 'turn_context',
      payload: { model, cwd: '/work/demo' },
    }),
  usage: (thread: string, response: string, usage: Record<string, number>) =>
    JSON.stringify({
      timestamp: '2026-12-19T17:56:02.000Z',
      type: 'token_usage_record',
      payload: { thread_id: thread, session_id: 'root', response_id: response, usage },
    }),
  item: (payload: Record<string, unknown>) =>
    JSON.stringify({ timestamp: '2026-12-19T17:56:01.500Z', type: 'response_item', payload }),
};

describe('codexUsage', () => {
  const read = (line: string, context: UsageLineContext) => {
    const fact = codexUsage.read(line, context);
    return fact?.kind === 'usage' ? fact.entry : null;
  };

  it('counts a response under the model its turn named, cached input apart', () => {
    const context: UsageLineContext = {};
    expect(read(rollout.meta('root'), context)).toBeNull();
    expect(read(rollout.turn('gpt-6-luna'), context)).toBeNull();
    const entry = read(
      rollout.usage('root', 'resp_1', {
        input_tokens: 12000,
        cached_input_tokens: 10000,
        output_tokens: 300,
      }),
      context
    );
    expect(entry).toMatchObject({
      harness: 'codex',
      key: 'resp_1',
      session: 'root',
      agent: LEAD_AGENT,
      model: 'gpt-6-luna',
      cwd: '/work/demo',
      tokens: { input: 2000, cacheRead: 10000, output: 300, cacheWrite5m: 0 },
    });
  });

  it('counts a spawned thread’s responses under its role, in the root session', () => {
    const context: UsageLineContext = {};
    read(rollout.meta('child', 'explorer'), context);
    // The parent's history, copied into the child's file, names no spawn.
    read(rollout.meta('root'), context);
    read(rollout.turn('gpt-6-luna'), context);
    expect(
      read(rollout.usage('child', 'resp_2', { input_tokens: 10, output_tokens: 1 }), context)
    ).toMatchObject({ session: 'root', agent: 'explorer' });
  });

  it('skips usage before any turn has named its model', () => {
    expect(read(rollout.usage('root', 'r', { input_tokens: 1 }), {})).toBeNull();
  });

  it('prices OpenAI models, long prompts at the long rate', () => {
    const tokens = (input: number) => ({
      input,
      output: 0,
      cacheWrite5m: 0,
      cacheWrite1h: 0,
      cacheRead: 0,
    });
    expect(costIn(CODEX_PRICES, 'gpt-6-luna', tokens(100_000))).toBeCloseTo(0.01);
    expect(costIn(CODEX_PRICES, 'gpt-6-luna', tokens(1_000_000))).toBeCloseTo(0.2);
  });
});

describe('codexContext', () => {
  it('measures the latest response and splits it by what filled the window', () => {
    const fold = codexContext.fold('root');
    [
      rollout.meta('root'),
      rollout.turn('gpt-6-luna'),
      JSON.stringify({
        timestamp: '2026-12-19T17:56:00.500Z',
        type: 'event_msg',
        payload: { type: 'task_started', model_context_window: 258400 },
      }),
      rollout.item({
        type: 'message',
        role: 'developer',
        content: [{ type: 'input_text', text: 'y'.repeat(4000) }],
      }),
      rollout.item({
        type: 'message',
        role: 'user',
        content: [{ type: 'input_text', text: 'Fix the bug please' }],
      }),
      JSON.stringify({
        timestamp: '2026-12-19T17:56:00.600Z',
        type: 'event_msg',
        payload: { type: 'item_completed', item: { type: 'UserMessage' } },
      }),
      rollout.usage('root', 'r1', { input_tokens: 5000, output_tokens: 100 }),
      rollout.item({ type: 'function_call', name: 'exec', arguments: 'z'.repeat(400) }),
      rollout.item({ type: 'function_call_output', output: 'o'.repeat(4000) }),
      rollout.usage('root', 'r2', { input_tokens: 6200, output_tokens: 200 }),
      // A helper's response, copied in: not this thread's context.
      rollout.usage('child', 'r3', { input_tokens: 99999, output_tokens: 1 }),
    ].forEach((line) => fold.take(line));

    const report = fold.report();
    expect(report).toMatchObject({
      harness: 'codex',
      session: 'root',
      model: 'gpt-6-luna',
      used: 6400,
      window: 258400,
      turns: 1,
      peak: 6400,
    });
    const parts = Object.fromEntries(report!.slices.map((s) => [s.part, s.tokens]));
    expect(Object.values(parts).reduce((a, b) => a + b, 0)).toBe(6400);
    expect(parts.tools).toBeGreaterThan(2000);
    expect(parts.results).toBeGreaterThan(500);
  });

  it('reports nothing before the first response', () => {
    const fold = codexContext.fold('root');
    fold.take(rollout.meta('root'));
    expect(fold.report()).toBeNull();
  });
});
