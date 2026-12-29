import {
  asPhoneApp,
  connectOnServerPage,
  expect,
  openSync,
  phoneWithCopy,
  showNodeList,
  test,
} from './fixtures';

test.describe('read-only mode (the phone app)', () => {
  test('a node is shown to read: no editor, no delete, links still navigate', async ({
    page,
    api,
  }) => {
    const a = await api.createNode({
      title: 'Rust',
      content: '# Ownership\n\nEach value has **one** owner.',
    });
    const b = await api.createNode({ title: 'Borrowing' });
    await api.createEdge(a.id, b.id, 'HAS');
    const tag = await api.createTag('Lang');
    await page.request.put(`/api/nodes/${a.id}/tags/${tag.id}`);

    await phoneWithCopy(page, api);
    await page.goto(`/nodes/${a.id}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Rust' })).toBeVisible();
    await expect(
      page.getByTestId('markdown-preview').getByRole('heading', { name: 'Ownership' }),
    ).toBeVisible();
    await expect(page.getByTestId('markdown-preview').locator('strong')).toHaveText('one');
    await expect(page.getByRole('main').getByText('Lang')).toBeVisible(); // its tag chip

    // Nothing to edit with.
    await expect(page.getByRole('textbox', { name: 'Title' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Delete node' })).toHaveCount(0);
    await expect(page.getByRole('form', { name: 'Add link' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Rename link/ })).toHaveCount(0);

    await page.getByTestId('edges-outgoing').getByRole('link', { name: 'Borrowing' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Borrowing' })).toBeVisible();
  });

  test('a tap on a dot opens its node; links are rows; Back returns', async ({
    page,
    api,
    isMobile,
  }) => {
    const a = await api.createNode({ title: 'Tapped', position: { x: 0, y: 0 } });
    const b = await api.createNode({ title: 'Neighbour', position: { x: 300, y: 0 } });
    await api.createEdge(a.id, b.id, 'NEAR');
    await phoneWithCopy(page, api);
    const dot = page.getByLabel('Tapped, links: 1');
    if (isMobile) await dot.tap();
    else await dot.click();
    await expect(page).toHaveURL(new RegExp(`/nodes/${a.id}$`));
    await expect(page.getByRole('heading', { level: 1, name: 'Tapped' })).toBeVisible();

    await page.getByRole('button', { name: 'Linked: 1' }).click();
    const row = page.getByTestId('edges-outgoing').getByRole('link', { name: /NEAR.*Neighbour/ });
    await expect(row).toBeVisible();
    const box = await row.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(48);

    if (isMobile) {
      // Narrow screens get a Back button, back to the graph it came from.
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await expect(page).toHaveURL(/\/$/);
    }
  });

  test('no way to create, and no tags editor', async ({ page, api }) => {
    await api.createNode({ title: 'Solo' });
    await phoneWithCopy(page, api);
    await showNodeList(page);
    await expect(page.getByRole('navigation', { name: 'Nodes' })).toBeVisible();
    await expect(page.getByRole('button', { name: '+ New' })).toHaveCount(0);
    await expect(page.getByRole('form', { name: 'New node' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Tags' })).toHaveCount(0);
    await page.goto('/tags');
    await expect(page).toHaveURL(/\/$/);
  });

  test('the node menu only offers what changes nothing', async ({ page, api, isMobile }) => {
    test.skip(isMobile, 'Right-click; the same menu opens by long-press.');
    await api.createNode({ title: 'Menu' });
    await phoneWithCopy(page, api);
    await page
      .getByRole('navigation', { name: 'Nodes' })
      .getByRole('link', { name: /Menu/ })
      .click({ button: 'right' });
    await expect(page.getByRole('menuitem')).toHaveText([
      'Open',
      'Reveal in Graph',
      'Copy Title',
      'Copy Link',
    ]);
  });

  test('a link’s menu only opens its ends', async ({ page, api, isMobile }) => {
    test.skip(isMobile, 'Right-click on the canvas.');
    const a = await api.createNode({ title: 'Here', position: { x: 0, y: 0 } });
    const b = await api.createNode({ title: 'There', position: { x: 400, y: 0 } });
    const edge = await api.createEdge(a.id, b.id, 'TO');
    await phoneWithCopy(page, api);
    // The link is drawn once its nodes are measured; clicking earlier hits nothing.
    await expect(page.locator('.react-flow__edge-text').first()).toBeVisible();
    await page.getByTestId(`rf__edge-${edge.id}`).click({ button: 'right', force: true });
    await expect(page.getByRole('menuitem')).toHaveText(['Open “Here”', 'Open “There”']);
  });

  test('the phone connects without any code and only pulls', async ({ page, api }) => {
    await api.createNode({ title: 'Anything' });
    await api.publishToHub();
    const pushes: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith('/api/hub/versions')) pushes.push(r.url());
    });
    await asPhoneApp(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Server', level: 1 })).toBeVisible();
    await expect(page.getByLabel(/code/i)).toHaveCount(0);
    // The phone never pushes, so it never asks for a name either.
    await expect(page.getByLabel('Name of this device')).toHaveCount(0);
    await connectOnServerPage(page);
    await expect(page.getByRole('button', { name: 'Pull newest' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Push' })).toHaveCount(0);
    await openSync(page); // the title bar leads to the Server tab too
    await expect(page).toHaveURL(/\/server$/);
    await expect(page.getByRole('dialog', { name: 'Sync' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Pull newest' }).click();
    await expect(page.locator('.toast', { hasText: 'Pulled version' })).toBeVisible();
    expect(pushes).toEqual([]);
  });

  test('the phone keeps its copy offline, and says it is offline', async ({ page, api }) => {
    await api.createNode({ title: 'Pocket note' });
    await phoneWithCopy(page, api);
    // No network: every request to the hub fails. The phone asks no server for data.
    const asked: string[] = [];
    await page.route('**/api/**', (route) => {
      asked.push(route.request().url());
      return route.abort('internetdisconnected');
    });
    await page.reload();
    await showNodeList(page);
    await expect(
      page.getByRole('navigation', { name: 'Nodes' }).getByRole('link', { name: /Pocket note/ }),
    ).toBeVisible();
    await expect(page.getByRole('banner').getByText('Offline')).toBeVisible();
    expect(asked.every((url) => url.includes('/api/hub/'))).toBe(true);
    // The Server page can't tell what the hub holds: it never claims the hub is empty.
    await openSync(page);
    await expect(page.getByText('Server: ?', { exact: true })).toBeVisible();
    await expect(page.getByText('Server: empty')).toHaveCount(0);
  });

  test('the graph can be looked at, not rearranged', async ({ page, api, isMobile }) => {
    test.skip(isMobile, 'Mouse drag; touch drag goes through the same React Flow switch.');
    await api.createNode({ title: 'Still', position: { x: 0, y: 0 } });
    await api.createNode({ title: 'Other', position: { x: 300, y: 0 } });
    await phoneWithCopy(page, api);
    const writes: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/api/') && r.method() !== 'GET')
        writes.push(`${r.method()} ${r.url()}`);
    });
    const box = async (title: string) => {
      const b = await page.locator('.react-flow__node', { hasText: title }).boundingBox();
      if (!b) throw new Error(`${title} not rendered`);
      return b;
    };
    const gap = async () => {
      const [a, b] = [await box('Still'), await box('Other')];
      return { dx: Math.round(b.x - a.x), dy: Math.round(b.y - a.y) };
    };
    const before = await box('Still');
    const gapBefore = await gap();
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
    await page.mouse.down();
    await page.mouse.move(before.x + 150, before.y + 120, { steps: 10 });
    await page.mouse.up();
    // A press that moved is a pan, not a tap: it opens nothing.
    await expect(page).toHaveURL(/\/$/);
    await page.keyboard.press('Delete');

    // Dragging a node only pans the view: the nodes keep their places.
    expect(await gap()).toEqual(gapBefore);
    await expect(page.locator('.react-flow__node')).toHaveCount(2);
    expect(writes).toEqual([]);
  });

  test('the phone finds words in the text, offline too', async ({ page, api, context }) => {
    await api.createNode({ title: 'Bản đồ', content: 'Con đường ngắn nhất.' });
    await api.createNode({ title: 'Khác', content: 'Không có gì.' });
    await phoneWithCopy(page, api);
    // The engine is up (tests block the service worker, so its files come from the server).
    await expect(page.locator('.react-flow__node', { hasText: 'Bản đồ' })).toBeVisible();
    await context.setOffline(true);
    await showNodeList(page);
    await page.getByRole('searchbox', { name: 'Search nodes' }).fill('con duong');
    const links = page.getByRole('navigation', { name: 'Nodes' }).getByRole('link');
    await expect(links).toHaveText([/Bản đồ.*Con đường ngắn nhất/]);
    await links.first().click();
    await expect(page.getByRole('main').getByText('Con đường ngắn nhất.')).toBeVisible();
  });
});
