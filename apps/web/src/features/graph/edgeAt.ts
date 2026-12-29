/**
 * The link drawn at a point of the page, for links that let the pointer through
 * (wikilinks, the local graph's): a drag on them pans the canvas, and only the
 * right-click asks what is there. Uses the wide invisible line React Flow draws
 * over each link.
 */
export function edgeIdAt(canvas: Element, x: number, y: number): string | null {
  // Last drawn first: where links cross, the one on top.
  const paths = [
    ...canvas.querySelectorAll<SVGPathElement>('.react-flow__edge-interaction'),
  ].reverse();
  for (const path of paths) {
    const toPath = path.getScreenCTM()?.inverse();
    if (!toPath || !path.isPointInStroke(new DOMPoint(x, y).matrixTransform(toPath))) continue;
    return path.closest('.react-flow__edge')?.getAttribute('data-id') ?? null;
  }
  return null;
}
