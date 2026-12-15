export const appName = 'Agentopia';

/**
 * Where the docs sit on the website: the app's `basePath` (next.config.mjs
 * keeps its own copy). Next adds it to links and its own assets, but not to
 * `public/` files, `fetch`es or metadata URLs, which add it themselves.
 */
export const BASE_PATH = '/docs';

/** Routes inside the app, under `BASE_PATH`. */
export const docsRoute = '/';

/** The website the docs are a part of (the website's own canonical origin). */
export const SITE_URL = 'https://www.agentopia.town';

/** The docs, absolute: canonical URLs, the sitemap and `llms.txt`. */
export const DOCS_URL = `${SITE_URL}${BASE_PATH}`;

/** A docs route (`/get-started`), absolute. The docs home is `DOCS_URL` itself. */
export const absoluteDocsUrl = (route: string): string =>
  route === '/' ? DOCS_URL : `${DOCS_URL}${route}`;

/** Where a page's markdown twin lives: the route with `.md`, and `/index.md` for the docs home. */
export const markdownRoute = (route: string): string =>
  route === '/' ? '/index.md' : `${route}.md`;

/** The repository the "edit on GitHub" links point at. */
export const gitConfig = {
  user: 'agentopiahq',
  repo: 'agentopia',
  branch: 'main',
  /** Where the pages live in the repository. */
  contentDir: 'apps/docs/content/docs',
};
