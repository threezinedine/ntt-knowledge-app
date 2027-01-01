import { createWikilinkResolver, wikilinkText } from '@km/core';
import { useMemo } from 'react';
import Markdown, { type Components } from 'react-markdown';
import { Link } from 'react-router';
import remarkGfm from 'remark-gfm';
import { useGraph } from '../../api/queries';
import { remarkWikilinks } from './remarkWikilinks';

const components: Components = {
  // Wikilinks stay in the app (router links); other links are left as they are.
  a: ({ href, className, children, node: _node, ...rest }) =>
    className === 'wikilink' && href ? (
      <Link to={href} className={className}>
        {children}
      </Link>
    ) : (
      <a href={href} className={className} {...rest}>
        {children}
      </a>
    ),
};

const NO_IMAGES = ['img'];

/**
 * A node's markdown with its [[wikilinks]] as links to the nodes they name.
 * `images: false` for text the user didn't write: an image is a request to
 * whatever address the text names.
 */
export function WikiMarkdown({ children, images = true }: { children: string; images?: boolean }) {
  const nodes = useGraph().data?.nodes;
  const plugins = useMemo(() => {
    const byId = new Map((nodes ?? []).map((n) => [n.id, n]));
    return [
      remarkGfm,
      remarkWikilinks(createWikilinkResolver(nodes ?? []), (link, id) => {
        const node = byId.get(id);
        return node ? wikilinkText(link, node) : (link.label ?? link.target);
      }),
    ];
  }, [nodes]);
  // react-markdown does not render raw HTML by default, so this is XSS-safe.
  return (
    <Markdown
      remarkPlugins={plugins}
      components={components}
      disallowedElements={images ? null : NO_IMAGES}
    >
      {children}
    </Markdown>
  );
}
