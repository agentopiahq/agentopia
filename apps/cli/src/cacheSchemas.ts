import { join } from 'node:path';
import { createGenerator } from 'ts-json-schema-generator';

/**
 * Every JSON file agentopia keeps in `~/.agentopia/cache`, with the type it
 * is written from. Its JSON Schema, in `schemas/`, is generated from that
 * type (`yarn --cwd apps/cli schemas`), and a test fails when the two drift.
 * The usage cache's `.seen` files are not JSON: each is the month's response
 * fingerprints, packed end to end as raw bytes.
 */
export interface CacheFile {
  /** Where under `~/.agentopia/cache`, with its placeholders. */
  path: string;
  /** The schema's file name in `schemas/`. */
  schema: string;
  /** The exported type it is written from. */
  type: string;
  /** The module that exports it, from `src/`. */
  source: string;
}

export const CACHE_FILES: CacheFile[] = [
  {
    path: 'usage/<harness>-<YYYY-MM>.json',
    schema: 'usage-month.schema.json',
    type: 'UsageMonthFile',
    source: 'usage/cache.ts',
  },
  {
    path: 'board/<YYYY-MM>.json',
    schema: 'board-month.schema.json',
    type: 'BoardMonthFile',
    source: 'board.ts',
  },
  {
    path: 'board/archives.json',
    schema: 'board-archives.schema.json',
    type: 'BoardArchivesFile',
    source: 'board.ts',
  },
  {
    path: 'limits/<harness>-<account>.json',
    schema: 'limits.schema.json',
    type: 'StoredLimits',
    source: 'limits/store.ts',
  },
  {
    path: 'models.dev.json',
    schema: 'models-dev.schema.json',
    type: 'PricesFile',
    source: 'usage/prices.ts',
  },
  {
    path: 'update.json',
    schema: 'update.schema.json',
    type: 'Checked',
    source: 'update/updater.ts',
  },
];

/** Each file's schema, generated from its type over one program, in `CACHE_FILES` order. */
export function cacheSchemas(cliRoot: string): Array<{ file: CacheFile; schema: object }> {
  const generator = createGenerator({
    path: join(cliRoot, 'src', `{${CACHE_FILES.map((f) => f.source).join(',')}}`),
    tsconfig: join(cliRoot, 'tsconfig.json'),
    skipTypeCheck: true,
    expose: 'export',
    topRef: false,
    jsDoc: 'extended',
    additionalProperties: false,
    sortProps: false,
  });
  return CACHE_FILES.map((file) => ({
    file,
    schema: {
      $schema: 'http://json-schema.org/draft-07/schema#',
      title: `~/.agentopia/cache/${file.path}`,
      ...generator.createSchema(file.type),
    },
  }));
}
