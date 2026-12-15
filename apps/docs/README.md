# @agentopia/docs

The documentation site, built with [Fumadocs](https://fumadocs.dev) on Next.js.

```sh
yarn --cwd apps/docs dev     # http://localhost:3002
yarn --cwd apps/docs build
```

- Pages are MDX in `content/docs/`; each folder's `meta.json` orders the sidebar.
- Live demos are React components in `src/components/demos/`, registered in
  `src/components/mdx.tsx` so any page can use them:
  - `<OfficeDemo />` mounts the real office (`@agentopia/viewer/hero`, embedded) on the
    website's made-up sessions.
  - `<BusPlayground />` steps through core's recorded bus files
    (`packages/core/fixtures/`) with core's own adapter and reducer.
- Every page has a markdown twin at `<page>.md`, plus `/llms.txt` and `/llms-full.txt`.
