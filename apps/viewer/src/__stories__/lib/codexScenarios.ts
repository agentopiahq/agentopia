import { LEAD_WORKER, RawRecord, normalizeCodex } from '@agentopia/core';

import { Scenario, TimedEvent } from './harness';

/**
 * The Codex section's scenes, one per hook Codex fires: each is written as
 * the records Codex's emitter writes to the bus (`PreToolUse` with a shell
 * command, `Interrupt`, a failed `PostModelRequest`), and turned into events
 * by the real Codex adapter, so a story shows what that hook stages on the
 * floor, by Codex's own leads and helpers.
 */

const EPOCH = 1_000_000;
const SESSION = 'codex-story';
const HELPER = 'a1';

/** One Codex hook record at `at`, as the adapter reads it; nothing for a hook that stages nothing. */
function hook(at: number, ev: string, over: Partial<RawRecord> = {}): TimedEvent[] {
  const event = normalizeCodex({ ts: EPOCH + at, ev, h: 'codex', sid: SESSION, ...over });
  return event ? [{ at, event, harness: 'codex' }] : [];
}

const start = (): TimedEvent[] => hook(0, 'SessionStart', { src: 'startup', model: 'gpt-6-luna' });

/** A call Codex makes, as its hooks name it, and the line it shows. */
export interface CodexCall {
  tool: string;
  detail: string;
}

/** The calls a story can pick from, by what they read as: the shell is read by its command. */
export const CODEX_CALLS: Readonly<Record<string, CodexCall>> = {
  'cat (read)': { tool: 'exec_command', detail: 'cat src/director.ts' },
  'rg (search)': { tool: 'exec_command', detail: 'rg stationForTool' },
  'yarn test (execute)': { tool: 'exec_command', detail: 'yarn test' },
  'apply_patch (edit)': { tool: 'apply_patch', detail: 'renderer.ts' },
  'web_search (fetch)': { tool: 'web_search', detail: 'pixijs docs' },
  'update_plan (think)': { tool: 'update_plan', detail: 'plan the fix' },
  'spawn_agent (think)': { tool: 'spawn_agent', detail: 'explorer' },
  'view_image (read)': { tool: 'view_image', detail: 'screenshot.png' },
};
export const CODEX_CALL_NAMES = Object.keys(CODEX_CALLS);

/** A call's start and its end, `ok` or with a nonzero exit. */
function call(at: number, ms: number, which: CodexCall, ok = true, id = 'call-1'): TimedEvent[] {
  const fields = { tool: which.tool, detail: which.detail, tuid: id };
  return [...hook(at, 'PreToolUse', fields), ...hook(at + ms, 'PostToolUse', { ...fields, ok })];
}

const TESTS = CODEX_CALLS['yarn test (execute)'];

export const CODEX_SCENARIOS = {
  SessionStart: (): Scenario => ({
    events: start(),
    watch: LEAD_WORKER,
    durationMs: 6000,
    isMain: (a) => a?.state === 'thinking',
  }),

  SessionEnd: (): Scenario => ({
    events: [...start(), ...hook(800, 'SessionEnd', { src: 'other' })],
    watch: LEAD_WORKER,
    durationMs: 5000,
    phaseStartMs: 800,
    isMain: (a) => a?.state === 'idle',
  }),

  // A long pause first, so the prompt has a dozing lead to wake.
  UserPromptSubmit: (): Scenario => ({
    events: [
      ...start(),
      ...hook(300, 'Stop'),
      ...hook(50_000, 'UserPromptSubmit', { msg: 'fix the flaky test', pid: 'turn-2' }),
    ],
    watch: LEAD_WORKER,
    durationMs: 56_000,
    speed: 6,
    phaseStartMs: 50_000,
    isMain: (a) => a?.state === 'thinking',
  }),

  PreToolUse: (name = CODEX_CALL_NAMES[0]): Scenario => ({
    events: [...start(), ...call(400, 3000, CODEX_CALLS[name])],
    watch: LEAD_WORKER,
    durationMs: 10_000,
    phaseStartMs: 400,
  }),

  // Codex has no failure hook: a call whose output ends on a nonzero exit is one.
  PostToolUse: (ok = false, name = CODEX_CALL_NAMES[2]): Scenario => ({
    events: [...start(), ...call(400, 2000, CODEX_CALLS[name], ok)],
    watch: LEAD_WORKER,
    durationMs: 10_000,
    phaseStartMs: 2400,
    isMain: ok ? undefined : (a) => a?.state === 'slump',
  }),

  // Asked to run the tests: the lead walks over and asks, you say yes, it runs.
  PermissionRequest: (): Scenario => ({
    events: [
      ...start(),
      ...hook(300, 'PreToolUse', { tool: TESTS.tool, detail: TESTS.detail, tuid: 'ask-1' }),
      ...hook(400, 'PermissionRequest', { tool: TESTS.tool, detail: TESTS.detail, tuid: 'ask-1' }),
      ...hook(6500, 'PostToolUse', {
        tool: TESTS.tool,
        detail: TESTS.detail,
        tuid: 'ask-1',
        ok: true,
      }),
    ],
    watch: LEAD_WORKER,
    durationMs: 13_000,
    phaseStartMs: 400,
  }),

  PreCompact: (): Scenario => compact(2800),
  PostCompact: (): Scenario => compact(7000),

  SubagentStart: (): Scenario => ({
    events: [...start(), ...hook(400, 'SubagentStart', { aid: HELPER, atype: 'explorer' })],
    watch: HELPER,
    durationMs: 8000,
    phaseStartMs: 400,
    isMain: (a) => a?.state === 'walking',
  }),

  SubagentStop: (): Scenario => ({
    events: [
      ...start(),
      ...hook(200, 'SubagentStart', { aid: HELPER, atype: 'explorer' }),
      ...hook(4500, 'SubagentStop', {
        aid: HELPER,
        atype: 'explorer',
        msg: 'README.md has 3 lines.',
      }),
    ],
    watch: HELPER,
    durationMs: 10_000,
    phaseStartMs: 4500,
    isMain: (a) => a?.state === 'walking',
  }),

  Stop: (): Scenario => ({
    events: [
      ...start(),
      ...call(300, 1800, CODEX_CALLS['apply_patch (edit)']),
      ...hook(2400, 'Stop', { msg: 'done — tests are green' }),
    ],
    watch: LEAD_WORKER,
    durationMs: 40_000,
    speed: 4,
    phaseStartMs: 2400,
    isMain: (a) => a?.state === 'waiting',
  }),

  // Stopped by you mid-turn: the turn is over there, as a Stop would end it.
  Interrupt: (): Scenario => ({
    events: [...start(), ...call(300, 1800, TESTS), ...hook(2400, 'Interrupt')],
    watch: LEAD_WORKER,
    durationMs: 40_000,
    speed: 4,
    phaseStartMs: 2400,
    isMain: (a) => a?.state === 'waiting',
  }),

  // Only a model request that failed is staged, as a word on the desk; the rest set the turn's pace.
  PreModelRequest: (): Scenario => ({
    events: [...start(), ...hook(600, 'PreModelRequest')],
    watch: LEAD_WORKER,
    durationMs: 4000,
    phaseStartMs: 600,
    isMain: () => false,
  }),

  PostModelRequest: (): Scenario => ({
    events: [
      ...start(),
      ...hook(600, 'PostModelRequest', { src: 'failed', msg: 'model request failed' }),
    ],
    watch: LEAD_WORKER,
    durationMs: 4000,
    phaseStartMs: 600,
    isMain: () => false,
  }),
};

/** A helper at work while the lead packs its context down, then picks up again. */
function compact(phaseStartMs: number): Scenario {
  return {
    events: [
      ...start(),
      ...hook(300, 'SubagentStart', { aid: HELPER, atype: 'explorer' }),
      ...hook(2800, 'PreCompact', { src: 'auto' }),
      ...hook(7000, 'PostCompact'),
    ],
    watch: LEAD_WORKER,
    durationMs: 15_000,
    phaseStartMs,
  };
}

export type CodexHook = keyof typeof CODEX_SCENARIOS;
