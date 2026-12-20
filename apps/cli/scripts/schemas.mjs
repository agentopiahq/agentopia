// Writes the JSON Schema of every file agentopia keeps in ~/.agentopia/cache
// to schemas/, from the types they are written from (src/cacheSchemas.ts),
// laid out as Prettier would. Run after changing one of those types:
// `yarn --cwd apps/cli schemas`.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';

import { cacheSchemas } from '../src/cacheSchemas.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
mkdirSync(join(root, 'schemas'), { recursive: true });
for (const { file, schema } of cacheSchemas(root)) {
  const path = join(root, 'schemas', file.schema);
  const options = await resolveConfig(path);
  writeFileSync(path, await format(JSON.stringify(schema), { ...options, filepath: path }));
  console.log(`schemas/${file.schema}  ←  ${file.type} (~/.agentopia/cache/${file.path})`);
}
