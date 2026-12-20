import { ContextAdapter } from '../entry';
import { claudeCodeContext } from './claude';
import { codexContext } from './codex';

export * from './claude';
export * from './codex';

/**
 * Every harness's context adapter, by harness id. Adding one is an adapter
 * beside `claude.ts`, an entry here, and a reader in the CLI
 * (`apps/cli/src/context/`).
 */
export const CONTEXT_ADAPTERS: Readonly<Record<string, ContextAdapter>> = {
  [claudeCodeContext.harness]: claudeCodeContext,
  [codexContext.harness]: codexContext,
};

export const contextAdapterFor = (harness: string): ContextAdapter | null =>
  CONTEXT_ADAPTERS[harness] ?? null;
