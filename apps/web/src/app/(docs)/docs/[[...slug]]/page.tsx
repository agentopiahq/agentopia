import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
  MarkdownCopyButton,
  ViewOptionsPopover,
} from 'fumadocs-ui/layouts/docs/page';
import { createRelativeLink } from 'fumadocs-ui/mdx';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { TITLE, X_HANDLE } from '@/constants';
import { getMDXComponents } from '@/docs/mdx';
import { gitConfig } from '@/docs/shared';
import { source } from '@/docs/source';
import { OG_IMAGE, markdownPath } from '@/seo';

interface Props {
  params: Promise<{ slug?: string[] }>;
}

export default async function Page(props: Props) {
  const page = source.getPage((await props.params).slug);
  if (!page) {
    notFound();
  }

  const { body: MDX, toc } = await page.data.load();
  const markdownUrl = markdownPath(page.url);

  return (
    <DocsPage toc={toc} full={page.data.full}>
      <DocsTitle>{page.data.title}</DocsTitle>
      {page.data.description && (
        <DocsDescription className="mb-0">{page.data.description}</DocsDescription>
      )}
      <div className="flex flex-row items-center gap-2 border-b pb-6">
        <MarkdownCopyButton markdownUrl={markdownUrl} />
        <ViewOptionsPopover
          markdownUrl={markdownUrl}
          githubUrl={`https://github.com/${gitConfig.user}/${gitConfig.repo}/blob/${gitConfig.branch}/${gitConfig.contentDir}/${encodeURI(page.path)}`}
        />
      </div>
      <DocsBody>
        <MDX components={getMDXComponents({ a: createRelativeLink(source, page) })} />
      </DocsBody>
    </DocsPage>
  );
}

export async function generateStaticParams() {
  return source.generateParams();
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const page = source.getPage((await props.params).slug);
  if (!page) {
    notFound();
  }
  const { title, description } = page.data;
  const fullTitle = `${title} | ${TITLE} Docs`;
  return {
    title,
    description,
    alternates: {
      canonical: page.url,
      types: { 'text/markdown': markdownPath(page.url) },
    },
    openGraph: {
      type: 'article',
      siteName: TITLE,
      locale: 'en_US',
      url: page.url,
      title: fullTitle,
      description,
      images: [OG_IMAGE],
    },
    twitter: {
      card: 'summary_large_image',
      site: X_HANDLE,
      creator: X_HANDLE,
      title: fullTitle,
      description,
      images: [OG_IMAGE],
    },
  };
}
