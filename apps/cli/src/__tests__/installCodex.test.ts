import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { CODEX_PLUGIN_ID, CodexInstaller, codexPluginTables, hookLabel } from '../install';

const PLUGIN_DIR = resolve(__dirname, '../../../../plugins/codex');
const PLUGIN = { manifest: '.codex-plugin/plugin.json', hooks: 'hooks/hooks.json' };
const NODE = '/opt/node/bin/node';

let root: string;
let codexHome: string;
const before = process.env.AGENTOPIA_HOME;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'agentopia-codex-install-'));
  codexHome = join(root, 'codex');
  mkdirSync(codexHome, { recursive: true });
  process.env.AGENTOPIA_HOME = join(root, 'agentopia');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  if (before === undefined) {
    delete process.env.AGENTOPIA_HOME;
  } else {
    process.env.AGENTOPIA_HOME = before;
  }
});

/**
 * A stand-in for `codex plugin ...` that keeps Codex's config and cache the
 * way the real one does, so the installer's own reads see its writes.
 */
function fakeCodex() {
  const calls: string[] = [];
  const config = join(codexHome, 'config.toml');
  const toml = () => (existsSync(config) ? readFileSync(config, 'utf8') : '');
  const run = (args: string[]) => {
    calls.push(args.join(' '));
    const [, verb, a, b] = args;
    if (verb === 'marketplace' && a === 'add') {
      writeFileSync(
        config,
        `${toml()}[marketplaces.agentopia]\nsource_type = "local"\nsource = "${b}"\n\n`
      );
    } else if (verb === 'marketplace' && a === 'remove') {
      writeFileSync(config, toml().replace(/\[marketplaces\.agentopia\][^[]*/, ''));
    } else if (verb === 'add') {
      const source = /source = "([^"]+)"/.exec(toml())![1]!;
      const manifest = readFileSync(join(source, 'agentopia', PLUGIN.manifest), 'utf8');
      const version = (JSON.parse(manifest) as { version: string }).version;
      const cache = join(codexHome, 'plugins/cache/agentopia/agentopia', version);
      rmSync(join(codexHome, 'plugins/cache/agentopia/agentopia'), {
        recursive: true,
        force: true,
      });
      mkdirSync(join(cache, '.codex-plugin'), { recursive: true });
      mkdirSync(join(cache, 'hooks'), { recursive: true });
      writeFileSync(join(cache, PLUGIN.manifest), manifest);
      writeFileSync(
        join(cache, PLUGIN.hooks),
        readFileSync(join(source, 'agentopia', PLUGIN.hooks))
      );
      const rest = toml().replace(/\[plugins\."agentopia@agentopia"\][^[]*/, '');
      writeFileSync(config, `${rest}[plugins."agentopia@agentopia"]\nenabled = true\n`);
    } else if (verb === 'remove') {
      rmSync(join(codexHome, 'plugins/cache/agentopia'), { recursive: true, force: true });
      writeFileSync(config, toml().replace(/\[plugins\."agentopia@agentopia"\][^[]*/, ''));
    }
    return { ok: true, output: '' };
  };
  return { calls, run, config };
}

const installer = (run: ReturnType<typeof fakeCodex>['run']) =>
  new CodexInstaller(PLUGIN, run, () => codexHome);

describe('codexPluginTables', () => {
  it('reads each plugin table and whether it is on', () => {
    const tables = codexPluginTables(
      [
        'model = "gpt-6-luna"',
        '[plugins."agentopia@agentopia"]',
        'enabled = true',
        '[plugins."agentopia@openai-curated"]',
        'enabled = false',
        '[plugins."github@openai-curated"]',
        '[projects."/x"]',
        'enabled = true',
      ].join('\n')
    );
    expect([...tables]).toEqual([
      ['agentopia@agentopia', true],
      ['agentopia@openai-curated', false],
      ['github@openai-curated', false],
    ]);
  });
});

describe('CodexInstaller', () => {
  it('stages a local marketplace, adds it, and installs the plugin', () => {
    const codex = fakeCodex();
    const steps = installer(codex.run).install(PLUGIN_DIR, NODE);
    const staged = join(root, 'agentopia/plugins/codex');

    expect(steps.every((step) => step.ok)).toBe(true);
    expect(codex.calls).toEqual([
      `plugin marketplace add ${staged}`,
      `plugin add ${CODEX_PLUGIN_ID}`,
    ]);
    expect(
      JSON.parse(readFileSync(join(staged, '.agents/plugins/marketplace.json'), 'utf8'))
    ).toMatchObject({
      name: 'agentopia',
      plugins: [{ name: 'agentopia', source: { path: './agentopia' } }],
    });
    const hooks = readFileSync(join(staged, 'agentopia', PLUGIN.hooks), 'utf8');
    expect(hooks).toContain(JSON.stringify(NODE).slice(1, -1));
    expect(installer(codex.run).state()).toMatchObject({ installed: true, enabled: true });
  });

  it('does nothing when the same version is installed', () => {
    const codex = fakeCodex();
    installer(codex.run).install(PLUGIN_DIR, NODE);
    codex.calls.length = 0;
    installer(codex.run).install(PLUGIN_DIR, NODE);
    expect(codex.calls).toEqual([]);
  });

  it('updates over another version without adding the marketplace again', () => {
    const codex = fakeCodex();
    installer(codex.run).install(PLUGIN_DIR, NODE);
    codex.calls.length = 0;
    const steps = installer(codex.run).install(PLUGIN_DIR, '/usr/local/bin/node');
    expect(codex.calls).toEqual([`plugin add ${CODEX_PLUGIN_ID}`]);
    expect(steps[0]?.label).toMatch(/^update /);
  });

  it('switches an install the user turned off back on', () => {
    const codex = fakeCodex();
    installer(codex.run).install(PLUGIN_DIR, NODE);
    writeFileSync(
      codex.config,
      readFileSync(codex.config, 'utf8').replace('enabled = true', 'enabled = false')
    );
    expect(installer(codex.run).state().enabled).toBe(false);
    installer(codex.run).install(PLUGIN_DIR, NODE);
    expect(installer(codex.run).state().enabled).toBe(true);
  });

  it('uninstalls the plugin and its marketplace, and leaves no staging behind', () => {
    const codex = fakeCodex();
    installer(codex.run).install(PLUGIN_DIR, NODE);
    codex.calls.length = 0;
    installer(codex.run).uninstall();
    expect(codex.calls).toEqual([
      `plugin remove ${CODEX_PLUGIN_ID}`,
      'plugin marketplace remove agentopia',
    ]);
    expect(existsSync(join(root, 'agentopia/plugins'))).toBe(false);
    expect(installer(codex.run).state()).toMatchObject({ installed: false, version: null });
  });

  it('finds agentopia hooks wired by hand into Codex’s hooks.json and config.toml', () => {
    writeFileSync(
      join(codexHome, 'hooks.json'),
      JSON.stringify({
        hooks: {
          Stop: [
            {
              hooks: [
                { type: 'command', command: 'node /x/agentopia/plugins/claude/hooks/emit.mjs' },
              ],
            },
          ],
          PreToolUse: [{ hooks: [{ type: 'command', command: 'echo hi' }] }],
        },
      })
    );
    writeFileSync(
      join(codexHome, 'config.toml'),
      '[[hooks.SessionStart]]\n[[hooks.SessionStart.hooks]]\ncommand = "node ~/agentopia/plugins/codex/hooks/emit.mjs"\n'
    );
    expect(installer(fakeCodex().run).strayHooks()).toEqual(['SessionStart', 'Stop']);
  });

  it('names the hooks Codex has no trust recorded for', () => {
    const codex = fakeCodex();
    installer(codex.run).install(PLUGIN_DIR, NODE);
    expect(installer(codex.run).unreviewedHooks()).toHaveLength(14);

    const key = (event: string) => `${CODEX_PLUGIN_ID}:hooks/hooks.json:${hookLabel(event)}:0:0`;
    writeFileSync(
      codex.config,
      `${readFileSync(codex.config, 'utf8')}\n[hooks.state."${key('PreToolUse')}"]\ntrusted_hash = "sha256:a"\n` +
        `hooks.state."${key('Stop')}".trusted_hash = "sha256:b"\n`
    );
    const unreviewed = installer(codex.run).unreviewedHooks();
    expect(unreviewed).toHaveLength(12);
    expect(unreviewed).not.toContain('PreToolUse');
    expect(unreviewed).not.toContain('Stop');
  });
});

describe('hookLabel', () => {
  it.each([
    ['PreToolUse', 'pre_tool_use'],
    ['SessionStart', 'session_start'],
    ['Stop', 'stop'],
    ['PostModelRequest', 'post_model_request'],
  ])('labels %s as %s', (event, label) => {
    expect(hookLabel(event)).toBe(label);
  });
});
