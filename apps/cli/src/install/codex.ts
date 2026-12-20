import { existsSync, readFileSync, readdirSync, rmSync, rmdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { agentopiaHome } from '../paths';
import { codexHome } from '../usage/codex';
import { VERSION } from '../version';
import { AgentRunner } from './claude';
import { InstallState, PluginInstaller, Step, runAgent } from './installer';
import { planStage, writeStage } from './stage';

/** The marketplace's name, the plugin's, and so the id Codex knows it by. */
const MARKETPLACE = 'agentopia';
const PLUGIN = 'agentopia';
export const CODEX_PLUGIN_ID = `${PLUGIN}@${MARKETPLACE}`;

function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

/**
 * The `[plugins."<id>"]` tables in Codex's `config.toml`, and whether each
 * is switched on: all this needs of the file, read without a TOML parser.
 */
export function codexPluginTables(toml: string): Map<string, boolean> {
  const out = new Map<string, boolean>();
  let current: string | null = null;
  for (const raw of toml.split('\n')) {
    const line = raw.trim();
    const table = /^\[(.+)\]$/.exec(line);
    if (table) {
      const plugin = /^plugins\."([^"]+)"$/.exec(table[1].trim());
      current = plugin ? plugin[1] : null;
      if (current) {
        out.set(current, false);
      }
    } else if (current) {
      const enabled = /^enabled\s*=\s*(true|false)\b/.exec(line);
      if (enabled) {
        out.set(current, enabled[1] === 'true');
      }
    }
  }
  return out;
}

/**
 * Installs the plugin into Codex from a local marketplace, Codex's own
 * mechanism (`codex plugin marketplace add`, `codex plugin add`), so it shows
 * (and can be switched off) in `/plugins`, and loads in the CLI and the app
 * alike.
 *
 * The marketplace is a directory under the agentopia home holding
 * `.agents/plugins/marketplace.json` and the staged plugin beside it. Codex
 * copies the plugin into its cache, a folder per version, and installing
 * again over a new version replaces it. Codex runs a plugin's hooks only once
 * the user trusts them in `/hooks`, and again after they change.
 */
export class CodexInstaller implements PluginInstaller {
  readonly harness = 'codex';
  readonly settingsFiles = 'hooks.json or config.toml';
  readonly afterInstall =
    "Codex runs a plugin's hooks only once you trust them: open /hooks in Codex " +
    "(Settings > Hooks in the app) and trust agentopia's, and again after each update.";

  removeCommand(id: string): string {
    return `codex plugin remove ${id}`;
  }

  constructor(
    private readonly plugin: { manifest: string; hooks: string },
    private readonly run: AgentRunner = (args) => runAgent('codex', args),
    private readonly home: () => string = () => codexHome()
  ) {}

  /** The marketplace directory agentopia owns. */
  marketplaceDir(): string {
    return join(agentopiaHome(), 'plugins', this.harness);
  }

  private stage(pluginDir: string, nodePath: string) {
    return planStage({
      from: pluginDir,
      manifest: this.plugin.manifest,
      hooks: this.plugin.hooks,
      nodePath,
      version: VERSION,
    });
  }

  desiredVersion(pluginDir: string, nodePath: string): string {
    return this.stage(pluginDir, nodePath).version;
  }

  /** The version Codex has in its cache for a plugin id, from the manifest it copied. */
  private cachedVersion(id: string): string | null {
    const [plugin, marketplace] = id.split('@');
    const dir = join(this.home(), 'plugins', 'cache', marketplace ?? '', plugin ?? '');
    let versions: string[];
    try {
      versions = readdirSync(dir).sort();
    } catch {
      return null;
    }
    for (const version of versions.reverse()) {
      const text = readText(join(dir, version, this.plugin.manifest));
      if (text) {
        try {
          const manifest = JSON.parse(text) as { version?: unknown };
          return typeof manifest.version === 'string' ? manifest.version : version;
        } catch {
          return version;
        }
      }
    }
    return null;
  }

  state(): InstallState {
    const tables = codexPluginTables(readText(join(this.home(), 'config.toml')) ?? '');
    const version = tables.has(CODEX_PLUGIN_ID) ? this.cachedVersion(CODEX_PLUGIN_ID) : null;
    const installed = tables.has(CODEX_PLUGIN_ID) && version !== null;
    return {
      installed,
      enabled: installed && tables.get(CODEX_PLUGIN_ID) === true,
      version,
      elsewhere: [...tables]
        .filter(([id, on]) => id.startsWith(`${PLUGIN}@`) && id !== CODEX_PLUGIN_ID && on)
        .map(([id]) => id)
        .filter((id) => this.cachedVersion(id) !== null)
        .sort(),
    };
  }

  /**
   * Events whose hooks Codex has no trust recorded for, in its `config.toml`
   * (`[hooks.state."<plugin>:hooks/hooks.json:<event>:0:0"]`, written when
   * the user trusts them in /hooks). A trust given before an update no longer
   * matches the hooks, and Codex asks again: only Codex can tell, by hash.
   */
  unreviewedHooks(): string[] {
    if (!this.state().installed) {
      return [];
    }
    const toml = readText(join(this.home(), 'config.toml')) ?? '';
    const trusted = new Set<string>();
    let current: string | null = null;
    for (const raw of toml.split('\n')) {
      const line = raw.trim();
      const table = /^\[hooks\.state\."([^"]+)"\]$/.exec(line);
      if (table) {
        current = table[1] ?? null;
      } else if (line.startsWith('[')) {
        current = null;
      } else if (current && /^trusted_hash\s*=/.test(line)) {
        trusted.add(current);
      }
      const inline = /^hooks\.state\."([^"]+)"\.trusted_hash\s*=/.exec(line);
      if (inline?.[1]) {
        trusted.add(inline[1]);
      }
    }
    const events = Object.keys(this.wiredEvents());
    return events.filter(
      (event) => !trusted.has(`${CODEX_PLUGIN_ID}:${this.plugin.hooks}:${hookLabel(event)}:0:0`)
    );
  }

  /** The events the installed plugin's hooks file wires, from Codex's cached copy. */
  private wiredEvents(): Record<string, unknown> {
    const dir = join(this.home(), 'plugins', 'cache', MARKETPLACE, PLUGIN);
    try {
      const version = readdirSync(dir).sort().reverse()[0];
      const text = version ? readText(join(dir, version, this.plugin.hooks)) : null;
      return (text ? (JSON.parse(text) as { hooks?: Record<string, unknown> }).hooks : {}) ?? {};
    } catch {
      return {};
    }
  }

  /** Events whose hooks, in Codex's own `hooks.json` or `config.toml`, run an agentopia emitter. */
  strayHooks(): string[] {
    const stray = new Set<string>();
    const json = readText(join(this.home(), 'hooks.json'));
    if (json) {
      try {
        const hooks = (JSON.parse(json) as { hooks?: Record<string, unknown> }).hooks ?? {};
        for (const [event, groups] of Object.entries(hooks)) {
          if (/agentopia[^"]*emit\.mjs|emit\.mjs[^"]*agentopia/.test(JSON.stringify(groups))) {
            stray.add(event);
          }
        }
      } catch {
        // Not JSON: Codex will say so itself.
      }
    }
    let event: string | null = null;
    for (const line of (readText(join(this.home(), 'config.toml')) ?? '').split('\n')) {
      const table = /^\s*\[\[?hooks\.([A-Za-z]+)/.exec(line);
      if (table) {
        event = table[1];
      } else if (/^\s*\[/.test(line)) {
        event = null;
      }
      if (event && /agentopia.*emit\.mjs|emit\.mjs.*agentopia/.test(line)) {
        stray.add(event);
      }
    }
    return [...stray].sort();
  }

  install(pluginDir: string, nodePath: string): Step[] {
    const { files, version } = this.stage(pluginDir, nodePath);
    const before = this.state();
    if (before.installed && before.version === version) {
      return this.enable(before, [
        { label: `${CODEX_PLUGIN_ID} ${version} already installed`, ok: true },
      ]);
    }

    const root = this.marketplaceDir();
    writeStage(join(root, PLUGIN), files);
    writeStage(
      join(root, '.agents', 'plugins'),
      new Map([['marketplace.json', `${JSON.stringify(marketplaceManifest(), null, 2)}\n`]])
    );

    const steps: Step[] = [];
    if (!this.knowsMarketplace()) {
      const add = this.run(['plugin', 'marketplace', 'add', root]);
      steps.push(step(`marketplace ${MARKETPLACE} at ${root}`, add));
      if (!add.ok) {
        return steps;
      }
    }
    const verb = before.installed ? 'update' : 'install';
    const result = this.run(['plugin', 'add', CODEX_PLUGIN_ID]);
    steps.push(step(`${verb} ${CODEX_PLUGIN_ID} ${version}`, result));
    return result.ok ? this.enable(this.state(), steps) : steps;
  }

  /** An install the user switched off is switched back on: adding it again does that. */
  private enable(state: InstallState, steps: Step[]): Step[] {
    if (!state.installed || state.enabled) {
      return steps;
    }
    return [
      ...steps,
      step(`enable ${CODEX_PLUGIN_ID}`, this.run(['plugin', 'add', CODEX_PLUGIN_ID])),
    ];
  }

  uninstall(): Step[] {
    const steps: Step[] = [];
    if (this.state().installed) {
      steps.push(
        step(`uninstall ${CODEX_PLUGIN_ID}`, this.run(['plugin', 'remove', CODEX_PLUGIN_ID]))
      );
    }
    const root = this.marketplaceDir();
    if (this.knowsMarketplace()) {
      steps.push(
        step(
          `remove marketplace ${MARKETPLACE}`,
          this.run(['plugin', 'marketplace', 'remove', MARKETPLACE])
        )
      );
    }
    if (existsSync(root)) {
      rmSync(root, { recursive: true, force: true });
      steps.push({ label: `removed ${root}`, ok: true });
    }
    // The staging root is agentopia's alone; leave no empty folder behind.
    try {
      rmdirSync(dirname(root));
    } catch {
      // Not empty, or already gone.
    }
    return steps;
  }

  private knowsMarketplace(): boolean {
    const toml = readText(join(this.home(), 'config.toml')) ?? '';
    return toml.split('\n').some((line) => line.trim() === `[marketplaces.${MARKETPLACE}]`);
  }
}

/** Codex's name for an event in a hook's trust key: `PreToolUse` → `pre_tool_use`. */
export function hookLabel(event: string): string {
  return event.replace(/(?<=[a-z])(?=[A-Z])/g, '_').toLowerCase();
}

function marketplaceManifest() {
  return {
    name: MARKETPLACE,
    interface: { displayName: 'Agentopia' },
    plugins: [
      {
        name: PLUGIN,
        source: { source: 'local', path: `./${PLUGIN}` },
        policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
        category: 'Productivity',
      },
    ],
  };
}

function step(label: string, result: { ok: boolean; output: string }): Step {
  return result.ok ? { label, ok: true } : { label, ok: false, detail: result.output };
}
