import { llms, loader } from 'fumadocs-core/source';
import { metaSchema, pageSchema } from 'fumadocs-core/source/schema';
import { defineDocs } from 'fumadocs-mdx/macro';

import { DOCS_URL, absoluteDocsUrl, docsRoute } from './shared';

const docs = defineDocs({
  dir: 'content/docs',
  docs: { schema: pageSchema },
  meta: { schema: metaSchema },
});

export const source = loader({
  baseUrl: docsRoute,
  source: docs.toFumadocsSource(),
});

/** `llms.txt`, `llms-full.txt` and each page's markdown twin. */
export const docsLlms = llms(source, {
  // Links read anywhere: absolute, on the website.
  renderUrl: (node) => `${DOCS_URL}${node.url}`,
  renderPage: async (page) => `# ${page.data.title} (${absoluteDocsUrl(page.url)})

${await page.data.getText('processed')}`,
});
