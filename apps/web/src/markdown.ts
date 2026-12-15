import {
  ABOUT,
  CONTACT_EMAIL,
  COPYRIGHT_HOLDER,
  DESCRIPTION,
  GITHUB_URL,
  LINKEDIN_URL,
  NPM_URL,
  TITLE,
  X_URL,
} from '@/constants';
import type { DocsPage } from '@/docs/source';
import { getFileContent } from '@/lib/file';
import { PAGES, ROUTES, type Route, absoluteUrl, markdownPath } from '@/seo';

/**
 * The site in markdown, for agents: each page's `.md` twin, `llms.txt` (the
 * map, after llmstxt.org) and `llms-full.txt` (every page in one file).
 */

/** Site-relative links (`](/privacy)`) made absolute, so the markdown reads anywhere. */
export const absolutizeLinks = (markdown: string): string =>
  markdown.replace(/\]\(\//g, `](${absoluteUrl('/')}/`);

export async function pageMarkdown(route: Route): Promise<string> {
  return absolutizeLinks(await getFileContent(PAGES[route].markdown));
}

/** A docs page's markdown twin: its title, its description if it has one, and its text with links made absolute. */
export async function docsPageMarkdown(page: DocsPage): Promise<string> {
  const body = absolutizeLinks(await page.data.getText('processed'));
  const description = page.data.description ? `> ${page.data.description}\n\n` : '';
  return `# ${page.data.title}\n\n${description}${body.trim()}\n`;
}

/**
 * `llms.txt`, with the docs pages (`docsPages()`, passed in so this module
 * stays free of the docs' MDX build) listed in their own section.
 */
export function llmsTxt(docsPages: DocsPage[] = []): string {
  const pages = ROUTES.map(
    (route) =>
      `- [${PAGES[route].name}](${absoluteUrl(markdownPath(route))}): ${PAGES[route].summary}`
  );
  const docs = docsPages.map(
    (page) =>
      `- [${page.data.title}](${absoluteUrl(markdownPath(page.url))})${page.data.description ? `: ${page.data.description}` : ''}`
  );
  return (
    [
      `# ${TITLE}`,
      `> ${DESCRIPTION}`,
      ...ABOUT,
      `${TITLE} is free and open source (MIT). It is made by ${COPYRIGHT_HOLDER}; write to ${CONTACT_EMAIL}.`,
      ['## Pages', ...pages].join('\n'),
      ...(docs.length > 0 ? [['## Docs', ...docs].join('\n')] : []),
      [
        '## Source',
        `- [GitHub repository](${GITHUB_URL}): the code, with its README and ARCHITECTURE.md`,
        `- [npm package](${NPM_URL}): \`agentopiahq\`, the \`agentopia\` command (\`npm i -g agentopiahq\`, then \`agentopia start\`)`,
        `- [X](${X_URL}): ${TITLE} on X (@agentopiahq)`,
        `- [LinkedIn](${LINKEDIN_URL}): ${TITLE}'s company page`,
      ].join('\n'),
      [
        '## Optional',
        `- [Everything in one file](${absoluteUrl('/llms-full.txt')}): every page and docs page above, in full`,
      ].join('\n'),
    ].join('\n\n') + '\n'
  );
}

/** `llms-full.txt`: every page, then the docs pages (passed in, as for `llmsTxt`). */
export async function llmsFullTxt(docsPages: DocsPage[] = []): Promise<string> {
  // The about page shares the home page's markdown: include each file once.
  const routes = ROUTES.filter(
    (route, i) => ROUTES.findIndex((other) => PAGES[other].markdown === PAGES[route].markdown) === i
  );
  const sections = await Promise.all(
    routes.map(
      async (route) =>
        `<!-- ${absoluteUrl(route)} (updated ${PAGES[route].modified}) -->\n\n${(await pageMarkdown(route)).trim()}`
    )
  );
  const docs = await Promise.all(
    docsPages.map(
      async (page) =>
        `<!-- ${absoluteUrl(page.url)} -->\n\n${(await docsPageMarkdown(page)).trim()}`
    )
  );
  return [...sections, ...docs].join('\n\n---\n\n') + '\n';
}

/** A markdown or text response for agents, pointing back at the page it stands for. */
export function agentResponse(
  body: string,
  type: 'text/markdown' | 'text/plain',
  canonical?: string
) {
  const headers = new Headers({
    'Content-Type': `${type}; charset=utf-8`,
    Vary: 'Accept',
    'X-Robots-Tag': 'noindex',
  });
  if (canonical) {
    headers.set('Link', `<${canonical}>; rel="canonical"`);
  }
  return new Response(body, { headers });
}

export async function markdownResponse(route: Route) {
  return agentResponse(await pageMarkdown(route), 'text/markdown', absoluteUrl(route));
}
