import type { Page } from '@playwright/test';
import { expect, phoneWithCopy, test } from './fixtures';

/** This spec's dots arrange themselves (the other specs turn that off). */
const withAutoLayout = (page: Page) =>
  page.addInitScript(() => {
    localStorage.setItem('km.graph.settings', JSON.stringify({ autoLayout: true }));
  });

const centre = async (page: Page, title: string) => {
  const b = await page.locator('.react-flow__node', { hasText: title }).boundingBox();
  if (!b) throw new Error(`${title} not drawn`);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
const distance = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y);

/** The canvas's zoom, to turn screen distances back into graph units. */
const zoomOf = async (page: Page) => {
  const style = (await page.locator('.react-flow__viewport').getAttribute('style')) ?? '';
  return Number(/scale\(([\d.]+)\)/.exec(style)?.[1] ?? '1');
};

/** Waits until `title` stops moving (the dots have settled). */
async function settled(page: Page, title: string): Promise<void> {
  let last = await centre(page, title);
  await expect
    .poll(
      async () => {
        const now = await centre(page, title);
        const moved = distance(now, last);
        last = now;
        return moved;
      },
      { timeout: 15_000, intervals: [400] },
    )
    .toBeLessThan(0.5);
}

test.describe('auto layout (forces)', () => {
  test('dots arrange themselves: linked ones come together, stacked ones part', async ({
    page,
    api,
  }) => {
    await withAutoLayout(page);
    // Two linked dots far apart, two unlinked ones on top of each other.
    const a = await api.createNode({ title: 'Near A', position: { x: -2000, y: 0 } });
    const b = await api.createNode({ title: 'Near B', position: { x: 2000, y: 0 } });
    await api.createEdge(a.id, b.id, 'pulls');
    await api.createNode({ title: 'Stack 1', position: { x: 0, y: 300 } });
    await api.createNode({ title: 'Stack 2', position: { x: 0, y: 300 } });
    await page.goto('/');
    await expect(page.locator('.react-flow__node')).toHaveCount(4);

    // The view fits the graph once it settles; then the link is short and the stack apart.
    await expect
      .poll(
        async () => {
          const zoom = await zoomOf(page);
          return distance(await centre(page, 'Near A'), await centre(page, 'Near B')) / zoom;
        },
        { timeout: 10_000 },
      )
      .toBeLessThan(600);
    await settled(page, 'Stack 1');
    const apart =
      distance(await centre(page, 'Stack 1'), await centre(page, 'Stack 2')) / (await zoomOf(page));
    expect(apart).toBeGreaterThan(10);
  });

  test('opens as it was left, without arranging itself again; a new note joins in', async ({
    page,
    api,
  }) => {
    await withAutoLayout(page);
    const hub = await api.createNode({ title: 'Hub' });
    for (let i = 0; i < 12; i++) {
      const n = await api.createNode({ title: `Leaf ${i}` });
      await api.createEdge(hub.id, n.id, 'has');
    }
    /** Where every dot is in the graph, whatever the view. */
    const places = () =>
      page.evaluate<Record<string, [number, number]>>(`Object.fromEntries(
        [...document.querySelectorAll('.react-flow__node')].map((el) => [
          el.textContent,
          el.style.transform.match(/-?[\\d.]+/g).slice(0, 2).map(Number),
        ]),
      )`);
    const furthest = (a: Record<string, number[]>, b: Record<string, number[]>) =>
      Math.max(
        ...Object.entries(a).map(([title, [x = 0, y = 0]]) =>
          Math.hypot(x - (b[title]?.[0] ?? Infinity), y - (b[title]?.[1] ?? Infinity)),
        ),
      );
    const dots = page.locator('.react-flow__node');
    await page.goto('/');
    await expect(dots).toHaveCount(13);
    await settled(page, 'Hub');
    await expect.poll(() => page.evaluate(`localStorage.getItem('km.graph.layout')`)).toBeTruthy();
    const fresh = await places();

    // Not what arranging it anew would give: only a remembered layout has these places.
    await page.evaluate(`
      const saved = JSON.parse(localStorage.getItem('km.graph.layout'));
      for (const place of Object.values(saved.at)) place[0] += 700;
      localStorage.setItem('km.graph.layout', JSON.stringify(saved));
    `);
    // Every view the graph is drawn in from the start, once its dots show.
    await page.addInitScript({
      content: `
        window.views = [];
        (function look() {
          const dot = document.querySelector('.react-flow__node');
          if (dot && getComputedStyle(dot).visibility === 'visible') {
            const view = document.querySelector('.react-flow__viewport').style.transform;
            if (window.views.at(-1) !== view) window.views.push(view);
          }
          requestAnimationFrame(look);
        })();
      `,
    });
    await page.reload();
    await expect(dots).toHaveCount(13);
    const shifted = Object.fromEntries(
      Object.entries(fresh).map(([title, [x, y]]) => [title, [x + 700, y]]),
    );
    expect(furthest(shifted, await places())).toBeLessThan(1.5); // from the first look on
    await page.waitForTimeout(700);
    expect(furthest(shifted, await places())).toBeLessThan(1.5);
    expect(await page.evaluate('window.views.length')).toBe(1); // fitted at once, no glide

    const added = await api.createNode({ title: 'Added' });
    await api.createEdge(hub.id, added.id, 'has');
    await page.reload();
    await expect(dots).toHaveCount(14);
    await settled(page, 'Hub');
    const now = await places();
    // As near as the other leaves, not left where new dots start.
    const fromHub = (title: string) => furthest({ x: now[title] ?? [] }, { x: now.Hub ?? [] });
    expect(fromHub('Added')).toBeLessThan(fromHub('Leaf 0') * 1.3);
  });

  test('Arrange Graph Anew: the dots gather, spread out again and are fitted', async ({
    page,
    api,
    isMobile,
  }) => {
    test.skip(isMobile, 'Keyboard; covered on desktop.');
    await withAutoLayout(page);
    const hub = await api.createNode({ title: 'Hub' });
    for (let i = 0; i < 12; i++) {
      const n = await api.createNode({ title: `Leaf ${i}` });
      await api.createEdge(hub.id, n.id, 'has');
    }
    await page.goto('/');
    await expect(page.locator('.react-flow__node')).toHaveCount(13);
    await settled(page, 'Hub');
    const memory = () => page.evaluate<string>(`localStorage.getItem('km.graph.layout')`);
    // How far the dots reach in the graph, frame by frame from now on.
    const watchSpread = () =>
      page.evaluate(`
        window.spreads = [];
        window.watch = (window.watch ?? 0) + 1;
        (function look(id) {
          if (id !== window.watch) return;
          const at = [...document.querySelectorAll('.react-flow__node')].map((el) =>
            el.style.transform.match(/-?[\\d.]+/g).slice(0, 2).map(Number),
          );
          const xs = at.map((p) => p[0]);
          window.spreads.push(Math.max(...xs) - Math.min(...xs));
          requestAnimationFrame(() => look(id));
        })(window.watch);
      `);
    const spreads = () => page.evaluate<number[]>('window.spreads');
    const inView = async () => {
      const canvas = await page.getByTestId('graph-canvas').boundingBox();
      if (!canvas) throw new Error('no canvas');
      for (const dot of await page.locator('.km-node').all()) {
        const b = await dot.boundingBox();
        if (!b) return false;
        if (b.x < canvas.x || b.x + b.width > canvas.x + canvas.width) return false;
        if (b.y < canvas.y || b.y + b.height > canvas.y + canvas.height) return false;
      }
      return true;
    };
    const before = await memory();
    // Looking elsewhere, by hand: the graph comes back into view.
    const canvas = await page.getByTestId('graph-canvas').boundingBox();
    if (!canvas) throw new Error('no canvas');
    await page.mouse.move(canvas.x + canvas.width - 300, canvas.y + 60);
    await page.mouse.down();
    await page.mouse.move(canvas.x + 100, canvas.y + 60, { steps: 5 });
    await page.mouse.up();

    await watchSpread();
    await page.getByRole('button', { name: 'Arrange Graph Anew' }).click();
    await expect.poll(memory, { timeout: 15_000 }).not.toBe(before); // settled, and remembered
    const seen = await spreads();
    const end = seen.at(-1) ?? 0;
    expect(Math.min(...seen)).toBeLessThan(end / 2); // gathered...
    const between = seen.filter((s) => s > end * 0.4 && s < end * 0.9);
    expect(between.length).toBeGreaterThan(1); // ...and seen on its way out, not in one jump
    await expect.poll(inView).toBe(true);

    // The shortcut too; the dots can be dragged as ever afterwards.
    const second = await memory();
    await page.keyboard.press('Shift+2');
    await expect.poll(memory, { timeout: 15_000 }).not.toBe(second);
    await settled(page, 'Hub'); // the glide to it all is over too
    const from = await centre(page, 'Hub');
    const leaf = await centre(page, 'Leaf 0');
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 150, from.y + 80, { steps: 15 });
    await expect.poll(async () => distance(await centre(page, 'Leaf 0'), leaf)).toBeGreaterThan(20);
    await page.mouse.up();

    // Arranging by hand: no such button.
    await page.getByRole('button', { name: 'Graph Settings' }).click();
    await page.getByRole('checkbox', { name: 'Arrange automatically' }).uncheck();
    await expect(page.getByRole('button', { name: 'Arrange Graph Anew' })).toHaveCount(0);
  });

  test('the phone app has no button to arrange the graph anew', async ({ page, api }) => {
    await withAutoLayout(page);
    await api.createNode({ title: 'Solo' });
    await phoneWithCopy(page, api);
    await expect(page.getByRole('button', { name: 'Fit Graph to Screen' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Arrange Graph Anew' })).toHaveCount(0);
  });

  test('dragging moves the others along, and saves no position', async ({
    page,
    api,
    isMobile,
  }) => {
    test.skip(isMobile, 'Mouse drag; touch goes through the same React Flow events.');
    await withAutoLayout(page);
    const hub = await api.createNode({ title: 'Hub', position: { x: 0, y: 0 } });
    for (const title of ['One', 'Two']) {
      const n = await api.createNode({ title, position: { x: 40, y: 40 } });
      await api.createEdge(hub.id, n.id, 'has');
    }
    await page.goto('/');
    await settled(page, 'Hub');
    const before = { hub: await centre(page, 'Hub'), one: await centre(page, 'One') };
    await page.mouse.move(before.hub.x, before.hub.y);
    await page.mouse.down();
    await page.mouse.move(before.hub.x + 250, before.hub.y + 150, { steps: 20 });
    // While held, the others are pulled along.
    await expect
      .poll(async () => distance(await centre(page, 'One'), before.one))
      .toBeGreaterThan(20);
    const one = await centre(page, 'One');
    await page.mouse.up();
    expect(distance(one, before.one)).toBeGreaterThan(20);
    await settled(page, 'Hub');
    expect((await api.getNode(hub.id)).position).toEqual({ x: 0, y: 0 });
  });

  test('the forces are tuned in the graph settings, on the phone too', async ({ page, api }) => {
    await withAutoLayout(page);
    await api.createNode({ title: 'Solo' });
    await phoneWithCopy(page, api);
    await page.getByRole('link', { name: 'Graph settings' }).click();
    const forces = page.getByRole('region', { name: 'Forces' });
    await expect(forces.getByRole('checkbox', { name: 'Arrange automatically' })).toBeChecked();
    await expect(forces.getByRole('slider', { name: 'Push apart' })).toBeVisible();
  });

  test('Reveal in Graph stays on the node while the dots settle', async ({
    page,
    api,
    isMobile,
  }) => {
    test.skip(isMobile, 'Right-click; checks the canvas viewport.');
    await withAutoLayout(page);
    const target = await api.createNode({ title: 'Target', position: { x: 2000, y: 2000 } });
    for (const title of ['Far 1', 'Far 2', 'Far 3']) {
      await api.createNode({ title, position: { x: -2000, y: -2000 } });
    }
    await page.goto(`/nodes/${target.id}`);
    await page
      .getByRole('navigation', { name: 'Nodes' })
      .getByRole('link', { name: /Target/ })
      .click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Reveal in Graph' }).click();
    await expect(page).toHaveURL(/\/$/);
    // Centred on it (not zoomed out to the whole graph), and kept there as it settles.
    const box = await page.getByTestId('graph-canvas').boundingBox();
    if (!box) throw new Error('no canvas');
    const offCentre = async () => {
      const c = await centre(page, 'Target');
      return distance(c, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    };
    await settled(page, 'Target');
    await expect.poll(offCentre).toBeLessThan(box.width / 4);
    await page.waitForTimeout(1_000); // past the first settle: no jump to the overview
    expect(await offCentre()).toBeLessThan(box.width / 4);
  });

  test('turned off: back to arranging by hand, with saved positions', async ({
    page,
    api,
    isMobile,
  }) => {
    test.skip(isMobile, 'Mouse drag; covered on desktop.');
    await withAutoLayout(page);
    const n = await api.createNode({ title: 'Placed', position: { x: 0, y: 0 } });
    await api.createNode({ title: 'Other', position: { x: 300, y: 0 } });
    await page.goto('/');
    await page.getByRole('button', { name: 'Graph Settings' }).click();
    const panel = page.getByRole('region', { name: 'Graph settings' });
    await panel.getByRole('checkbox', { name: 'Arrange automatically' }).uncheck();
    await expect(panel.getByRole('region', { name: 'Push when dragging' })).toBeVisible();
    await expect(panel.getByRole('slider', { name: 'Push apart' })).toBeDisabled();
    const start = await centre(page, 'Placed');
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 120, start.y + 80, { steps: 10 });
    await page.mouse.up();
    await expect.poll(async () => (await api.getNode(n.id)).position?.x ?? 0).toBeGreaterThan(0);
  });
});
