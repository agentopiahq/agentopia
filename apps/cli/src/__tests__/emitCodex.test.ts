import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const PLUGINS = resolve(__dirname, '../../../../plugins');
const EMITTER = join(PLUGINS, 'codex/hooks/emit.mjs');
const SID = '01a29129-b3b3-7c93-ba82-0d1c4213defb';

let home: string;
let bus: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'agentopia-emit-codex-'));
  bus = join(home, 'bus.jsonl');
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

/** Fire one Codex hook through the Codex plugin's emitter; return the record it wrote. */
function fire(ev: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  spawnSync(process.execPath, [EMITTER], {
    input: JSON.stringify({ hook_event_name: ev, session_id: SID, cwd: '/work/demo', ...extra }),
    env: { HOME: home, AGENTOPIA_BUS: bus },
  });
  const lines = readFileSync(bus, 'utf8').trim().split('\n');
  return JSON.parse(lines[lines.length - 1]!);
}

describe('plugin emitters', () => {
  it('are one file, apart from the harness each stamps', () => {
    const harnesses = readdirSync(PLUGINS, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .filter((name) => {
        try {
          readFileSync(join(PLUGINS, name, 'hooks/emit.mjs'));
          return true;
        } catch {
          return false;
        }
      });
    expect(harnesses).toEqual(expect.arrayContaining(['claude', 'codex']));
    const unstamped = harnesses.map((name) =>
      readFileSync(join(PLUGINS, name, 'hooks/emit.mjs'), 'utf8').replace(
        `const HARNESS = '${name}';`,
        "const HARNESS = '';"
      )
    );
    expect(new Set(unstamped).size).toBe(1);
  });
});

describe('codex emitter', () => {
  it('stamps its records as codex', () => {
    expect(fire('SessionStart', { source: 'startup' })).toMatchObject({
      ev: 'SessionStart',
      h: 'codex',
      src: 'startup',
    });
  });

  it.each([
    [
      'apply_patch, by the first file it touches',
      {
        tool_name: 'apply_patch',
        tool_input: {
          command:
            '*** Begin Patch\n*** Add File: /work/demo/notes.txt\n+hi\n*** Update File: /work/demo/a.ts\n@@\n*** End Patch',
        },
      },
      { tool: 'apply_patch', path: '/work/demo/notes.txt', detail: 'demo/notes.txt +1' },
    ],
    [
      'a shell command, by its command',
      { tool_name: 'Bash', tool_input: { command: 'rg TODO src' } },
      { tool: 'Bash', detail: 'rg TODO src' },
    ],
    [
      'exec_command, by its cmd',
      { tool_name: 'exec_command', tool_input: { cmd: 'cat README.md' } },
      { tool: 'exec_command', detail: 'cat README.md' },
    ],
    [
      'a spawn, by its task and the role it spawns',
      {
        tool_name: 'collaborationspawn_agent',
        tool_input: { task_name: 'explorer', agent_type: 'worker' },
      },
      { detail: 'explorer', spawn: 'worker' },
    ],
    [
      'a plan, by its steps',
      { tool_name: 'update_plan', tool_input: { plan: [{ step: 'a' }, { step: 'b' }] } },
      { detail: '2 steps' },
    ],
  ])('describes %s', (_name, payload, expected) => {
    expect(fire('PreToolUse', { tool_use_id: 'exec-1', ...payload })).toMatchObject(expected);
  });

  it.each([
    ['Exit code: 0\nWall time: 0.1 seconds\nOutput:\n', true],
    ['Exit code: 2\nWall time: 0.1 seconds\nOutput:\nnope', false],
    ['plain output', true],
  ])('reads %j as ok %s', (response, ok) => {
    expect(
      fire('PostToolUse', {
        tool_name: 'apply_patch',
        tool_input: { command: '' },
        tool_response: response,
      }).ok
    ).toBe(ok);
  });

  it('names the session from Codex’s session index, latest name first', () => {
    mkdirSync(join(home, '.codex'), { recursive: true });
    writeFileSync(
      join(home, '.codex/session_index.jsonl'),
      [
        { id: SID, thread_name: 'First name', updated_at: '2026-12-19T00:00:00Z' },
        { id: 'other', thread_name: 'Not this one', updated_at: '2026-12-19T00:00:01Z' },
        { id: SID, thread_name: 'Fix the login page', updated_at: '2026-12-19T00:00:02Z' },
      ]
        .map((record) => JSON.stringify(record))
        .join('\n') + '\n'
    );
    expect(fire('UserPromptSubmit', { prompt: 'hello' })).toMatchObject({
      name: 'Fix the login page',
    });
  });

  it('carries a failed model request’s status and error', () => {
    expect(fire('PostModelRequest', { status: 'failed', error: 'rate limited' })).toMatchObject({
      src: 'failed',
      msg: 'rate limited',
    });
  });
});
