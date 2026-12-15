import {
  type AgentopiaEvent,
  type BusRecord,
  LEAD_WORKER,
  LEGACY_HARNESS,
  type SessionPhase,
  type SessionState,
  busHarness,
  deskName,
  emptySession,
  eventAdapterFor,
  inFlight,
  isSessionHeader,
  parseRecord,
  reduce,
} from '@agentopia/core';

/** One bus line, as the office reads it: the record, the event it means, and the session after it. */
export interface PlaybackStep {
  /** The line as the hooks wrote it. */
  line: string;
  record: BusRecord;
  /** The normalized event, or null for the header and for records that stage nothing. */
  event: AgentopiaEvent | null;
  /** The session as the reducer leaves it after this line. */
  state: SessionState;
}

/**
 * Plays a bus file through the real adapter and reducer, line by line: what
 * the docs' playground steps through. Unreadable lines are skipped, as the
 * office skips them.
 */
export function playBus(text: string): PlaybackStep[] {
  const records: { line: string; record: BusRecord }[] = [];
  for (const line of text.split('\n')) {
    const record = line.trim() ? parseRecord(line) : null;
    if (record) {
      records.push({ line, record });
    }
  }
  const normalize = eventAdapterFor(
    busHarness(records.map(({ record }) => record)) ?? LEGACY_HARNESS
  );
  let state = emptySession();
  return records.map(({ line, record }) => {
    const event = isSessionHeader(record) || !normalize ? null : normalize(record);
    if (event) {
      state = reduce(state, event);
    }
    return { line, record, event, state };
  });
}

/** How the desk's badge words each phase. */
export const PHASE_LABELS: Record<SessionPhase, string> = {
  empty: 'No session yet',
  working: 'Working',
  waiting_on_user: 'Waiting on you',
  awaiting_approval: 'Asking for your OK',
  compacting: 'Compacting',
  closed: 'Gone home',
};

/** One person at the desk: the lead or a helper, and what they have running. */
export interface DeskWorker {
  id: string;
  role: 'lead' | 'helper';
  type?: string;
  running: string[];
  toolCount: number;
  failures: number;
}

/** The bits of a session the office shows, for the playground's "desk" panel. */
export interface DeskSummary {
  name?: string;
  phase: SessionPhase;
  workers: DeskWorker[];
  turns: number;
  failures: number;
  approvals: number;
}

export function summarize(state: SessionState): DeskSummary {
  return {
    name: deskName(state),
    phase: state.phase,
    workers: Object.values(state.workers).map((worker) => ({
      id: worker.id,
      role: worker.id === LEAD_WORKER ? 'lead' : 'helper',
      type: worker.type,
      running: inFlight(worker).map((tool) =>
        tool.detail ? `${tool.name} · ${tool.detail}` : tool.name
      ),
      toolCount: worker.toolCount,
      failures: worker.failures,
    })),
    turns: state.counters.turns,
    failures: state.counters.failures,
    approvals: state.counters.approvals,
  };
}
