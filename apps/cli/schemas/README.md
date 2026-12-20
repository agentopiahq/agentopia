# Cache file schemas

JSON Schemas for the files agentopia keeps in `~/.agentopia/cache`. They are
generated from the TypeScript types the files are written from, listed in
`src/cacheSchemas.ts`; don't edit them by hand. After changing one of those
types, run `yarn --cwd apps/cli schemas`. A test fails when a schema and its
type disagree.

| File in `~/.agentopia/cache`      | Schema                       | Kept for                                         |
| --------------------------------- | ---------------------------- | ------------------------------------------------ |
| `usage/<harness>-<YYYY-MM>.json`  | `usage-month.schema.json`    | the usage board: one agent's month of usage      |
| `board/<YYYY-MM>.json`            | `board-month.schema.json`    | the session board: buses first seen that month   |
| `board/archives.json`             | `board-archives.schema.json` | the session board: what the desktop app archived |
| `limits/<harness>-<account>.json` | `limits.schema.json`         | the plan usage screen: one account's windows     |
| `models.dev.json`                 | `models-dev.schema.json`     | prices, as models.dev last gave them             |
| `update.json`                     | `update.schema.json`         | npm's last answer about a newer version          |

## Versions

Every file carries its format's version in a `schema` field: a whole number
from 1 (`CacheVersion` in `src/cacheVersion.ts`). Raise it by one whenever a
file's shape changes, and give its reader a way to read the version before,
or, where the file can be read again from its source, to start afresh. Never
change a shape without raising its version. `update.json` and `models.dev.json`
had no version before 1: their readers take a file without one as version 1.

## Not JSON

The usage cache's `usage/<harness>-<YYYY-MM>.seen` files are not JSON: each is
that month's response fingerprints packed end to end as raw bytes, so it has no
schema.
