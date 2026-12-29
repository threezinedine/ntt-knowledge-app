import type { GraphSnapshot } from '@km/core';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

const graphOf = async (page: Page) =>
  (await (await page.request.get('/api/graph')).json()) as GraphSnapshot;
const dot = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
const centre = async (page: Page, id: string) => {
  const box = await dot(page, id).locator('.km-node').boundingBox();
  if (!box) throw new Error('no dot');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
const toast = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

test.describe('editing on the graph', () => {
  test.beforeEach(({ isMobile }) => {
    test.skip(isMobile, 'Mouse and keyboard on the canvas.');
  });

  /** Three dots in a triangle, A → B → C → A. */
  const triangle = async (api: {
    createNode: (n: {
      title: string;
      position: { x: number; y: number };
    }) => Promise<{ id: string }>;
    createEdge: (from: string, to: string, name: string) => Promise<{ id: string }>;
  }) => {
    const a = await api.createNode({ title: 'Aaa', position: { x: 0, y: 0 } });
    const b = await api.createNode({ title: 'Bbb', position: { x: 300, y: 0 } });
    const c = await api.createNode({ title: 'Ccc', position: { x: 150, y: 250 } });
    const ab = await api.createEdge(a.id, b.id, 'AB');
    const bc = await api.createEdge(b.id, c.id, 'BC');
    const ca = await api.createEdge(c.id, a.id, 'CA');
    return { a, b, c, ab, bc, ca };
  };
  const ready = async (page: Page) => {
    await page.goto('/');
    await expect(page.locator('.react-flow__edge-text').first()).toBeVisible();
  };

  for (const key of ['Backspace', 'Delete']) {
    test(`${key} with dots selected asks first and never takes just their links`, async ({
      page,
      api,
    }) => {
      const { a, b } = await triangle(api);
      await ready(page);
      await dot(page, a.id).click();
      await dot(page, b.id).click({ modifiers: ['ControlOrMeta'] });
      await page.keyboard.press(key);
      const ask = page.getByRole('dialog', { name: 'Delete node' });
      await expect(ask).toContainText('Delete 2 nodes and their links?');
      await ask.getByRole('button', { name: 'Cancel' }).click();
      expect((await graphOf(page)).edges).toHaveLength(3);
      await expect(page.locator('.react-flow__edge')).toHaveCount(3);

      await page.keyboard.press(key);
      await ask.getByRole('button', { name: 'Delete…' }).click();
      await expect(toast(page, 'Deleted 2 nodes')).toBeVisible();
      await expect(page.locator('.react-flow__node')).toHaveCount(1);
      await page.getByRole('button', { name: /^Undo/ }).click();
      await expect(toast(page, 'Restored “2 nodes”')).toBeVisible();
      await expect(page.locator('.react-flow__edge')).toHaveCount(3);
      expect((await graphOf(page)).nodes).toHaveLength(3);
    });
  }

  test('a deleted link comes back with the shortcut, one delete at a time', async ({
    page,
    api,
  }) => {
    const { ab, bc } = await triangle(api);
    await ready(page);
    for (const id of [ab.id, bc.id]) {
      await page.getByTestId(`rf__edge-${id}`).click({ force: true });
      await page.keyboard.press('Delete');
      await expect(page.getByTestId(`rf__edge-${id}`)).toHaveCount(0);
      await expect
        .poll(async () => (await graphOf(page)).edges.some((e) => e.id === id))
        .toBe(false);
    }
    await expect(toast(page, 'Deleted link “BC”')).toBeVisible();
    await page.keyboard.press('Alt+Shift+Z');
    await expect(page.getByTestId(`rf__edge-${bc.id}`)).toHaveCount(1);
    await expect(page.getByTestId(`rf__edge-${ab.id}`)).toHaveCount(0);
    await page.keyboard.press('Alt+Shift+Z');
    await expect(page.getByTestId(`rf__edge-${ab.id}`)).toHaveCount(1);
  });

  test('undo after deleting a note on its page, and a tag', async ({ page, api }) => {
    const tag = await api.createTag('Physics');
    const node = await api.createNode({ title: 'Optics', tagIds: [tag.id] });
    await page.goto(`/nodes/${node.id}`);
    await page.getByRole('button', { name: 'Delete node' }).click();
    await page.locator('.confirm-row').getByRole('button').first().click();
    await expect(toast(page, 'Deleted “Optics”')).toBeVisible();
    await page.getByRole('button', { name: /^Undo/ }).click();
    await expect(dot(page, node.id)).toBeVisible();

    await page.getByRole('link', { name: 'Tags' }).first().click();
    await page.getByRole('button', { name: 'Delete tag Physics' }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByTestId('tag-row-Physics')).toHaveCount(0);
    await page.getByRole('button', { name: /^Undo/ }).click();
    await expect(page.getByTestId('tag-row-Physics')).toBeVisible();
    const back = (await (await page.request.get(`/api/nodes/${node.id}`)).json()) as {
      tagIds: string[];
    };
    expect(back.tagIds).toEqual([tag.id]);
  });

  test('drag a link’s end onto another dot; let go in the open and it goes back', async ({
    page,
    api,
  }) => {
    const { a, b, c, ab } = await triangle(api);
    const d = await api.createNode({ title: 'Ddd', position: { x: 450, y: 250 } });
    await ready(page);
    const grip = page.getByTestId(`rf__edge-${ab.id}`).locator('[data-end="target"]');
    const drag = async (to: { x: number; y: number }) => {
      const box = await grip.boundingBox();
      if (!box) throw new Error('no grip');
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 8 });
    };
    const ends = async () => {
      const e = (await graphOf(page)).edges.find((x) => x.id === ab.id);
      return [e?.fromId, e?.toId, e?.name];
    };
    const at = await centre(page, d.id);

    await drag({ x: at.x, y: at.y - 120 }); // open canvas
    await page.mouse.up();
    expect(await ends()).toEqual([a.id, b.id, 'AB']);

    await drag(at);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    expect(await ends()).toEqual([a.id, b.id, 'AB']);

    await drag(await centre(page, a.id)); // its own other end: not a self-loop
    await page.mouse.up();
    expect(await ends()).toEqual([a.id, b.id, 'AB']);

    await drag(at);
    await page.mouse.up();
    await expect.poll(ends).toEqual([a.id, d.id, 'AB']);
    await expect(toast(page, 'Moved link “AB” to “Ddd”')).toBeVisible();
    await page.keyboard.press('Alt+Shift+Z');
    await expect.poll(ends).toEqual([a.id, b.id, 'AB']);
    await expect(toast(page, 'Restored “AB”')).toBeVisible();
    await drag(at);
    await page.mouse.up();
    await expect.poll(ends).toEqual([a.id, d.id, 'AB']);

    // Where the same link already is: refused, and drawn back.
    await api.createEdge(a.id, c.id, 'AB');
    await page.reload();
    await expect(page.locator('.react-flow__edge')).toHaveCount(4);
    await drag(await centre(page, c.id));
    await page.mouse.up();
    await expect(toast(page, 'already')).toBeVisible();
    expect(await ends()).toEqual([a.id, d.id, 'AB']);
  });

  test('zoomed out, dragging the line itself moves its nearer end; a click still selects', async ({
    page,
    api,
  }) => {
    const { a, b, c, ab } = await triangle(api);
    const d = await api.createNode({ title: 'Ddd', position: { x: 450, y: 250 } });
    await ready(page);
    for (let i = 0; i < 6; i++) await page.getByRole('button', { name: 'Zoom Out' }).click();
    await page.waitForTimeout(400); // the zoom is animated
    const ends = async () => {
      const e = (await graphOf(page)).edges.find((x) => x.id === ab.id);
      return [e?.fromId, e?.toId];
    };
    const dragLine = async (share: number, to: string) => {
      const [pa, pb] = [await centre(page, a.id), await centre(page, b.id)];
      const at = { x: pa.x + (pb.x - pa.x) * share, y: pa.y + (pb.y - pa.y) * share };
      await page.mouse.click(at.x, at.y);
      await expect(page.getByTestId(`rf__edge-${ab.id}`)).toHaveClass(/selected/);
      expect(await ends()).toEqual([a.id, b.id]);
      await page.mouse.down();
      const target = await centre(page, to);
      await page.mouse.move(target.x, target.y, { steps: 6 });
      await page.mouse.up();
    };
    await dragLine(0.6, d.id);
    await expect.poll(ends).toEqual([a.id, d.id]);
    await expect(toast(page, 'Moved link “AB” to “Ddd”')).toBeVisible();
    await page.keyboard.press('Alt+Shift+Z');
    await expect.poll(ends).toEqual([a.id, b.id]);
    await expect(toast(page, 'Restored “AB”')).toBeVisible();
    await page.mouse.click(5, 5); // off the link
    await dragLine(0.4, c.id);
    await expect.poll(ends).toEqual([c.id, b.id]);
  });

  test('the ends of diagonal links at a big dot can be grabbed; panels are no drop target', async ({
    page,
    api,
  }) => {
    const hub = await api.createNode({ title: 'Hub', position: { x: 0, y: 0 } });
    const free = await api.createNode({ title: 'Free', position: { x: 0, y: -240 } });
    const links: string[] = [];
    for (const [x, y] of [
      [200, 200],
      [-200, 200],
      [-200, -200],
      [200, -200],
    ] as const) {
      const n = await api.createNode({ title: `${String(x)} ${String(y)}`, position: { x, y } });
      links.push((await api.createEdge(n.id, hub.id, 'IN')).id);
    }
    await ready(page);
    const target = async (id: string) => (await graphOf(page)).edges.find((e) => e.id === id)?.toId;
    const grab = async (id: string) => {
      const box = await page
        .getByTestId(`rf__edge-${id}`)
        .locator('[data-end="target"]')
        .boundingBox();
      if (!box) throw new Error('no grip');
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
    };

    // Over the minimap: back to the hub.
    const map = await page.locator('.react-flow__minimap').boundingBox();
    await grab(links[0] ?? '');
    await page.mouse.move((map?.x ?? 0) + 60, (map?.y ?? 0) + 60, { steps: 6 });
    await page.mouse.up();
    expect(await target(links[0] ?? '')).toBe(hub.id);

    for (const id of links) {
      await grab(id);
      const to = await centre(page, free.id);
      await page.mouse.move(to.x, to.y, { steps: 6 });
      await page.mouse.up();
      await expect.poll(() => target(id)).toBe(free.id);
      await expect(toast(page, 'Moved link “IN” to “Free”')).toBeVisible();
      await page.keyboard.press('Alt+Shift+Z');
      await expect.poll(() => target(id)).toBe(hub.id);
    }
  });

  test('right-click menus: several dots, a box selection, a wikilink, the empty canvas', async ({
    page,
    api,
  }) => {
    const a = await api.createNode({ title: 'Aaa', position: { x: 0, y: 0 } });
    const b = await api.createNode({
      title: 'Bbb',
      position: { x: 300, y: 0 },
      content: 'see [[Aaa]]',
    });
    await page.goto('/');
    await expect(page.locator('.km-wikilink')).toHaveCount(1);
    const [pa, pb] = [await centre(page, a.id), await centre(page, b.id)];

    // The dashed line.
    await page.mouse.click((pa.x + pb.x) / 2, (pa.y + pb.y) / 2, { button: 'right' });
    const wiki = page.getByRole('menu', { name: 'Actions for wikilink (Bbb → Aaa)' });
    await expect(wiki.getByRole('menuitem')).toHaveText([
      'Open “Bbb”',
      'Open “Aaa”',
      'Create a Link…',
    ]);
    await wiki.getByRole('menuitem', { name: 'Create a Link…' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // A drag that starts on the dashed line still pans the canvas.
    const before = await centre(page, a.id);
    await page.mouse.move((pa.x + pb.x) / 2, (pa.y + pb.y) / 2);
    await page.mouse.down();
    await page.mouse.move((pa.x + pb.x) / 2, (pa.y + pb.y) / 2 + 80, { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => (await centre(page, a.id)).y - before.y).toBeGreaterThan(60);
    await page.mouse.move((pa.x + pb.x) / 2, (pa.y + pb.y) / 2 + 80);
    await page.mouse.down();
    await page.mouse.move((pa.x + pb.x) / 2, (pa.y + pb.y) / 2, { steps: 5 });
    await page.mouse.up();
    await expect
      .poll(async () => Math.abs((await centre(page, a.id)).y - before.y))
      .toBeLessThan(2);

    // Two dots by Ctrl+click.
    await dot(page, a.id).click();
    await dot(page, b.id).click({ modifiers: ['ControlOrMeta'] });
    await dot(page, a.id).click({ button: 'right' });
    const many = page.getByRole('menu', { name: 'Actions for 2 nodes' });
    await expect(many.getByRole('menuitem')).toHaveText([
      /^Show Path Between Them/,
      'Delete 2 Nodes…',
    ]);
    await page.keyboard.press('Escape');

    // The same two in a box (Shift+drag); its frame covers the dots.
    await page.mouse.click(pa.x, pa.y + 150);
    await page.keyboard.down('Shift');
    await page.mouse.move(pa.x - 60, pa.y - 60);
    await page.mouse.down();
    await page.mouse.move(pb.x + 60, pb.y + 60, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.up('Shift');
    await page.mouse.click(pa.x, pa.y, { button: 'right' });
    await expect(many).toBeVisible();
    await page.keyboard.press('Escape');

    // The empty canvas.
    await page.mouse.click(pa.x, pa.y + 150);
    await page.mouse.click(pa.x, pa.y + 150, { button: 'right' });
    const pane = page.getByRole('menu', { name: 'Graph actions' });
    await expect(pane.getByRole('menuitem')).toHaveText([
      'New Node Here',
      /^Fit Graph to Screen/,
      'Graph Settings',
    ]);
    await pane.getByRole('menuitem', { name: 'New Node Here' }).click();
    await expect(page).toHaveURL(/\/nodes\//);
    await expect(page.getByRole('textbox', { name: 'Title', exact: true })).toBeFocused();
  });

  test('the local graph has the menus too', async ({ page, api }) => {
    const { a, b, ab } = await triangle(api);
    await page.goto(`/nodes/${a.id}`);
    const local = page.getByTestId('local-graph');
    await local.locator(`.react-flow__node[data-id="${b.id}"]`).click({ button: 'right' });
    await expect(page.getByRole('menu', { name: 'Actions for Bbb' })).toBeVisible();
    await page.keyboard.press('Escape');
    // It arranges itself: wait until the dots have stopped moving.
    const places = async () => [await centre(page, a.id), await centre(page, b.id)] as const;
    let [pa, pb] = await places();
    await expect(async () => {
      const before = [pa, pb];
      await page.waitForTimeout(250);
      [pa, pb] = await places();
      expect([pa, pb]).toEqual(before);
    }).toPass();
    await page.mouse.click((pa.x + pb.x) / 2, (pa.y + pb.y) / 2, { button: 'right' });
    const menu = page.getByRole('menu', { name: /^Actions for link AB/ });
    await expect(menu.getByRole('menuitem')).toHaveText([
      'Open “Aaa”',
      'Open “Bbb”',
      'Delete Link',
    ]);
    await menu.getByRole('menuitem', { name: 'Delete Link' }).click();
    await expect(local.getByTestId(`rf__edge-${ab.id}`)).toHaveCount(0);
    await page.getByRole('button', { name: /^Undo/ }).click();
    await expect(local.getByTestId(`rf__edge-${ab.id}`)).toHaveCount(1);
  });

  test('deleting the open note from its own local graph can be undone', async ({ page, api }) => {
    const { a } = await triangle(api);
    await page.goto(`/nodes/${a.id}`);
    await page
      .getByTestId('local-graph')
      .locator(`.react-flow__node[data-id="${a.id}"]`)
      .click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Delete…' }).click();
    await page
      .getByRole('dialog', { name: 'Delete node' })
      .getByRole('button', { name: 'Delete…' })
      .click();
    await expect(page).toHaveURL(/\/$/);
    await page.getByRole('button', { name: /^Undo/ }).click();
    await expect(dot(page, a.id)).toBeVisible();
    await expect(page.locator('.react-flow__edge')).toHaveCount(3);
  });

  test('the best-linked dots stand out; a setting says how many', async ({ page, api }) => {
    await triangle(api);
    await api.createNode({ title: 'Alone', position: { x: 500, y: 0 } });
    await ready(page);
    const hubs = page.locator('.km-node--hub');
    await expect(hubs).toHaveCount(3);
    await page.getByRole('button', { name: 'Graph Settings' }).click();
    await page.getByRole('slider', { name: 'Highlighted centre dots' }).fill('0');
    await expect(hubs).toHaveCount(0);
  });
});
