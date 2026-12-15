import { createMDX } from 'fumadocs-mdx/next';

const withMDX = createMDX();

/** @type {import('next').NextConfig} */
const config = {
  // The live demos run the real office: the viewer and core ship as TypeScript source.
  transpilePackages: ['@agentopia/viewer', '@agentopia/core'],
  reactStrictMode: true,
  async redirects() {
    return [{ source: '/', destination: '/docs', permanent: false }];
  },
  async rewrites() {
    // Every page has a markdown twin, for agents: `/docs/get-started.md`.
    return [
      { source: '/docs/:path*.md', destination: '/llms.mdx/docs/:path*.md' },
      { source: '/docs.md', destination: '/llms.mdx/docs.md' },
    ];
  },
};

export default withMDX(config);
