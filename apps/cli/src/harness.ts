import { AgentopiaEvent, RawRecord, normalizeClaudeCode, normalizeCodex } from '@agentopia/core';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ClaudeCodeContext, CodexContext, ContextReader } from './context';
import { ClaudeCodeInstaller, CodexInstaller, PluginInstaller, runAgent } from './install';
import { ClaudeLimits, CodexLimits, LimitsReader } from './limits';
import { ClaudeCodeUsage, CodexUsage, UsageReader } from './usage';

/**
 * A supported agent. Adding one is a new entry here plus a sibling directory
 * under `plugins/` — nothing else in the pipeline changes.
 */
export interface Harness {
  /** Also the directory name under `plugins/`. */
  id: string;
  /** The binary users already have on their PATH. */
  bin: string;
  /**
   * Where else the binary may be when it is not on the PATH (inside a
   * desktop app that ships it), absolute, checked in order.
   */
  binPaths?(env?: Record<string, string | undefined>): string[];
  label: string;
  /** Its desktop app's name, where that differs from `label`, for telling users to restart it. */
  app?: string;
  /**
   * Where the harness looks for the plugin's manifest and its hook wiring,
   * relative to `plugins/<id>`. What `agentopia doctor` checks. Every plugin
   * keeps its emitter at `hooks/emit.mjs`, whatever the harness.
   */
  plugin: { manifest: string; hooks: string };
  /** Wrap the user's arguments so the harness loads our plugin for this session. */
  launchArgs(pluginDir: string, userArgs: string[]): string[];
  normalize(record: RawRecord): AgentopiaEvent | null;
  /**
   * A reader for its token usage, for the office's usage board. Left out,
   * the harness's work is animated but not counted.
   */
  usage?(): UsageReader;
  /**
   * A reader for its sessions' context, for the desks' monitors and the
   * breakdown that opens from one. Left out, its desks show no context.
   */
  context?(): ContextReader;
  /**
   * Its standing install (`agentopia install`), which records plain runs of
   * the agent and its desktop app. Left out, only `agentopia <agent>` records.
   */
  installer?(): PluginInstaller;
  /**
   * A reader for its plan's limits (how much of the week, or the session,
   * the subscription has left), for the projection screen. Left out, the
   * screen has no tab for it.
   */
  limits?(): LimitsReader;
  /**
   * Not out yet: left out of every command (install, `start`'s setup,
   * `agentopia <agent>`, doctor, the usage board and the monitors) unless
   * `AGENTOPIA_PREVIEW` names it. Its buses are still read and drawn.
   */
  preview?: boolean;
}

const CLAUDE_PLUGIN = { manifest: '.claude-plugin/plugin.json', hooks: 'hooks/hooks.json' };

export const CLAUDE_CODE: Harness = {
  id: 'claude',
  bin: 'claude',
  label: 'Claude Code',
  app: 'Claude',
  plugin: CLAUDE_PLUGIN,
  launchArgs: (pluginDir, userArgs) => ['--plugin-dir', pluginDir, ...userArgs],
  normalize: normalizeClaudeCode,
  usage: () => new ClaudeCodeUsage(),
  context: () => new ClaudeCodeContext(),
  installer: () => new ClaudeCodeInstaller(CLAUDE_PLUGIN),
  limits: () => new ClaudeLimits(() => agentBin(CLAUDE_CODE)),
};

const CODEX_PLUGIN = { manifest: '.codex-plugin/plugin.json', hooks: 'hooks/hooks.json' };

/**
 * Codex has no flag to load a plugin from a folder, so a wrapped run wires
 * the plugin's hooks in as config overrides (`-c hooks.<Event>=[...]`), one
 * per event its `hooks.json` lists, each running the emitter from the folder.
 */
export function codexHookArgs(pluginDir: string): string[] {
  let events: string[];
  try {
    const wiring = JSON.parse(readFileSync(join(pluginDir, CODEX_PLUGIN.hooks), 'utf8')) as {
      hooks?: Record<string, unknown>;
    };
    events = Object.keys(wiring.hooks ?? {});
  } catch {
    events = [];
  }
  const command = JSON.stringify(`node ${JSON.stringify(join(pluginDir, 'hooks', 'emit.mjs'))}`);
  return events.flatMap((event) => [
    '-c',
    `hooks.${event}=[{hooks=[{type="command",command=${command},timeout=${
      event === 'SessionEnd' || event === 'Interrupt' ? 3 : 5
    }}]}]`,
  ]);
}

export const CODEX: Harness = {
  id: 'codex',
  bin: 'codex',
  label: 'Codex',
  app: 'ChatGPT',
  // The ChatGPT app ships Codex's CLI inside it, and names it in Codex's config.
  binPaths: (env = process.env) =>
    [
      env.CODEX_CLI_PATH ?? '',
      '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex',
      '/Applications/Codex.app/Contents/Resources/codex',
    ].filter(Boolean),
  plugin: CODEX_PLUGIN,
  launchArgs: (pluginDir, userArgs) => [...codexHookArgs(pluginDir), ...userArgs],
  normalize: normalizeCodex,
  usage: () => new CodexUsage(),
  context: () => new CodexContext(),
  installer: () =>
    new CodexInstaller(CODEX_PLUGIN, (args) => runAgent(agentBin(CODEX) ?? 'codex', args)),
  limits: () => new CodexLimits(() => agentBin(CODEX)),
  // Not released yet: AGENTOPIA_PREVIEW=codex turns it on.
  preview: true,
};

export const HARNESSES: Record<string, Harness> = {
  [CLAUDE_CODE.id]: CLAUDE_CODE,
  [CODEX.id]: CODEX,
};

/** Whether a binary is on the PATH. */
export function binaryOnPath(bin: string): boolean {
  const probe = spawnSync(process.platform === 'win32' ? 'where' : 'which', [bin], {
    stdio: 'ignore',
  });
  return probe.status === 0;
}

/**
 * The harness's binary to run: its name when it is on the PATH, else the
 * first of its other places that exists, else null (not installed).
 */
export function agentBin(harness: Harness): string | null {
  if (binaryOnPath(harness.bin)) {
    return harness.bin;
  }
  return harness.binPaths?.().find((path) => existsSync(path)) ?? null;
}

/** Any harness by id, out or not: what reads a bus it recorded. */
export function harnessFor(id: string): Harness | null {
  return HARNESSES[id] ?? null;
}

type Env = Record<string, string | undefined>;

/** Whether a harness is on: every released one, and a preview one `AGENTOPIA_PREVIEW` names (ids, comma-separated). */
export function harnessEnabled(harness: Harness, env: Env = process.env): boolean {
  if (!harness.preview) {
    return true;
  }
  const named = (env.AGENTOPIA_PREVIEW ?? '').split(',').map((id) => id.trim());
  return named.includes(harness.id);
}

/** The harnesses that are on, for every command. */
export function enabledHarnesses(env: Env = process.env): Harness[] {
  return Object.values(HARNESSES).filter((harness) => harnessEnabled(harness, env));
}

/** A harness that is on, by id, for `agentopia <agent>`. */
export function enabledHarness(id: string, env: Env = process.env): Harness | null {
  const harness = harnessFor(id);
  return harness && harnessEnabled(harness, env) ? harness : null;
}

export function harnessIds(env: Env = process.env): string[] {
  return enabledHarnesses(env).map((harness) => harness.id);
}

/** A usage reader for every harness that is on and has one. */
export function usageReaders(env: Env = process.env): UsageReader[] {
  return enabledHarnesses(env).flatMap((h) => (h.usage ? [h.usage()] : []));
}

/** A context reader for every harness that is on and has one. */
export function contextReaders(env: Env = process.env): ContextReader[] {
  return enabledHarnesses(env).flatMap((h) => (h.context ? [h.context()] : []));
}

/** A plan-limits reader for every harness that is on and has one, with the harness's name. */
export function limitsReaders(
  env: Env = process.env
): Array<{ reader: LimitsReader; label: string }> {
  return enabledHarnesses(env).flatMap((h) =>
    h.limits ? [{ reader: h.limits(), label: h.label }] : []
  );
}

/** An installer for every harness that is on and has one. */
export function installers(
  env: Env = process.env
): Array<{ harness: Harness; installer: PluginInstaller }> {
  return enabledHarnesses(env).flatMap((harness) =>
    harness.installer ? [{ harness, installer: harness.installer() }] : []
  );
}
