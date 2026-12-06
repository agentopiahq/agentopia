#!/usr/bin/env node
// Checks, before the Release workflow publishes, that npm will trade this job's
// GitHub OIDC token for a publish token (trusted publishing). Yarn makes the
// same exchange inside `yarn npm publish`, but it swallows npm's answer and
// reports only "YN0033: No authentication configured for request", so a
// trusted publisher that is missing, expired or set up for another workflow
// looks the same as no setup at all. This prints npm's own reason and stops the
// job before anything is published or tagged. It never prints the token.
import { readFileSync } from 'node:fs';

const { name } = JSON.parse(
  readFileSync(new URL('../apps/cli/package.json', import.meta.url), 'utf8')
);
const registry = (process.env.YARN_NPM_PUBLISH_REGISTRY || 'https://registry.npmjs.org').replace(
  /\/+$/,
  ''
);
const { ACTIONS_ID_TOKEN_REQUEST_URL: requestUrl, ACTIONS_ID_TOKEN_REQUEST_TOKEN: requestToken } =
  process.env;

const SETUP = `On npmjs.com, ${name} > Settings > Trusted Publisher must name GitHub Actions with
organization "agentopiahq", repository "agentopia", workflow "release.yaml" and environment "npm",
and allow direct \`npm publish\` (new trusted publishers allow only \`npm stage publish\`).
A trusted publisher that has not published within 2 days of being added expires: delete it and
add it again, then re-run this job.`;

const fail = (message) => {
  process.stdout.write(`::error title=npm trusted publishing::${message.replace(/\n/g, ' ')}\n`);
  process.stderr.write(`${message}\n\n${SETUP}\n`);
  process.exit(1);
};

if (!requestUrl || !requestToken) {
  fail('No GitHub OIDC token is available: the job needs `id-token: write`.');
}

const audience = `npm:${new URL(registry).host}`;
const idUrl = new URL(requestUrl);
idUrl.searchParams.set('audience', audience);
const idResponse = await fetch(idUrl, { headers: { Authorization: `Bearer ${requestToken}` } });
if (!idResponse.ok) {
  fail(`GitHub refused an OIDC token (${idResponse.status}): ${await idResponse.text()}`);
}
const { value: idToken } = await idResponse.json();

const exchange = await fetch(
  `${registry}/-/npm/v1/oidc/token/exchange/package/${encodeURIComponent(name)}`,
  {
    method: 'POST',
    headers: { Authorization: `Bearer ${idToken}` },
  }
);
const body = await exchange.text();
let token;
try {
  token = JSON.parse(body).token;
} catch {
  token = undefined;
}
if (!exchange.ok || !token) {
  fail(`npm refused the trusted publishing exchange for ${name} (${exchange.status}): ${body}`);
}
process.stdout.write(`npm accepts this workflow as a trusted publisher of ${name}.\n`);
