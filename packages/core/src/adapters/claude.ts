import { RawRecord } from '../bus';
import { AgentopiaEvent, LEAD_WORKER, ToolKind, ToolStatus } from '../events';
import { readablePrompt } from './claudePrompt';

/**
 * Claude Code source adapter: raw bus records to normalized events.
 *
 * This is the only file in the pipeline that knows Claude Code exists (with
 * `claudePrompt.ts`, which reads its hosts' prompt markup).
 * A second harness is a sibling module, not a change here.
 */

const TOOL_KINDS_BY_NAME: Record<string, ToolKind> = {
  Read: 'read',
  Glob: 'search',
  Grep: 'search',
  Edit: 'edit',
  Write: 'edit',
  NotebookEdit: 'edit',
  Bash: 'execute',
  WebFetch: 'fetch',
  WebSearch: 'fetch',
  // Delegation and planning all read as "thinking at the whiteboard". The
  // interesting beat for a subagent is worker.start, not the tool call itself.
  Agent: 'think',
  Task: 'think',
  Workflow: 'think',
  Skill: 'think',
  TodoWrite: 'think',
  ExitPlanMode: 'think',
};

const MCP_PREFIX = 'mcp__';

/**
 * The tool a subagent calls to hand its report back to its lead: its last act.
 * Some subagents fire no `SubagentStart` or `SubagentStop` at all (the web-fetch
 * helper, for one), so the hand-back is the one sure sign that a helper is done.
 */
const HANDBACK_TOOL = 'SubagentHandback';

/** The tools that bring in a helper; Claude Code's default helper is `general-purpose`. */
const DELEGATION_TOOLS = new Set(['Agent', 'Task']);
const DEFAULT_SUBAGENT = 'general-purpose';

export function toolKindFor(name: string | undefined): ToolKind {
  if (!name) {
    return 'other';
  }
  return TOOL_KINDS_BY_NAME[name] ?? 'other';
}

export function isMcpTool(name: string | undefined): boolean {
  return typeof name === 'string' && name.startsWith(MCP_PREFIX);
}

/**
 * Reading memory or project instructions gets its own animation — the worker
 * goes to the ledger rather than the general archive.
 */
export function isMemoryPath(path: string | undefined): boolean {
  if (!path) {
    return false;
  }
  if (path.includes('/memory/')) {
    return true;
  }
  const file = path.split('/').pop() ?? '';
  return file === 'CLAUDE.md' || file === 'AGENTS.md';
}

const TOOL_STATUS_BY_EVENT: Record<string, ToolStatus> = {
  PreToolUse: 'in_progress',
  PostToolUse: 'completed',
  PostToolUseFailure: 'failed',
};

function toolMeta(record: RawRecord): AgentopiaEvent['meta'] {
  const meta: Record<string, string | number | boolean> = {};
  if (isMcpTool(record.tool)) {
    meta.mcp = true;
  }
  if (isMemoryPath(record.path)) {
    meta.memory = true;
  }
  if (typeof record.ms === 'number') {
    meta.durationMs = record.ms;
  }
  if (record.spawn || DELEGATION_TOOLS.has(record.tool ?? '')) {
    meta.spawns = record.spawn || DEFAULT_SUBAGENT;
  }
  if (record.rid) {
    meta.rid = record.rid;
  }
  return Object.keys(meta).length > 0 ? meta : undefined;
}

function withMeta(
  event: AgentopiaEvent,
  meta: Record<string, string | number | boolean>
): AgentopiaEvent {
  const entries = Object.entries(meta).filter(([, value]) => value !== undefined);
  if (entries.length === 0) {
    return event;
  }
  return { ...event, meta: { ...event.meta, ...Object.fromEntries(entries) } };
}

/**
 * Returns null for records we deliberately do not animate, so that hooking a
 * new event is a one-line change here rather than a schema migration.
 */
export function normalizeClaudeCode(record: RawRecord): AgentopiaEvent | null {
  return normalizeHookRecord(record, (r) => toolKindFor(r.tool));
}

/**
 * The hook record shape Claude Code defined and Codex's hooks share (the same
 * event names and fields), normalized with a harness's own tool kinds. The
 * Codex adapter (`codex.ts`) reuses it for everything the two have in common.
 */
export function normalizeHookRecord(
  record: RawRecord,
  kindOf: (record: RawRecord) => ToolKind
): AgentopiaEvent | null {
  const event = toEvent(record, kindOf);
  if (!event) {
    return null;
  }
  // The emitter samples the harness's own session name onto turn-level
  // records; carry it so consumers never need a second source.
  return record.name ? withMeta(event, { sessionName: record.name }) : event;
}

function toEvent(
  record: RawRecord,
  kindOf: (record: RawRecord) => ToolKind
): AgentopiaEvent | null {
  // `atype` means "the agent this hook fired inside", so it only labels a desk
  // when `aid` identifies that desk. A SessionStart in an --agent session is the
  // one case where it legitimately types the lead.
  const typed = Boolean(record.aid) || record.ev === 'SessionStart';
  const base = {
    ts: record.ts,
    session: record.sid ?? 'unknown',
    turn: record.pid,
    worker: record.aid ?? LEAD_WORKER,
    workerType: typed ? record.atype : undefined,
  };

  switch (record.ev) {
    case 'SessionStart':
      return withMeta(
        { ...base, kind: 'session.start' },
        {
          source: record.src ?? '',
          model: record.model ?? '',
        }
      );

    case 'SessionEnd':
      return withMeta({ ...base, kind: 'session.end' }, { reason: record.src ?? '' });

    case 'UserPromptSubmit':
      return withMeta({ ...base, kind: 'turn.user' }, { text: readablePrompt(record.msg) ?? '' });

    case 'UserPromptExpansion':
      return withMeta(
        { ...base, kind: 'notify' },
        {
          channel: 'command',
          text: record.msg ?? '',
        }
      );

    case 'Stop':
      return withMeta({ ...base, kind: 'turn.stop' }, { text: record.msg ?? '' });

    case 'StopFailure':
      return withMeta({ ...base, kind: 'turn.stop' }, { error: record.msg ?? '' });

    case 'SubagentStart':
      return { ...base, kind: 'worker.start' };

    case 'SubagentStop':
      return withMeta({ ...base, kind: 'worker.stop' }, { text: record.msg ?? '' });

    case 'PreToolUse':
    case 'PostToolUse':
    case 'PostToolUseFailure': {
      // A helper that has handed its report back is done, and leaves, saying
      // how its report starts. Only the hand-back that went through counts;
      // the rest of the call is not staged.
      if (record.tool === HANDBACK_TOOL && record.aid) {
        return record.ev === 'PostToolUse'
          ? withMeta(
              { ...base, kind: 'worker.stop' },
              record.detail ? { handback: true, text: record.detail } : { handback: true }
            )
          : null;
      }
      const status = TOOL_STATUS_BY_EVENT[record.ev];
      const event: AgentopiaEvent = {
        ...base,
        kind: record.ev === 'PreToolUse' ? 'tool.start' : 'tool.end',
        tool: {
          id: record.tuid,
          name: record.tool ?? 'unknown',
          kind: kindOf(record),
          status,
          detail: record.detail,
        },
      };
      const meta = toolMeta(record);
      return meta ? { ...event, meta } : event;
    }

    // What is asked about: the call's tool and its one detail (the command,
    // the file), with its id when the hook has one. Pending: it has not run.
    case 'PermissionRequest':
    case 'PermissionDenied':
      return {
        ...base,
        kind: record.ev === 'PermissionRequest' ? 'approval.request' : 'approval.denied',
        tool: {
          id: record.tuid,
          name: record.tool ?? 'unknown',
          kind: kindOf(record),
          status: 'pending',
          detail: record.detail,
        },
      };

    case 'PreCompact':
      return withMeta({ ...base, kind: 'context.compact' }, { trigger: record.src ?? '' });

    case 'PostCompact':
      return { ...base, kind: 'context.compacted' };

    case 'TaskCreated':
      return withMeta(
        { ...base, kind: 'task.created' },
        {
          taskId: record.task ?? '',
          subject: record.subject ?? '',
        }
      );

    case 'TaskCompleted':
      return withMeta(
        { ...base, kind: 'task.completed' },
        {
          taskId: record.task ?? '',
          subject: record.subject ?? '',
        }
      );

    case 'Notification':
      return withMeta(
        { ...base, kind: 'notify' },
        {
          channel: record.src ?? '',
          text: record.msg ?? '',
        }
      );

    default:
      return null;
  }
}

export function normalizeAllClaudeCode(records: RawRecord[]): AgentopiaEvent[] {
  const out: AgentopiaEvent[] = [];
  for (const record of records) {
    const event = normalizeClaudeCode(record);
    if (event) {
      out.push(event);
    }
  }
  return out;
}
