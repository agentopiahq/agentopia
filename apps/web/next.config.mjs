/** The sites that may frame the home page's office (localhost for their dev servers). */
const FRAME_ANCESTORS = [
  "'self'",
  'https://starfish.sh',
  'https://www.starfish.sh',
  'http://localhost:*',
];

import { createMDX } from 'fumadocs-mdx/next';

/** The docs' pages (src/content/docs), compiled by Fumadocs. */
const withMDX = createMDX();

/** The pages that answer `Accept: text/markdown` with their markdown (src/proxy.ts). */
const NEGOTIATED = ['/', '/about', '/privacy', '/terms', '/docs', '/docs/:path+'];

/** @type {import('next').NextConfig} */
const config = {
  transpilePackages: ['@agentopia/lib', '@agentopia/viewer', '@agentopia/core'],
  reactStrictMode: true,
  // The office's bottom corners hold its credits and controls.
  devIndicators: { position: 'top-right' },
  pageExtensions: ['js', 'jsx', 'md', 'mdx', 'ts', 'tsx'],
  async rewrites() {
    return [
      {
        source: '/s/:slug*',
        destination: '/api/script/:slug*',
      },
      // The docs pages' markdown twins: the page's path with `.md`.
      { source: '/docs.md', destination: '/api/docs-md' },
      { source: '/docs/:path+.md', destination: '/api/docs-md/:path+' },
    ];
  },
  headers: async () => [
    // Pages answer `Accept: text/markdown` with their markdown (src/proxy.ts),
    // so caches must keep the two apart.
    ...NEGOTIATED.map((source) => ({
      source,
      headers: [{ key: 'Vary', value: 'Accept' }],
    })),
    {
      // Every page but the home page refuses to be framed.
      source: '/:path+',
      headers: [
        {
          key: 'Content-Security-Policy',
          value: "frame-ancestors 'none';",
        },
        {
          key: 'X-Frame-Options',
          value: 'DENY',
        },
      ],
    },
    {
      // The home page is the office alone, so the sites allowed may show it in an iframe.
      source: '/',
      headers: [
        {
          key: 'Content-Security-Policy',
          value: `frame-ancestors ${FRAME_ANCESTORS.join(' ')};`,
        },
      ],
    },
  ],
  experimental: {
    // The site and the docs each have their own root layout, so a URL that
    // matches neither gets app/global-not-found.tsx.
    globalNotFound: true,
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
        port: '',
        search: '',
      },
    ],
  },
};

export default withMDX(config);
