import { displayTitle, hiddenTitle, type EdgeWithNeighbor, type GraphNode } from '@km/core';
import { useRef } from 'react';
import { Link, useNavigate } from 'react-router';
import { useNodeEdges } from '../../api/queries';
import { ArrowLeftIcon, LinkInIcon, LinkOutIcon } from '../../components/icons';
import { useNarrowScreen } from '../../hooks/narrowScreen';
import { useI18n } from '../../i18n/context';
import { WikiMarkdown } from './WikiMarkdown';
import { TagChip } from '../tags/TagChip';
import { sortTagIds, useTagIndex } from '../tags/useTagIndex';

/** Did the app itself get here (so Back stays in the app)? React Router keeps an index. */
function canGoBack(): boolean {
  const state = window.history.state as { idx?: unknown } | null;
  return typeof state?.idx === 'number' && state.idx > 0;
}

/** A node to read, not edit (read-only mode, e.g. the phone app). */
export function NodeView({ node }: { node: GraphNode }) {
  const { t, errorText } = useI18n();
  const index = useTagIndex();
  const edges = useNodeEdges(node.id);
  const tags = sortTagIds(node.tagIds, index);
  const props = Object.entries(node.props);
  const otherName = hiddenTitle(node);
  const narrow = useNarrowScreen();
  const navigate = useNavigate();
  const linksRef = useRef<HTMLElement>(null);
  const linkCount = edges.data ? edges.data.outgoing.length + edges.data.incoming.length : null;

  return (
    <div className="node-page node-view">
      <section className="node-main">
        {narrow && (
          <button
            type="button"
            className="subtle node-view-back"
            onClick={() => {
              if (canGoBack()) void navigate(-1);
              else void navigate('/');
            }}
          >
            <ArrowLeftIcon size={16} />
            {t('nodeView.back')}
          </button>
        )}
        <h1 className="node-view-title">{displayTitle(node)}</h1>
        {otherName !== null && <p className="muted node-view-other-name">{otherName}</p>}
        {linkCount !== null && linkCount > 0 && (
          <button
            type="button"
            className="subtle node-view-jump"
            onClick={() => {
              linksRef.current?.scrollIntoView({ block: 'start' });
              linksRef.current?.focus({ preventScroll: true });
            }}
          >
            {t('nodeView.linked', { count: linkCount })}
          </button>
        )}
        {tags.length > 0 && (
          <div className="tag-chips" role="group" aria-label={t('tags.heading')}>
            {tags.map((tag) => (
              <TagChip key={tag.tag.id} node={tag} showPath />
            ))}
          </div>
        )}
        <article className="markdown-preview" data-testid="markdown-preview">
          <WikiMarkdown>{node.content}</WikiMarkdown>
        </article>
      </section>
      <aside className="node-side">
        <section
          ref={linksRef}
          tabIndex={-1}
          className="panel node-view-links"
          aria-label={t('links.heading')}
        >
          <h3>{t('links.heading')}</h3>
          {edges.isError && <p className="error">{errorText(edges.error)}</p>}
          {edges.data && (
            <>
              <LinkList label={t('links.outgoing')} items={edges.data.outgoing} outgoing />
              <LinkList label={t('links.incoming')} items={edges.data.incoming} />
            </>
          )}
        </section>
        {props.length > 0 && (
          <section className="panel" aria-label={t('props.heading')}>
            <h3>{t('props.heading')}</h3>
            <dl className="props-view">
              {props.map(([key, value]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{typeof value === 'string' ? value : JSON.stringify(value)}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}
      </aside>
    </div>
  );
}

/** One row per link, big enough to tap: direction, relation, the node at the other end. */
function LinkList(props: { label: string; items: EdgeWithNeighbor[]; outgoing?: boolean }) {
  const { t } = useI18n();
  const Icon = props.outgoing ? LinkOutIcon : LinkInIcon;
  return (
    <div className="edge-group">
      <h4>{props.label}</h4>
      {props.items.length === 0 ? (
        <p className="muted">{t('links.none')}</p>
      ) : (
        <ul className="link-rows" data-testid={`edges-${props.outgoing ? 'outgoing' : 'incoming'}`}>
          {props.items.map(({ edge, neighbor }) => (
            <li key={edge.id}>
              <Link className="link-row" to={`/nodes/${neighbor.id}`}>
                <Icon size={16} className="link-row-dir" />
                {/* The icon is only seen: say the direction in the link's name too. */}
                <span className="visually-hidden">{props.label}: </span>
                <span className="relation-chip">{edge.name}</span>
                <span className="link-row-title">{displayTitle(neighbor)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
