import { PlanLimits, claudeLimitsFromText, claudeLimitsFromUsage } from '@agentopia/core';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { jsonLine, readFromAgent } from './process';
import { LimitsReader } from './reader';

/**
 * Claude Code's plan limits, asked of Claude Code itself.
 *
 * First a `get_usage` control request over its stream-json input (the SDK's
 * `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET`): what `/usage`
 * shows, as data, in about two seconds, with no model call. Should that go
 * away, `claude -p /usage`, read as text. Either way with hooks off, so the
 * question never seats a desk in the office, and with no session saved.
 */

/** Hooks off for the question: agentopia's own among them. */
const QUIET = ['--no-session-persistence', '--settings', JSON.stringify({ disableAllHooks: true })];

export const CLAUDE_PROBE_ARGS = [
  '-p',
  '--input-format',
  'stream-json',
  '--output-format',
  'stream-json',
  '--verbose',
  ...QUIET,
];

export const CLAUDE_USAGE_TEXT_ARGS = ['-p', '/usage', ...QUIET];

const REQUEST_ID = 'agentopia-limits';

/** How long Claude Code gets to answer. */
const TIMEOUT_MS = 30_000;

/** Where Claude Code keeps its account: `.claude.json` in its config directory, or home. */
export function claudeConfigFile(env: Record<string, string | undefined> = process.env): string {
  const dir = env.CLAUDE_CONFIG_DIR?.trim();
  return dir ? join(dir, '.claude.json') : join(homedir(), '.claude.json');
}

/** The signed-in account's id, shortened, from Claude Code's config: never its login. */
export async function claudeAccount(
  file: string = claudeConfigFile()
): Promise<string | undefined> {
  try {
    const config = JSON.parse(await readFile(file, 'utf8')) as {
      oauthAccount?: { accountUuid?: unknown };
    };
    const id = config.oauthAccount?.accountUuid;
    return typeof id === 'string' && id ? id.slice(0, 8) : undefined;
  } catch {
    return undefined;
  }
}

export class ClaudeLimits implements LimitsReader {
  readonly harness = 'claude';

  constructor(
    /** Claude Code's binary, or null when it is not installed. */
    private readonly bin: () => string | null,
    private readonly options: { configFile?: string; timeoutMs?: number } = {}
  ) {}

  async read(now: number): Promise<PlanLimits | null> {
    const bin = this.bin();
    if (!bin) {
      return null;
    }
    const account = await claudeAccount(this.options.configFile);
    const timeoutMs = this.options.timeoutMs ?? TIMEOUT_MS;
    const request = JSON.stringify({
      type: 'control_request',
      request_id: REQUEST_ID,
      request: { subtype: 'get_usage' },
    });
    const { found } = await readFromAgent(
      bin,
      CLAUDE_PROBE_ARGS,
      `${request}\n`,
      (line) => {
        const message = jsonLine(line);
        const response = message?.type === 'control_response' ? message.response : undefined;
        const r =
          response && typeof response === 'object' ? (response as Record<string, unknown>) : null;
        if (!r || r.request_id !== REQUEST_ID) {
          return undefined;
        }
        return r.subtype === 'success' ? (r.response ?? null) : null;
      },
      { timeoutMs }
    );
    const fromRequest = found ? claudeLimitsFromUsage(found, now, account) : null;
    if (fromRequest) {
      return fromRequest;
    }
    // The request is experimental: read what `/usage` prints instead.
    const { stdout } = await readFromAgent(bin, CLAUDE_USAGE_TEXT_ARGS, '', () => undefined, {
      timeoutMs,
      whole: true,
    });
    return claudeLimitsFromText(stdout, now, account);
  }
}
