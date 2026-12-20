import { AgentopiaEvent, RawRecord, normalizeClaudeCode, normalizeCodex } from '@agentopia/core';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ClaudeCodeContext, CodexContext, ContextReader } from './context';
import { ClaudeCodeInstaller, CodexInstaller, PluginInstaller, runAgent } from './install';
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

export function harnessFor(id: string): Harness | null {
  return HARNESSES[id] ?? null;
}

export function harnessIds(): string[] {
  return Object.keys(HARNESSES);
}

/** A usage reader for every harness that has one. */
export function usageReaders(): UsageReader[] {
  return Object.values(HARNESSES).flatMap((h) => (h.usage ? [h.usage()] : []));
}

/** A context reader for every harness that has one. */
export function contextReaders(): ContextReader[] {
  return Object.values(HARNESSES).flatMap((h) => (h.context ? [h.context()] : []));
}

/** An installer for every harness that has one. */
export function installers(): Array<{ harness: Harness; installer: PluginInstaller }> {
  return Object.values(HARNESSES).flatMap((harness) =>
    harness.installer ? [{ harness, installer: harness.installer() }] : []
  );
}
