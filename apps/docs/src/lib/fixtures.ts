import { readFileSync } from 'node:fs';
import path from 'node:path';

/** Core's recorded bus files: real sessions, captured once (see packages/core/fixtures/README.md). */
const FIXTURES_DIR = path.join(process.cwd(), '..', '..', 'packages', 'core', 'fixtures');

/** The recordings the docs play, by file name, with what each one shows. */
export const FIXTURES = {
  '01-simple-session': 'One prompt, one tool call',
  '02-subagent': 'A helper joins',
  '03-parallel-reads': 'Three reads at once',
  '05-approval-and-failure': 'Asking, then failing',
} as const;

export type FixtureName = keyof typeof FIXTURES;

export function readFixture(name: FixtureName): string {
  return readFileSync(path.join(FIXTURES_DIR, `${name}.jsonl`), 'utf8');
}
