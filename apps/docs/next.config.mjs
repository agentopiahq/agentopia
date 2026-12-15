import { createMDX } from 'fumadocs-mdx/next';

const withMDX = createMDX();

/** @type {import('next').NextConfig} */
const config = {
  // The docs are a zone of the website: www.agentopia.town/docs is rewritten here
  // (apps/web's next.config). Keep in step with BASE_PATH in src/lib/shared.ts.
  basePath: '/docs',
  // The live demos run the real office: the viewer and core ship as TypeScript source.
  transpilePackages: ['@agentopia/viewer', '@agentopia/core'],
  reactStrictMode: true,
  async rewrites() {
    // Every page has a markdown twin, for agents: `/docs/get-started.md`.
    return [{ source: '/:path*.md', destination: '/llms.mdx/:path*.md' }];
  },
};

export default withMDX(config);
