import { WEEK_MS, emptyLimitsHistory, recordLimits } from '@agentopia/core';
import { Ajv } from 'ajv';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CACHE_FILES, cacheSchemas } from '../cacheSchemas';
import { limitsFile, saveLimits } from '../limits';
import { encodeMonth } from '../usage';

const CLI_ROOT = join(__dirname, '..', '..');
const committed = (name: string): string => readFileSync(join(CLI_ROOT, 'schemas', name), 'utf8');
const validator = (name: string) =>
  new Ajv({ allErrors: true, strict: false }).compile(JSON.parse(committed(name)));
/** As the file holds it: through JSON, so undefined fields are gone. */
const asWritten = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

describe('cache schemas', () => {
  let generated: Map<string, object>;

  beforeAll(() => {
    generated = new Map(cacheSchemas(CLI_ROOT).map(({ file, schema }) => [file.schema, schema]));
  }, 120_000);

  it.each(CACHE_FILES.map((f) => [f.path, f.schema]))(
    '%s matches its type (yarn --cwd apps/cli schemas)',
    (_path, schema) => {
      expect(JSON.parse(committed(schema))).toEqual(generated.get(schema));
    }
  );
});

describe('what the CLI writes fits its schema', () => {
  const RESET = Date.parse('2026-12-27T13:00:00Z');
  let home: string;
  const before = process.env.AGENTOPIA_HOME;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'agentopia-schemas-'));
    process.env.AGENTOPIA_HOME = home;
  });

  afterEach(() => {
    process.env.AGENTOPIA_HOME = before;
    rmSync(home, { recursive: true, force: true });
  });

  it('a usage month', () => {
    const file = encodeMonth('claude', {
      transcripts: [
        {
          path: '/t/sid-1.jsonl',
          session: 'sid-1',
          started: 1_800_000_000_000,
          offset: 120,
          tail: 'YWJj',
          mtimeMs: 1_800_000_000_000,
          days: [
            {
              day: '2027-01-15',
              session: 'sid-1',
              agent: 'lead',
              model: 'claude-opus-5-5',
              fast: true,
              prompt: 15,
              tokens: { input: 1, output: 2, cacheWrite5m: 3, cacheWrite1h: 4, cacheRead: 5 },
              requests: 3,
            },
          ],
        },
      ],
      titles: [['sid-1', 'Fix the build']],
      cwds: [['sid-1', '/Users/me/git/demo']],
    });
    const valid = validator('usage-month.schema.json');
    expect(valid(asWritten(file))).toBe(true);
  });

  it('an account’s plan limits', async () => {
    const history = recordLimits(emptyLimitsHistory('claude', 'acct1'), {
      harness: 'claude',
      account: 'acct1',
      plan: 'max',
      readAt: RESET - 86_400_000,
      source: 'get_usage',
      windows: [
        {
          id: 'all',
          kind: 'all',
          label: 'All models',
          usedPercent: 40,
          resetsAt: RESET,
          windowMs: WEEK_MS,
        },
        {
          id: 'session',
          kind: 'session',
          label: 'Session',
          usedPercent: 12,
          resetsAt: RESET - 82_800_000,
          windowMs: 5 * 3_600_000,
        },
      ],
      breakdown: {
        window: 'all',
        rows: [{ key: 'claude_code', label: 'Claude Code', percent: 38 }],
      },
    });
    await saveLimits({ schema: 1, backfilled: true, history });
    const valid = validator('limits.schema.json');
    expect(valid(JSON.parse(readFileSync(limitsFile('claude', 'acct1'), 'utf8')))).toBe(true);
  });

  it.each([
    ['update.schema.json', { schema: 1, checkedAt: 1, latest: null, error: 'offline' }],
    [
      'update.schema.json',
      {
        schema: 1,
        checkedAt: 1,
        latest: { version: '0.8.0', tarball: 'https://x/t.tgz', integrity: 'sha512-x' },
      },
    ],
    [
      'models-dev.schema.json',
      { schema: 1, fetchedAt: 1, providers: { anthropic: { models: {} } } },
    ],
  ])('%s takes %j', (schema, value) => {
    expect(validator(schema)(value)).toBe(true);
  });

  it.each([
    ['limits.schema.json', { schema: 1 }],
    ['usage-month.schema.json', { schema: 1, harness: 'claude', strings: [], transcripts: [[0]] }],
    ['update.schema.json', { schema: 1, checkedAt: '1', latest: null }],
    ['update.schema.json', { checkedAt: 1, latest: null }],
    ['update.schema.json', { schema: 1.5, checkedAt: 1, latest: null }],
    ['models-dev.schema.json', { schema: 0, fetchedAt: 1, providers: {} }],
  ])('%s turns down %j', (schema, value) => {
    expect(validator(schema)(value)).toBe(false);
  });
});
