import type { AriaLabelConfig } from '@xyflow/react';
import { useMemo } from 'react';
import { useI18n } from '../../i18n/context';

/** What React Flow says to screen readers, in the app's language and true to its keys. */
export function useGraphAriaLabels({
  canMove,
  canDelete,
}: {
  canMove: boolean;
  canDelete: boolean;
}): Partial<AriaLabelConfig> {
  const { t } = useI18n();
  return useMemo(() => {
    const node = [
      t('graph.a11y.node'),
      ...(canMove ? [t('graph.a11y.nodeMove')] : []),
      ...(canDelete ? [t('graph.a11y.nodeDelete')] : []),
    ].join(' ');
    return {
      'node.a11yDescription.default': node,
      'node.a11yDescription.keyboardDisabled': node,
      'node.a11yDescription.ariaLiveMessage': ({ x, y }: { x: number; y: number }) =>
        // React Flow says this even when the arrow keys were not let move anything.
        canMove ? t('graph.a11y.moved', { x: Math.round(x), y: Math.round(y) }) : '',
      'edge.a11yDescription.default': t(canDelete ? 'graph.a11y.edge' : 'graph.a11y.edgeView'),
      'minimap.ariaLabel': t('graph.minimap'),
      'handle.ariaLabel': t('graph.a11y.handle'),
      'controls.ariaLabel': t('graph.controls'),
    };
  }, [t, canMove, canDelete]);
}
