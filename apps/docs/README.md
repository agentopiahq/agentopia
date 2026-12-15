# @agentopia/docs

The documentation site, built with [Fumadocs](https://fumadocs.dev) on Next.js. It is a
zone of the website: this app has `basePath: '/docs'`, and the website (`apps/web`)
rewrites `www.agentopia.town/docs/*` to it, so the docs live on the main domain. Deploy it
as its own Vercel project (root directory `apps/docs`) and point the website's
`DOCS_ORIGIN` at that deployment (by default `https://agentopia-docs.vercel.app`).

Next adds the base path to links and its own assets, but not to `public/` files, `fetch`es
or metadata URLs: use `BASE_PATH` / `absoluteDocsUrl` from `src/lib/shared.ts` there.

```sh
yarn --cwd apps/docs dev     # http://localhost:3002/docs (or through the website's dev server)
yarn --cwd apps/docs build
```

- Pages are MDX in `content/docs/`; each folder's `meta.json` orders the sidebar.
- Live demos are React components in `src/components/demos/`, registered in
  `src/components/mdx.tsx` so any page can use them:
  - `<OfficeDemo />` mounts the real office (`@agentopia/viewer/hero`, embedded) on the
    website's made-up sessions.
  - `<BusPlayground />` steps through core's recorded bus files
    (`packages/core/fixtures/`) with core's own adapter and reducer.
- Every page has a markdown twin at `/docs/<page>.md` (`/docs/index.md` for the home page),
  plus `/docs/llms.txt`, `/docs/llms-full.txt` and `/docs/sitemap.xml`, which the website's
  `llms.txt` and `robots.txt` name.
