#!/usr/bin/env node
// Stamps the CLI's version on every plugin manifest under plugins/, so a
// marketplace install (agentopia's own on GitHub, or Anthropic's directory)
// sees each release as a new version: Claude Code (and Codex) updates an installed plugin
// only when its manifest's version changes. `yarn version-packages` runs it
// after `changeset version`. `agentopia install` stamps its own staged copy
// (the CLI's version plus a hash), so it never reads this one.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const { version } = JSON.parse(readFileSync(join(root, 'apps/cli/package.json'), 'utf8'));

/** Where each agent looks for a plugin's manifest. */
const MANIFESTS = ['.claude-plugin/plugin.json', '.codex-plugin/plugin.json'];

for (const harness of readdirSync(join(root, 'plugins'), { withFileTypes: true })) {
  const path = MANIFESTS.map((m) => join(root, 'plugins', harness.name, m)).find((p) =>
    existsSync(p)
  );
  if (!harness.isDirectory() || !path) {
    continue;
  }
  const text = readFileSync(path, 'utf8');
  const manifest = JSON.parse(text);
  if (manifest.version !== version) {
    // Swap the version in place rather than reserializing, so the file keeps
    // Prettier's layout (JSON.stringify would put every array item on its own line).
    const stamped = text.replace(/("version"\s*:\s*)"[^"]*"/, `$1"${version}"`);
    writeFileSync(
      path,
      stamped === text ? `${JSON.stringify({ ...manifest, version }, null, 2)}\n` : stamped
    );
    process.stdout.write(`plugins/${harness.name}: ${manifest.version} -> ${version}\n`);
  }
}
