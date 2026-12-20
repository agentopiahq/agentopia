import { PlanLimits } from '@agentopia/core';

/**
 * Plan limits for the office's projection screen: how much of each window
 * an agent's subscription allows has been used, as the agent's own service
 * reports it. Unlike token usage these are not in any file the office can
 * follow, so each harness has a reader that asks its agent: Claude Code
 * answers a `get_usage` request, Codex its app server's
 * `account/rateLimits/read`. Neither makes a model call, and agentopia
 * never sees a login: the agent asks its own service, signed in as itself.
 *
 * To add a harness: an adapter in `packages/core/src/limits/`, a reader
 * here, and `limits` on its `Harness` in `harness.ts`.
 */
export interface LimitsReader {
  /** The harness id. */
  readonly harness: string;
  /**
   * Ask the agent for its limits now. Null when it cannot say: not
   * installed, not signed in to a plan, or no answer in time. Never throws.
   */
  read(now: number): Promise<PlanLimits | null>;
  /**
   * Readings the agent left in its own files, oldest to newest, for the
   * history the office had not seen; read once per account. Left out, the
   * history starts at the first read.
   */
  past?(): AsyncIterable<PlanLimits>;
}
