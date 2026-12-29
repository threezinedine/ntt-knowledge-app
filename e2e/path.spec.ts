import { expect, phoneWithCopy, test } from './fixtures';
import type { Api } from './fixtures';
import type { Page } from '@playwright/test';

const dot = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
const panel = (page: Page) => page.getByRole('region', { name: 'Path between two notes' });

/** A → B → C ← D in a row, and E on its own. */
async function chain(api: Api) {
  const at = (x: number, y = 0) => ({ x, y });
  const a = await api.createNode({ title: 'Aaa', position: at(0) });
  const b = await api.createNode({ title: 'Bbb', position: at(200) });
  const c = await api.createNode({ title: 'Ccc', position: at(400) });
  const d = await api.createNode({ title: 'Ddd', position: at(600) });
  const e = await api.createNode({ title: 'Eee', position: at(300, 250) });
  const ab = await api.createEdge(a.id, b.id, 'HAS');
  const bc = await api.createEdge(b.id, c.id, 'USES');
  const dc = await api.createEdge(d.id, c.id, 'NEEDS');
  return { a, b, c, d, e, ab, bc, dc };
}

test.describe('the path between two notes', () => {
  test('from a dot’s menu: lights the way, lists it, and Escape closes it', async ({
    page,
    api,
    isMobile,
  }) => {
    test.skip(isMobile, 'Right-click.');
    const { a, b, e, bc } = await chain(api);
    await page.goto('/');
    await dot(page, a.id).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Find Path To…' }).click();
    const pick = page.getByRole('combobox', { name: 'Path from “Aaa” to which note?' });
    await pick.fill('Ddd');
    await pick.press('Enter');

    await expect(panel(page)).toContainText('“Aaa” to “Ddd”: 3 links');
    await expect(panel(page).getByRole('listitem')).toHaveText([
      'Aaa',
      /^↓ HAS.*Bbb$/,
      /^↓ USES.*Ccc$/,
      /^↑ NEEDS.*Ddd$/,
    ]);
    await expect(dot(page, b.id).locator('.km-node')).toHaveClass(/km-node--path/);
    await expect(dot(page, e.id).locator('.km-node')).toHaveClass(/km-node--dim/);

    await expect(panel(page)).toBeFocused();
    // The arrows are put into words too.
    await expect(panel(page).getByText('(linked from)')).toHaveCount(1);
    // A dot selected off the path stays visible.
    await dot(page, e.id).click();
    await page.mouse.move(5, 300);
    await expect(dot(page, e.id).locator('.km-node')).toHaveClass(/km-node--path/);

    // Kept while a note on the way is open.
    await panel(page).getByRole('link', { name: 'Ccc' }).click();
    await expect(page).toHaveURL(/\/nodes\//);
    await page.goBack();
    await expect(panel(page)).toBeVisible();

    // A link on the way goes: worked out again, and back with the undo.
    await page.getByTestId(`rf__edge-${bc.id}`).click({ button: 'right', force: true });
    await page.getByRole('menuitem', { name: 'Delete Link' }).click();
    await expect(panel(page)).toContainText('No chain of links joins “Aaa” and “Ddd”');
    await page.getByRole('button', { name: /^Undo/ }).click();
    await expect(panel(page)).toContainText('3 links');
    await page.keyboard.press('Escape');
    await expect(panel(page)).toHaveCount(0);
  });

  test('two selected dots: Alt+P or their menu; no path says so', async ({
    page,
    api,
    isMobile,
  }) => {
    test.skip(isMobile, 'Keyboard and right-click.');
    const { a, b, e } = await chain(api);
    await page.goto('/');
    await dot(page, a.id).click();
    await dot(page, b.id).click({ modifiers: ['ControlOrMeta'] });
    await page.keyboard.press('Alt+P');
    await expect(panel(page)).toContainText('“Aaa” and “Bbb” are linked directly');
    // Asked for again: focus comes back to it.
    await page.getByRole('searchbox', { name: 'Search nodes' }).focus();
    await page.keyboard.press('Alt+P');
    await expect(panel(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(panel(page)).toHaveCount(0);
    await expect(page.locator('.km-node--dim')).toHaveCount(0);

    // Escape closed the path only: the two are still selected. Swap B for E.
    await expect(page.locator('.km-node.is-selected')).toHaveCount(2);
    await page.getByRole('button', { name: 'Fit Graph to Screen' }).click();
    await expect(dot(page, e.id)).toBeInViewport();
    await dot(page, b.id).click({ modifiers: ['ControlOrMeta'] });
    await expect(page.locator('.km-node.is-selected')).toHaveCount(1);
    await dot(page, e.id).click({ modifiers: ['ControlOrMeta'] });
    await expect(page.locator('.km-node.is-selected')).toHaveCount(2);
    await dot(page, e.id).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Show Path Between Them' }).click();
    await expect(panel(page)).toContainText('No chain of links joins “Eee” and “Aaa”');
    await page.mouse.move(5, 300);
    await expect(page.locator('.km-node--dim')).toHaveCount(0);
    await panel(page).getByRole('button', { name: 'Close path' }).click();
    await expect(panel(page)).toHaveCount(0);
  });

  test('nothing selected: the command asks for both notes', async ({ page, api, isMobile }) => {
    await chain(api);
    await page.goto('/');
    await expect(page.locator('.react-flow__node')).toHaveCount(5);
    if (isMobile) {
      await page.getByRole('button', { name: 'Show All Commands' }).click();
      const commands = page.getByRole('dialog', { name: 'Quick input' }).getByRole('combobox');
      await commands.fill('>find path');
      await commands.press('Enter');
    } else await page.keyboard.press('Alt+P');
    const from = page.getByRole('combobox', { name: 'Path from which note?' });
    await from.fill('Bbb');
    await from.press('Enter');
    const to = page.getByRole('combobox', { name: 'Path from “Bbb” to which note?' });
    await to.fill('Ddd');
    await to.press('Enter');
    await expect(panel(page)).toContainText('“Bbb” to “Ddd”: 2 links');
  });

  test('dots still arranging themselves: the path is in view once they have settled', async ({
    page,
    api,
    isMobile,
  }) => {
    test.skip(isMobile, 'Keyboard.');
    await page.addInitScript(() => {
      localStorage.setItem('km.graph.settings', JSON.stringify({ autoLayout: true }));
    });
    const { a, b, c, d } = await chain(api);
    for (let i = 0; i < 25; i++) {
      const n = await api.createNode({ title: `Leaf ${i}` });
      await api.createEdge(c.id, n.id, 'HAS');
    }
    await page.goto('/');
    await expect(dot(page, a.id)).toBeVisible();
    // At once, while they move.
    await page.keyboard.press('Alt+P');
    await page.getByRole('combobox', { name: 'Path from which note?' }).fill('Aaa');
    await page.keyboard.press('Enter');
    await page.getByRole('combobox', { name: 'Path from “Aaa” to which note?' }).fill('Ddd');
    await page.keyboard.press('Enter');
    await expect(panel(page)).toContainText('3 links');

    const boxes = async () => {
      const all = [];
      for (const n of [a, b, c, d]) {
        const box = await dot(page, n.id).locator('.km-node').boundingBox();
        if (box) all.push(box);
      }
      return all;
    };
    // The last moves are too small to draw, so the dots look still a moment before the
    // forces rest and the view glides to them: only where it all ends counts.
    await expect(async () => {
      const before = await boxes();
      await page.waitForTimeout(500);
      const after = await boxes();
      expect(after).toEqual(before);
      const box = await panel(page).boundingBox();
      const canvas = await page.getByTestId('graph-canvas').boundingBox();
      if (!box || !canvas) throw new Error('no panel or canvas');
      for (const { x, y, width, height } of after) {
        expect(x).toBeGreaterThan(box.x + box.width); // beside the box, not under it
        expect(x + width).toBeLessThan(canvas.x + canvas.width);
        expect(y).toBeGreaterThan(canvas.y);
        expect(y + height).toBeLessThan(canvas.y + canvas.height);
      }
    }).toPass({ timeout: 20_000 });
  });

  test('a note revealed after asking for a path stays the one in view', async ({
    page,
    api,
    isMobile,
  }) => {
    test.skip(isMobile, 'Right-click in the sidebar.');
    await page.addInitScript(() => {
      localStorage.setItem('km.graph.settings', JSON.stringify({ autoLayout: true }));
    });
    const { a, b, e } = await chain(api);
    await page.goto('/');
    await dot(page, a.id).click();
    await dot(page, b.id).click({ modifiers: ['ControlOrMeta'] });
    await page.keyboard.press('Alt+P');
    await expect(panel(page)).toBeVisible();
    await page
      .getByRole('navigation', { name: 'Nodes' })
      .getByRole('link', { name: 'Eee' })
      .click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Reveal in Graph' }).click();
    await expect(dot(page, e.id).locator('.km-node')).toHaveClass(/is-selected/);

    // The dots settle, which fits the view once: wait until nothing has moved for a while.
    const spot = () => dot(page, e.id).locator('.km-node').boundingBox();
    await expect(async () => {
      const before = await spot();
      await page.waitForTimeout(1500);
      expect(await spot()).toEqual(before);
    }).toPass({ timeout: 20_000 });
    const canvas = await page.getByTestId('graph-canvas').boundingBox();
    const box = await spot();
    if (!canvas || !box) throw new Error('not drawn');
    expect(Math.abs(box.x + box.width / 2 - (canvas.x + canvas.width / 2))).toBeLessThan(80);
    expect(Math.abs(box.y + box.height / 2 - (canvas.y + canvas.height / 2))).toBeLessThan(80);
  });

  test('the phone app has none', async ({ page, api }) => {
    const { a } = await chain(api);
    await phoneWithCopy(page, api);
    await dot(page, a.id).click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: 'Open', exact: true })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: /Path/ })).toHaveCount(0);
  });
});
