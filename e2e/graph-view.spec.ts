import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

const zoomOf = async (page: Page): Promise<number> => {
  const style = await page.locator('.react-flow__viewport').getAttribute('style');
  return Number(/scale\(([\d.]+)\)/.exec(style ?? '')?.[1]);
};
const placeOf = async (page: Page, title: string) => {
  const box = await page.locator('.react-flow__node', { hasText: title }).boundingBox();
  if (!box) throw new Error(`${title} not drawn`);
  return box;
};

test.describe('the graph’s view', () => {
  test.beforeEach(({ isMobile }) => {
    test.skip(isMobile, 'Mouse and keyboard; covered on desktop.');
  });

  test('a zoom by the buttons is still there after visiting a note', async ({ page, api }) => {
    await api.createNode({ title: 'One', position: { x: 0, y: 0 } });
    await api.createNode({ title: 'Two', position: { x: 300, y: 0 } });
    await page.goto('/');
    await expect(page.locator('.react-flow__node')).toHaveCount(2);
    const start = await zoomOf(page);
    await page.getByRole('button', { name: 'Zoom Out' }).click();
    await page.getByRole('button', { name: 'Zoom Out' }).click();
    await expect.poll(() => zoomOf(page)).toBeLessThan(start * 0.75);
    const zoom = await zoomOf(page);
    await page.locator('.react-flow__node', { hasText: 'One' }).dblclick();
    await expect(page).toHaveURL(/\/nodes\//);
    await page.goBack();
    await expect(page.locator('.react-flow__node')).toHaveCount(2);
    expect(await zoomOf(page)).toBeCloseTo(zoom, 2);
  });

  test('after a reveal, a view moved by the minimap stays put', async ({ page, api }) => {
    await api.createNode({ title: 'Here', position: { x: 0, y: 0 } });
    await api.createNode({ title: 'There', position: { x: 900, y: 500 } });
    await page.goto('/');
    await page
      .getByRole('navigation', { name: 'Nodes' })
      .getByRole('link', { name: 'There' })
      .click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Reveal in Graph' }).click();
    await expect(page.locator('.km-node.is-selected')).toHaveCount(1);
    await page.waitForTimeout(500); // the glide to it
    const map = await page.locator('.react-flow__minimap').boundingBox();
    if (!map) throw new Error('no minimap');
    const revealed = await placeOf(page, 'There');
    await page.mouse.move(map.x + map.width / 2, map.y + map.height / 2);
    await page.mouse.down();
    await page.mouse.move(map.x + map.width / 2 - 25, map.y + map.height / 2 - 15, { steps: 5 });
    await page.mouse.up();
    const moved = await placeOf(page, 'There');
    expect(Math.hypot(moved.x - revealed.x, moved.y - revealed.y)).toBeGreaterThan(30);
    // Clicking the empty canvas changes the dots (nothing selected): no jump back.
    const canvas = await page.getByTestId('graph-canvas').boundingBox();
    if (!canvas) throw new Error('no canvas');
    await page.mouse.click(canvas.x + 30, canvas.y + canvas.height / 2);
    await expect(page.locator('.km-node.is-selected')).toHaveCount(0);
    const after = await placeOf(page, 'There');
    expect(Math.hypot(after.x - moved.x, after.y - moved.y)).toBeLessThan(2);
    expect(await page.evaluate(`sessionStorage.getItem('km.graph.viewport')`)).not.toBeNull();
  });

  test('a dot moved with the arrow keys is saved', async ({ page, api }) => {
    const node = await api.createNode({ title: 'Keyed', position: { x: 0, y: 0 } });
    await api.createNode({ title: 'Other', position: { x: 300, y: 0 } });
    await page.goto('/');
    await page.locator('.react-flow__node', { hasText: 'Keyed' }).click();
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowDown');
    await expect.poll(async () => (await api.getNode(node.id)).position).toEqual({ x: 0, y: 30 });
  });

  test('a dot moved and deleted at once does not hold up the next save', async ({ page, api }) => {
    await api.createNode({ title: 'Doomed', position: { x: 0, y: 0 } });
    const other = await api.createNode({ title: 'Other', position: { x: 300, y: 0 } });
    await page.goto('/');
    await page.locator('.react-flow__node', { hasText: 'Doomed' }).click();
    // All before the save, which waits half a second.
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Delete');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(page.locator('.react-flow__node')).toHaveCount(1);
    await page.locator('.react-flow__node', { hasText: 'Other' }).click();
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowDown');
    await expect
      .poll(async () => (await api.getNode(other.id)).position)
      .toEqual({ x: 300, y: 30 });
    await expect(page.getByText('Could not save position')).toHaveCount(0);
  });

  test('left while the view glides to a note: no made-up view is remembered', async ({
    page,
    api,
  }) => {
    await api.createNode({ title: 'Here', position: { x: 0, y: 0 } });
    await api.createNode({ title: 'There', position: { x: 900, y: 500 } });
    await page.goto('/');
    const list = page.getByRole('navigation', { name: 'Nodes' });
    await list.getByRole('link', { name: 'There' }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Reveal in Graph' }).click();
    await expect(page.locator('.km-node.is-selected')).toHaveCount(1); // it has set off
    await list.getByRole('link', { name: 'Here', exact: true }).click();
    await expect(page).toHaveURL(/\/nodes\//);
    await page.waitForTimeout(500); // the glide would have ended
    expect(await page.evaluate(`sessionStorage.getItem('km.graph.viewport')`)).not.toBe(
      '{"x":0,"y":0,"zoom":1}',
    );
  });

  test('with auto layout the arrow keys move nothing', async ({ page, api }) => {
    await page.addInitScript(() => {
      localStorage.setItem('km.graph.settings', JSON.stringify({ autoLayout: true }));
    });
    const node = await api.createNode({ title: 'Alone', position: { x: 0, y: 0 } });
    await page.goto('/');
    const dot = page.locator('.react-flow__node', { hasText: 'Alone' });
    await expect(async () => {
      const before = await dot.boundingBox();
      await page.waitForTimeout(400);
      expect(await dot.boundingBox()).toEqual(before);
    }).toPass();
    await dot.click();
    // Its place in the graph (the view itself may still be fitted).
    const place = async () =>
      /translate\([^)]*\)/.exec((await dot.getAttribute('style')) ?? '')?.[0];
    const before = await place();
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(700); // longer than the save's pause
    expect(await place()).toBe(before);
    expect((await api.getNode(node.id)).position).toEqual({ x: 0, y: 0 });
  });
});
