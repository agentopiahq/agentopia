import type { Node } from 'fumadocs-core/page-tree';
import { loader } from 'fumadocs-core/source';
import { metaSchema, pageSchema } from 'fumadocs-core/source/schema';
import { applyMdxPreset } from 'fumadocs-mdx/config';
import { defineDocs } from 'fumadocs-mdx/macro';

import { remarkNoTitle } from './remarkNoTitle';
import { DOCS_PATH } from './shared';

const docs = defineDocs({
  dir: 'src/content/docs',
  docs: {
    schema: pageSchema,
    // First, so the headings, table of contents and search never see an included title.
    mdxOptions: applyMdxPreset({ remarkPlugins: (plugins) => [remarkNoTitle, ...plugins] }),
  },
  meta: { schema: metaSchema },
});

/** Every docs page, under `DOCS_PATH`. */
export const source = loader({
  baseUrl: DOCS_PATH,
  source: docs.toFumadocsSource(),
});

export type DocsPage = ReturnType<typeof source.getPages>[number];

/** The docs pages in the sidebar's order: the order `llms.txt` and `llms-full.txt` list them in. */
export function docsPages(): DocsPage[] {
  const out: DocsPage[] = [];
  const visit = (node: Node) => {
    if (node.type === 'page') {
      const page = source.getNodePage(node);
      if (page && !out.includes(page)) {
        out.push(page);
      }
    } else if (node.type === 'folder') {
      if (node.index) {
        visit(node.index);
      }
      node.children.forEach(visit);
    }
  };
  source.getPageTree().children.forEach(visit);
  // Anything the tree leaves out, last.
  return [...out, ...source.getPages().filter((page) => !out.includes(page))];
}
