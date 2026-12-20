/**
 * The agent toolbar: which agent the Interactions stories draw, Claude Code
 * or Codex. Every agent in the office takes that one's look (the leads, their
 * helpers, and the residents, who are otherwise always Claude), and a session
 * is staged by its registry, so each moment can be checked with either.
 */
export const AGENTS = [
  { id: 'claude', label: 'Claude Code' },
  { id: 'codex', label: 'Codex' },
] as const;

export type AgentId = (typeof AGENTS)[number]['id'];

export const agentGlobal = {
  agent: {
    description: 'The agent the Interactions stories draw',
    toolbar: {
      title: 'Agent',
      icon: 'user',
      items: AGENTS.map(({ id, label }) => ({ value: id, title: label })),
      dynamicTitle: true,
    },
  },
};

/** The toolbar's agent, Claude Code unless it says otherwise. */
export function agentOf(context: { globals: Record<string, unknown> }): AgentId {
  return AGENTS.some(({ id }) => id === context.globals.agent)
    ? (context.globals.agent as AgentId)
    : 'claude';
}
