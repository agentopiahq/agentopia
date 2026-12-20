import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { CLAUDE_CODE, CODEX, agentBin, codexHookArgs, harnessFor, harnessIds } from '../harness';

describe('harness registry', () => {
  it.each([
    ['claude', CLAUDE_CODE],
    ['codex', CODEX],
  ])('resolves %s', (id, harness) => {
    expect(harnessFor(id)).toBe(harness);
  });

  it.each([['gemini'], ['']])('returns null for the unsupported agent %s', (id) => {
    expect(harnessFor(id)).toBeNull();
  });

  it('lists the agents it can launch', () => {
    expect(harnessIds()).toEqual(['claude', 'codex']);
  });
});

describe('claude launch args', () => {
  it('injects the plugin for this session only and passes the rest through', () => {
    expect(CLAUDE_CODE.launchArgs('/p/claude', ['--effort', 'high'])).toEqual([
      '--plugin-dir',
      '/p/claude',
      '--effort',
      'high',
    ]);
  });

  it('works with no user arguments', () => {
    expect(CLAUDE_CODE.launchArgs('/p/claude', [])).toEqual(['--plugin-dir', '/p/claude']);
  });
});

describe('codex launch args', () => {
  const PLUGIN_DIR = resolve(__dirname, '../../../../plugins/codex');

  it('wires every event the plugin hooks into this run, then passes the rest through', () => {
    const args = CODEX.launchArgs(PLUGIN_DIR, ['exec', 'hi']);
    const hooks = args.filter((_, i) => args[i - 1] === '-c');

    expect(args.slice(-2)).toEqual(['exec', 'hi']);
    expect(hooks).toHaveLength(14);
    expect(hooks[0]).toBe(
      `hooks.SessionStart=[{hooks=[{type="command",command=${JSON.stringify(
        `node "${join(PLUGIN_DIR, 'hooks/emit.mjs')}"`
      )},timeout=5}]}]`
    );
    expect(hooks.find((h) => h.startsWith('hooks.SessionEnd='))).toContain('timeout=3');
  });

  it('wires nothing from a folder with no hooks', () => {
    expect(codexHookArgs('/nowhere')).toEqual([]);
  });
});

describe('agentBin', () => {
  it('finds a binary off the PATH where the harness says it may be', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agentopia-bin-'));
    const bin = join(dir, 'codex');
    writeFileSync(bin, '');
    try {
      const harness = { ...CODEX, bin: 'agentopia-no-such-binary', binPaths: () => [bin] };
      expect(agentBin(harness)).toBe(bin);
      expect(agentBin({ ...harness, binPaths: () => ['/nowhere/codex'] })).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
