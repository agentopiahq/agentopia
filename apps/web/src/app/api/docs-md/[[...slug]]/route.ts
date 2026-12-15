import { source } from '@/docs/source';
import { agentResponse, docsPageMarkdown } from '@/markdown';
import { absoluteUrl } from '@/seo';

/**
 * Each docs page's markdown twin, served at the page's path with `.md`
 * (`/docs/get-started.md`, `/docs.md`) by a rewrite in next.config.mjs, and
 * for `Accept: text/markdown` by src/proxy.ts.
 */

export const dynamic = 'force-static';
// Other paths are 404s, never cached responses.
export const dynamicParams = false;

export async function GET(_req: Request, { params }: { params: Promise<{ slug?: string[] }> }) {
  const page = source.getPage((await params).slug);
  if (!page) {
    return new Response(null, { status: 404 });
  }
  return agentResponse(await docsPageMarkdown(page), 'text/markdown', absoluteUrl(page.url));
}

export function generateStaticParams() {
  return source.generateParams();
}
