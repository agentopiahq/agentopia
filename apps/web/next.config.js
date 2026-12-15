/** The sites that may frame the home page's office (localhost for their dev servers). */
const FRAME_ANCESTORS = [
  "'self'",
  'https://starfish.sh',
  'https://www.starfish.sh',
  'http://localhost:*',
];

/**
 * The docs app (apps/docs), served under /docs by the rewrites below: its own
 * Vercel deployment in production, its dev server (`yarn --cwd apps/docs dev`)
 * locally. It has `basePath: '/docs'`, so paths pass through unchanged.
 */
const DOCS_ORIGIN =
  process.env.DOCS_ORIGIN ??
  (process.env.NODE_ENV === 'production'
    ? 'https://agentopia-docs.vercel.app'
    : 'http://localhost:3002');

/** @type {import('next').NextConfig} */
module.exports = {
  transpilePackages: ['@agentopia/lib', '@agentopia/viewer', '@agentopia/core'],
  reactStrictMode: true,
  // The office's bottom corners hold its credits and controls.
  devIndicators: { position: 'top-right' },
  pageExtensions: ['js', 'jsx', 'md', 'mdx', 'ts', 'tsx'],
  async redirects() {
    // The one-page docs' markdown twin, from before the docs were their own app.
    return [{ source: '/docs.md', destination: '/docs/index.md', permanent: true }];
  },
  async rewrites() {
    return [
      {
        source: '/s/:slug*',
        destination: '/api/script/:slug*',
      },
      { source: '/docs', destination: `${DOCS_ORIGIN}/docs` },
      { source: '/docs/:path*', destination: `${DOCS_ORIGIN}/docs/:path*` },
    ];
  },
  headers: async () => [
    // Pages answer `Accept: text/markdown` with their markdown (src/proxy.ts),
    // so caches must keep the two apart.
    ...['/', '/about', '/privacy', '/terms'].map((source) => ({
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
