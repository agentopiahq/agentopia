import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

import { CODEX_SCENARIOS, CodexHook } from '../__stories__/lib/codexScenarios';

/** Every hook the Codex plugin wires, from its own hooks.json. */
const wired = Object.keys(
  (
    JSON.parse(
      readFileSync(join(process.cwd(), '../../plugins/codex/hooks/hooks.json'), 'utf8')
    ) as { hooks: Record<string, unknown> }
  ).hooks
);

const kebab = (name: string): string => name.replace(/(?<!^)(?=[A-Z])/g, '-').toLowerCase();
const kinds = (hook: CodexHook): string[] =>
  CODEX_SCENARIOS[hook]().events.map((timed) => timed.event.kind);

describe('the Codex stories', () => {
  it.each(wired)('give the %s hook a scene and a story file', (hook) => {
    expect(Object.keys(CODEX_SCENARIOS)).toContain(hook);
    expect(existsSync(join(process.cwd(), `src/__stories__/codex/${kebab(hook)}.stories.ts`))).toBe(
      true
    );
  });

  it.each([
    ['SessionStart', 'session.start'],
    ['SessionEnd', 'session.end'],
    ['UserPromptSubmit', 'turn.user'],
    ['PreToolUse', 'tool.start'],
    ['PostToolUse', 'tool.end'],
    ['PermissionRequest', 'approval.request'],
    ['PreCompact', 'context.compact'],
    ['PostCompact', 'context.compacted'],
    ['SubagentStart', 'worker.start'],
    ['SubagentStop', 'worker.stop'],
    ['Stop', 'turn.stop'],
    ['Interrupt', 'turn.stop'],
    ['PostModelRequest', 'notify'],
  ] as const)('stage %s through the Codex adapter as %s', (hook, kind) => {
    expect(kinds(hook)).toContain(kind);
  });

  it('stage nothing for PreModelRequest but the session it is in', () => {
    expect(kinds('PreModelRequest')).toEqual(['session.start']);
  });

  it('tag every event as Codex', () => {
    const harnesses = new Set(
      Object.values(CODEX_SCENARIOS).flatMap((scene) =>
        scene().events.map((timed) => timed.harness)
      )
    );
    expect([...harnesses]).toEqual(['codex']);
  });
});
