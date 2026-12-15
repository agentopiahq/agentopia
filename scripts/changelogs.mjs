#!/usr/bin/env node
// Finishes the changelogs after `changeset version` (`yarn version-packages`
// runs it right after), which Changesets has no hook for. The CLI's changelog
// is the docs' changelog page (DOCS_CHANGELOG): Changesets writes each new
// version into a fresh `apps/cli/CHANGELOG.md`, and this moves it to the top of
// that page, its heading dated as `` `0.2.0` - 2026-11-18 ``, and deletes the
// file. Any other package's CHANGELOG.md just has its new headings dated
// (`## 0.2.0 - 2026-11-18`). Only headings without a date are touched, so it
// is safe to run again. The date is today's in the local time zone (`TZ`; the
// Release workflow pins it).
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = 'https://github.com/agentopiahq/agentopia';

const HEADING = /^## (\d+\.\d+\.\d+(?:-[\w.]+)?)[ \t]*$/gm;

/** Today's date as YYYY-MM-DD, in the local time zone. */
export function today(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Adds ` - date` to every version heading that has none. */
export function dateHeadings(changelog, date) {
  return changelog.replace(HEADING, (_, version) => `## ${version} - ${date}`);
}

/** The published CLI, whose changelog is the docs' changelog page. */
export const CLI_PACKAGE = 'agentopiahq';
export const DOCS_CHANGELOG = 'apps/web/src/content/docs/changelog.md';

/**
 * Moves the versions Changesets wrote to a package's own CHANGELOG.md
 * (`# name`, then `## 0.2.0` or `## 0.2.0 - date` sections) to the top of the
 * docs' changelog page, each heading reading `` `0.2.0` - date ``. A version
 * the page already has is replaced, so a refreshed version pull request
 * doesn't list it twice.
 */
export function foldChangelog(page, changelog, date) {
  const sections = dateHeadings(changelog, date)
    .replace(/^# .*\n+/, '')
    .split(/^(?=## )/m)
    .map((section) => section.trim())
    .filter((section) => section.startsWith('## '))
    .map((section) =>
      section.replace(/^## (\S+) - (\S+)/, (_, version, day) => `## \`${version}\` - ${day}`)
    );
  const versions = new Set(sections.map((section) => /^## `([^`]+)`/.exec(section)[1]));
  const end = page.indexOf('\n---', 4) + '\n---'.length;
  const front = page.slice(0, end);
  const kept = page
    .slice(end)
    .split(/^(?=## )/m)
    .map((section) => section.trim())
    .filter((section) => section && !versions.has(/^## `([^`]+)`/.exec(section)?.[1]));
  return `${front}\n\n${[...sections, ...kept].join('\n\n')}\n`;
}

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');

/** Every workspace package under apps/ and packages/, with its directory
 * relative to the repository root. */
export function workspaces() {
  return ['apps', 'packages'].flatMap((dir) => {
    const parent = join(root, dir);
    if (!existsSync(parent)) {
      return [];
    }
    return readdirSync(parent)
      .map((name) => `${dir}/${name}`)
      .filter((rel) => existsSync(join(root, rel, 'package.json')))
      .map((rel) => ({
        dir: join(root, rel),
        rel,
        json: JSON.parse(readFileSync(join(root, rel, 'package.json'), 'utf8')),
      }));
  });
}

function main() {
  const date = today();
  for (const pkg of workspaces()) {
    const file = join(pkg.dir, 'CHANGELOG.md');
    if (!existsSync(file)) {
      continue;
    }
    const before = readFileSync(file, 'utf8');
    if (pkg.json.name === CLI_PACKAGE) {
      const page = join(root, DOCS_CHANGELOG);
      writeFileSync(page, foldChangelog(readFileSync(page, 'utf8'), before, date));
      rmSync(file);
      console.log(`Moved ${pkg.rel}/CHANGELOG.md into ${DOCS_CHANGELOG}`);
      continue;
    }
    const after = dateHeadings(before, date);
    if (after !== before) {
      writeFileSync(file, after);
      console.log(`Wrote ${pkg.rel}/CHANGELOG.md`);
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
