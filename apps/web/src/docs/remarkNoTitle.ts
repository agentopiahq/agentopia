import { replaceSource } from 'fumadocs-core/mdx-plugins/stringifier';

interface MdNode {
  type: string;
  depth?: number;
  children?: MdNode[];
}

type VFile = Parameters<typeof replaceSource>[0];

/**
 * Drops every `# title` heading. A docs page's title is its frontmatter's, so
 * this only takes out the own title of a file a page includes, such as the
 * CLI's changelog (`# agentopiahq`): from the page, and from its markdown twin.
 * Runs after `<include>`s are filled in.
 */
export function remarkNoTitle() {
  return (tree: MdNode, file: VFile) => {
    const strip = (node: MdNode) => {
      if (!node.children) {
        return;
      }
      node.children = node.children.filter((child) => {
        const title = child.type === 'heading' && child.depth === 1;
        if (title) {
          replaceSource(file, child as Parameters<typeof replaceSource>[1], '');
        }
        return !title;
      });
      node.children.forEach(strip);
    };
    strip(tree);
  };
}
