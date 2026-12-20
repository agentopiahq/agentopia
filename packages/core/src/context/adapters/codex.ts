import {
  CONTEXT_PARTS,
  CONTEXT_PART_LABELS,
  ContextAdapter,
  ContextFold,
  ContextPart,
  ContextReport,
  apportion,
} from '../entry';

/**
 * Codex's context, from a session's rollout file: one JSON line per record.
 *
 * Each response's `token_usage_record` measures the prompt (`input_tokens`,
 * cached tokens included) and the reply; `token_count` and `task_started`
 * say how big the model's window is. What fills it is worked out from the
 * records' text: the instructions Codex sends first (`session_meta`'s base
 * instructions and its `developer` messages), the AGENTS.md files it read
 * (`world_state`), and the conversation (`response_item`s). The tools'
 * schemas are never written: they are what the first prompt holds beyond
 * the text before it.
 */

const CODEX_HARNESS = 'codex';
/** Characters per token, for weighing text against measured totals. */
const CHARS_PER_TOKEN = 4;
/** The window when the records do not say: Codex's usual one. */
export const CODEX_WINDOW = 272_000;

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : undefined;
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

function parse(line: string): Json | undefined {
  try {
    return obj(JSON.parse(line));
  } catch {
    return undefined;
  }
}

/** Every character of text in a content value: a string, or a list of blocks with text. */
function textOf(content: unknown): number {
  if (typeof content === 'string') {
    return content.length;
  }
  if (!Array.isArray(content)) {
    return 0;
  }
  let n = 0;
  for (const raw of content) {
    const block = obj(raw);
    n += (str(block?.text) ?? str(block?.output) ?? '').length;
  }
  return n;
}

/** Codex's own notes to the model, sent as user messages: the environment, reminders. */
const NOTE = /^\s*<(environment_context|user_instructions|turn_aborted|[a-z_]+_context)\b/;

type Weights = Map<ContextPart, number>;
const add = (w: Weights, part: ContextPart, chars: number): void => {
  if (chars > 0) {
    w.set(part, (w.get(part) ?? 0) + chars);
  }
};

class CodexContextFold implements ContextFold {
  /** What Codex sends before the conversation, and the conversation, in characters. */
  private setup: Weights = new Map();
  private talk: Weights = new Map();
  /** Tokens the first prompt held beyond the text before it: the tools' schemas. */
  private tools: number | null = null;
  private last: { prompt: number; output: number; at: number } | null = null;
  private model?: string;
  private window = 0;
  private peak = 0;
  private turns = 0;
  private compactions = 0;

  constructor(private readonly session: string) {}

  take(line: string): void {
    const record = parse(line);
    const payload = obj(record?.payload);
    if (!record || !payload) {
      if (record?.type === 'compacted') {
        this.compact(obj(record.payload));
      }
      return;
    }
    switch (record.type) {
      case 'session_meta':
        if (str(payload.id) === this.session) {
          add(this.setup, 'system', textOf(str(obj(payload.base_instructions)?.text)));
        }
        return;
      case 'turn_context':
        this.model = str(payload.model) ?? this.model;
        return;
      case 'world_state': {
        const agents = obj(obj(payload.state)?.agents_md);
        add(this.setup, 'memory', textOf(str(agents?.text)));
        return;
      }
      case 'compacted':
        this.compact(payload);
        return;
      case 'event_msg':
        this.event(payload);
        return;
      case 'token_usage_record':
        this.usage(payload, Date.parse(str(record.timestamp) ?? ''));
        return;
      case 'response_item':
        this.item(payload);
        return;
      default:
        return;
    }
  }

  private event(payload: Json): void {
    if (payload.type === 'task_started') {
      this.window = num(payload.model_context_window) || this.window;
    } else if (payload.type === 'token_count') {
      this.window = num(obj(payload.info)?.model_context_window) || this.window;
    } else if (
      payload.type === 'user_message' ||
      (payload.type === 'item_completed' && obj(payload.item)?.type === 'UserMessage')
    ) {
      // A prompt typed: older Codex says `user_message`, newer a completed `UserMessage` item.
      this.turns += 1;
    } else if (payload.type === 'context_compacted') {
      this.compact(undefined);
    }
  }

  private usage(payload: Json, at: number): void {
    const thread = str(payload.thread_id);
    const usage = obj(payload.usage);
    if ((thread && thread !== this.session) || !usage || !Number.isFinite(at)) {
      return;
    }
    const prompt = num(usage.input_tokens);
    const output = num(usage.output_tokens);
    if (this.tools === null) {
      const before = (sum(this.setup) + sum(this.talk)) / CHARS_PER_TOKEN;
      this.tools = Math.max(0, prompt - before);
    }
    this.last = { prompt, output, at };
    this.peak = Math.max(this.peak, prompt + output);
  }

  private item(payload: Json): void {
    switch (payload.type) {
      case 'message': {
        const role = str(payload.role);
        const n = textOf(payload.content);
        if (role === 'developer' || role === 'system') {
          add(this.setup, 'system', n);
        } else if (role === 'assistant') {
          add(this.talk, 'replies', n);
        } else if (role === 'user') {
          const first = str(obj((payload.content as unknown[] | undefined)?.[0])?.text) ?? '';
          if (/^\s*#\s*AGENTS\.md/.test(first)) {
            add(this.setup, 'memory', n);
          } else if (NOTE.test(first)) {
            add(this.talk, 'reminders', n);
          } else {
            add(this.talk, 'prompts', n);
          }
        }
        return;
      }
      case 'agent_message':
        add(this.talk, 'results', textOf(payload.content));
        return;
      case 'reasoning': {
        const summary = Array.isArray(payload.summary) ? textOf(payload.summary) : 0;
        // Encrypted, so only its size says anything: about three-quarters of it.
        const sealed = (str(payload.encrypted_content) ?? '').length * 0.75;
        add(this.talk, 'replies', summary + sealed);
        return;
      }
      case 'function_call':
      case 'custom_tool_call':
      case 'local_shell_call':
      case 'web_search_call':
        add(
          this.talk,
          'calls',
          textOf(
            str(payload.arguments) ?? str(payload.input) ?? JSON.stringify(payload.action ?? '')
          )
        );
        return;
      case 'function_call_output':
      case 'custom_tool_call_output':
        add(this.talk, 'results', textOf(payload.output));
        return;
      default:
        return;
    }
  }

  /** The conversation so far was replaced by a summary of it. */
  private compact(payload: Json | undefined): void {
    this.compactions += 1;
    this.talk = new Map();
    add(this.talk, 'summary', textOf(str(payload?.message)));
  }

  report(): ContextReport | null {
    const last = this.last;
    if (!last) {
      return null;
    }
    const used = last.prompt + last.output;
    const weights: Array<readonly [ContextPart, number]> = [
      ...[...this.setup].map(([part, n]) => [part, n / CHARS_PER_TOKEN] as const),
      ['tools', this.tools ?? 0],
      ...[...this.talk].map(([part, n]) => [part, n / CHARS_PER_TOKEN] as const),
    ];
    const parts = apportion(used, weights);
    return {
      harness: CODEX_HARNESS,
      session: this.session,
      model: this.model,
      used,
      window: this.window || Math.max(CODEX_WINDOW, this.peak),
      slices: CONTEXT_PARTS.filter((part) => (parts.get(part) ?? 0) > 0).map((part) => ({
        part,
        label: CONTEXT_PART_LABELS[part],
        tokens: parts.get(part) ?? 0,
      })),
      estimated: false,
      at: last.at,
      turns: this.turns,
      compactions: this.compactions,
      peak: this.peak,
    };
  }
}

function sum(w: ReadonlyMap<unknown, number>): number {
  let n = 0;
  for (const v of w.values()) {
    n += v;
  }
  return n;
}

export const codexContext: ContextAdapter = {
  harness: CODEX_HARNESS,
  fold: (session) => new CodexContextFold(session),
};
