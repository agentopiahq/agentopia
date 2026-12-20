import { LEAD_AGENT, TokenCounts, UsageAdapter, UsageFact, UsageLineContext } from '../entry';
import { Price, PriceTable } from '../prices';

/**
 * Codex's usage adapter: one line of its rollout files to a fact.
 *
 * Codex writes a session's records to a rollout file under
 * `$CODEX_HOME/sessions/<yyyy>/<mm>/<dd>/` (zstd-compressed once the
 * session is done), one JSON line per record. Every model response gets a
 * `token_usage_record` with its usage and `response_id`; the model is named
 * once per turn, on the `turn_context` line before it, so the adapter keeps
 * it on the file's context as it reads. A subagent's rollout is a file of
 * its own (its `session_meta` says it was spawned, and in what role), and
 * starts with a copy of its parent's history: the response id counts each
 * response once.
 */

/** OpenAI's API prices, per million tokens, as models.dev listed them at this writing. */
const openai = (input: number, output: number, read: number, longAbove?: number): Price => ({
  input,
  output,
  write5m: input * 1.25,
  write1h: input * 1.25,
  read,
  ...(longAbove
    ? {
        longAbove,
        long: {
          input: input * 2,
          output: output * 1.5,
          write5m: input * 2.5,
          write1h: input * 2.5,
          read: read * 2,
        },
      }
    : {}),
});

/** Prompts past this bill at OpenAI's long-context rate. */
const LONG = 272_000;

/**
 * OpenAI's models Codex runs, per million tokens; models.dev's `openai`
 * prices are laid over it when the office can reach them.
 */
export const CODEX_PRICES: PriceTable = {
  models: {
    'gpt-6.3-astra': openai(8, 40, 0.4, LONG),
    'gpt-6.2-astra': openai(8, 40, 0.4, LONG),
    'gpt-6.2-sol': openai(2, 10, 0.1, LONG),
    'gpt-6.1-sol': openai(2, 10, 0.1, LONG),
    'gpt-6.1-terra': openai(1, 5, 0.05, LONG),
    'gpt-6-astra': openai(10, 50, 1, LONG),
    'gpt-6-sol': openai(2, 10, 0.2, LONG),
    'gpt-6-luna': openai(0.1, 0.5, 0.01, LONG),
    'gpt-5.6-sol': openai(5, 30, 0.5, LONG),
    'gpt-5.6-terra': openai(2, 12, 0.2, LONG),
    'gpt-5.6-luna': openai(0.2, 1.2, 0.02, LONG),
    'gpt-5.6': openai(5, 30, 0.5, LONG),
    'gpt-5.5': openai(5, 30, 0.5, LONG),
    'gpt-5.4-mini': openai(0.75, 4.5, 0.075),
    'gpt-5.4-nano': openai(0.2, 1.25, 0.02),
    'gpt-5.4': openai(2.5, 15, 0.25, LONG),
    'gpt-5.3-codex': openai(1.75, 14, 0.175),
    'gpt-5.2': openai(1.75, 14, 0.175),
    'gpt-5.1': openai(1.25, 10, 0.125),
  },
};

export const CODEX_HARNESS = 'codex';

/** The role Codex gives a helper spawned without one. */
const DEFAULT_ROLE = 'default';

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
const str = (v: unknown): string | undefined =>
  typeof v === 'string' && v.length > 0 ? v : undefined;

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : undefined;

function parse(line: string): Json | undefined {
  try {
    return obj(JSON.parse(line));
  } catch {
    return undefined;
  }
}

/** The role a rollout's `session_meta` says its thread was spawned in, if it was. */
export function codexSpawnedRole(meta: Json | undefined): string | undefined {
  const spawn = obj(obj(obj(meta?.source)?.subagent)?.thread_spawn);
  if (!spawn) {
    return obj(obj(meta?.source)?.subagent) ? DEFAULT_ROLE : undefined;
  }
  return str(spawn.agent_role) ?? DEFAULT_ROLE;
}

function usageFact(record: Json, context: UsageLineContext): UsageFact | null {
  const payload = obj(record.payload);
  const usage = obj(payload?.usage);
  const session = str(payload?.session_id);
  const thread = str(payload?.thread_id);
  const ts = Date.parse(str(record.timestamp) ?? '');
  if (!payload || !usage || !session || !context.model || !Number.isFinite(ts)) {
    return null;
  }
  const cached = num(usage.cached_input_tokens);
  const tokens: TokenCounts = {
    // Codex counts cached tokens inside the input; split them out.
    input: Math.max(0, num(usage.input_tokens) - cached),
    output: num(usage.output_tokens),
    cacheWrite5m: num(usage.cache_write_input_tokens),
    cacheWrite1h: 0,
    cacheRead: cached,
  };
  const id = str(payload.response_id) ?? `${thread ?? session}@${ts}`;
  return {
    kind: 'usage',
    entry: {
      harness: CODEX_HARNESS,
      key: id,
      ts,
      session,
      agent: thread && thread !== session ? (context.agent ?? DEFAULT_ROLE) : LEAD_AGENT,
      model: context.model,
      tokens,
      cwd: context.cwd,
    },
  };
}

export const codexUsage: UsageAdapter = {
  harness: CODEX_HARNESS,
  label: 'Codex',
  prices: CODEX_PRICES,
  modelsDev: { provider: 'openai' },

  read(line, context = {}) {
    // Most lines are neither, and some are huge: skip them unparsed.
    if (line.includes('"token_usage_record"')) {
      const record = parse(line);
      return record?.type === 'token_usage_record' ? usageFact(record, context) : null;
    }
    if (line.includes('"turn_context"')) {
      const record = parse(line);
      const payload = obj(record?.payload);
      if (record?.type === 'turn_context' && payload) {
        context.model = str(payload.model) ?? context.model;
        context.cwd = str(payload.cwd) ?? context.cwd;
      }
      return null;
    }
    if (line.includes('"session_meta"')) {
      const record = parse(line);
      if (record?.type === 'session_meta') {
        const meta = obj(record.payload);
        // The file's own thread comes first; a forked copy of a parent's
        // history after it names a thread that was not spawned.
        context.agent = context.agent ?? codexSpawnedRole(meta);
        context.cwd = context.cwd ?? str(meta?.cwd);
      }
      return null;
    }
    return null;
  },
};
