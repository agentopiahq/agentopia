import { RawRecord } from '../bus';
import { AgentopiaEvent, ToolKind } from '../events';
import { normalizeHookRecord } from './claude';

/**
 * Codex source adapter: raw bus records to normalized events.
 *
 * Codex's hooks borrowed Claude Code's shape (the same event names, and
 * `session_id`, `turn_id`, `agent_id`, `tool_name`, `tool_use_id` on the
 * payloads), so its records normalize the way Claude Code's do; what differs
 * is here: its tools, a failure that is only a nonzero exit in the output,
 * and the events Claude Code has no word for (`Interrupt`, the model request
 * pair).
 */

/**
 * Codex's tools by kind. Nearly everything runs through the shell (`Bash`,
 * as its hooks name `exec_command`), so a shell call is read by its command
 * below; the rest are Codex's own.
 */
const TOOL_KINDS_BY_NAME: Record<string, ToolKind> = {
  Bash: 'execute',
  exec_command: 'execute',
  shell: 'execute',
  local_shell: 'execute',
  apply_patch: 'edit',
  view_image: 'read',
  web_search: 'fetch',
  // Delegation and planning read as "thinking at the whiteboard", as Claude Code's do.
  spawn_agent: 'think',
  wait_agent: 'think',
  send_input: 'think',
  send_message: 'think',
  close_agent: 'think',
  resume_agent: 'think',
  update_plan: 'think',
  request_user_input: 'think',
};

/**
 * Codex names some tools with their namespace in front, run together
 * (`collaborationspawn_agent`): the tool's own name, without it.
 */
export function codexToolName(name: string | undefined): string | undefined {
  const own =
    name && /(spawn_agent|wait_agent|send_input|send_message|close_agent|resume_agent)$/.exec(name);
  return own ? own[1] : name;
}

/** Commands that only read files, and ones that look for them, by their first word. */
const READ_COMMANDS = new Set(['cat', 'head', 'tail', 'less', 'more', 'nl', 'sed', 'bat', 'wc']);
const SEARCH_COMMANDS = new Set(['rg', 'grep', 'egrep', 'find', 'fd', 'ls', 'tree', 'git grep']);

/**
 * What a shell command does, as near as its first word says: Codex reads and
 * searches with the shell, so `cat` is a read and `rg` a search, and
 * anything else (a build, a test run, git) is the shell at work.
 */
export function commandKind(command: string | undefined): ToolKind {
  // A leading `cd <dir> &&` and `NAME=value` settings say nothing of the command itself.
  const words = (command ?? '')
    .trim()
    .replace(/^cd\s+\S+\s*&&\s*/, '')
    .split(/\s+/);
  while (words.length > 1 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0] ?? '')) {
    words.shift();
  }
  const first = words[0]?.replace(/^.*\//, '') ?? '';
  if (READ_COMMANDS.has(first) && !(first === 'sed' && words.includes('-i'))) {
    return 'read';
  }
  if (SEARCH_COMMANDS.has(first) || SEARCH_COMMANDS.has(`${first} ${words[1] ?? ''}`)) {
    return 'search';
  }
  return 'execute';
}

export function codexToolKind(record: RawRecord): ToolKind {
  const name = codexToolName(record.tool);
  if (!name) {
    return 'other';
  }
  const kind = TOOL_KINDS_BY_NAME[name] ?? 'other';
  return kind === 'execute' ? commandKind(record.detail) : kind;
}

export function normalizeCodex(raw: RawRecord): AgentopiaEvent | null {
  const record = raw.tool ? { ...raw, tool: codexToolName(raw.tool) } : raw;
  switch (record.ev) {
    // Stopped mid-turn by the user: the turn is over.
    case 'Interrupt':
      return withInterrupted(normalizeHookRecord({ ...record, ev: 'Stop' }, codexToolKind));
    // A model request that failed is worth a word; the rest are the turn's own pace.
    case 'PostModelRequest':
      return record.src === 'failed'
        ? normalizeHookRecord(
            {
              ...record,
              ev: 'Notification',
              src: 'error',
              msg: record.msg ?? 'model request failed',
            },
            codexToolKind
          )
        : null;
    case 'PreModelRequest':
      return null;
    // Codex has no failure event: the emitter marks a call whose output gave a nonzero exit.
    case 'PostToolUse':
      return normalizeHookRecord(
        record.ok === false ? { ...record, ev: 'PostToolUseFailure' } : record,
        codexToolKind
      );
    default:
      return normalizeHookRecord(record, codexToolKind);
  }
}

function withInterrupted(event: AgentopiaEvent | null): AgentopiaEvent | null {
  return event ? { ...event, meta: { ...event.meta, interrupted: true } } : null;
}
