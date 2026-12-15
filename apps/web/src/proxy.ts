import { type NextRequest, NextResponse } from 'next/server';

import { DOCS_PATH } from '@/docs/shared';
import { acceptsMarkdown, discoveryLinks, markdownPath } from '@/seo';

/** Where a page's markdown is served from: its twin, or for a docs page, the route behind the twins. */
const markdownSource = (path: string): string =>
  path === DOCS_PATH || path.startsWith(`${DOCS_PATH}/`)
    ? `/api/docs-md${path.slice(DOCS_PATH.length)}`
    : markdownPath(path);

/**
 * Content negotiation for agents: a page asked for with `Accept:
 * text/markdown` gets its markdown twin instead, and every page names its
 * sitemap, `llms.txt` and markdown in a `Link` header. `Vary: Accept` keeps
 * caches from handing one to the other.
 */
export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (path.endsWith('.md')) {
    // A twin itself.
    return NextResponse.next();
  }
  if (acceptsMarkdown(request.headers.get('accept'))) {
    return NextResponse.rewrite(new URL(markdownSource(path), request.url), {
      headers: { Vary: 'Accept' },
    });
  }
  const response = NextResponse.next();
  response.headers.set('Vary', 'Accept');
  response.headers.set('Link', discoveryLinks(path));
  return response;
}

/** Every page in `PAGES`, and the docs (a matcher must be a literal). */
export const config = { matcher: ['/', '/about', '/privacy', '/terms', '/docs', '/docs/:path*'] };
