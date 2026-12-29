import { expect, showNodeList, test } from './fixtures';

test.describe('node editing', () => {
  test('a new node opens with its title selected, so typing names it', async ({ page }) => {
    await page.goto('/');
    await showNodeList(page);
    await page.getByRole('button', { name: '+ New' }).click();
    const title = page.getByRole('textbox', { name: 'Title' });
    await expect(title).toBeFocused();
    await page.keyboard.type('Named right away');
    await expect(title).toHaveValue('Named right away');
    await expect(page.getByTestId('save-status')).toHaveText('Saved');

    // Only on creation: not after a reload, nor when opening an existing node.
    await page.reload();
    await expect(title).toHaveValue('Named right away');
    await expect(title).not.toBeFocused();

    // Same with the shortcut.
    await page.keyboard.press('Alt+N');
    await expect(title).toHaveValue('Untitled');
    await expect(title).toBeFocused();
  });

  test('creates a node, edits title and markdown, and persists across reload', async ({ page }) => {
    await page.goto('/');
    await showNodeList(page);
    await page.getByRole('button', { name: '+ New' }).click();

    await expect(page).toHaveURL(/\/nodes\/[0-9a-f-]{36}$/);
    const title = page.getByRole('textbox', { name: 'Title' });
    await expect(title).toHaveValue('Untitled');

    await title.fill('Graph databases');
    await page.locator('.cm-content').click();
    await page.keyboard.type('# Property graphs\n\nNodes and named edges.');

    await expect(page.getByTestId('save-status')).toHaveText('Saved');

    await page.reload();
    await expect(title).toHaveValue('Graph databases');
    await expect(page.locator('.cm-content')).toContainText('Nodes and named edges.');

    await page.getByRole('tab', { name: 'Preview' }).click();
    await expect(
      page.getByTestId('markdown-preview').getByRole('heading', { name: 'Property graphs' }),
    ).toBeVisible();

    await showNodeList(page);
    const sidebar = page.getByRole('navigation', { name: 'Nodes' });
    await expect(sidebar.getByRole('link', { name: /Graph databases/ })).toBeVisible();
  });

  test('does not save a blank title', async ({ page, api }) => {
    const node = await api.createNode({ title: 'Keep me' });
    await page.goto(`/nodes/${node.id}`);

    await page.getByRole('textbox', { name: 'Title' }).fill('   ');
    await expect(page.getByText('Title is required')).toBeVisible();
    // Content typed while the title is invalid must still be saved.
    await page.locator('.cm-content').click();
    await page.keyboard.type('Typed with a blank title');
    await expect
      .poll(async () => (await api.getNode(node.id)).content)
      .toBe('Typed with a blank title');
    await expect(page.getByTestId('save-status')).toHaveText('Unsaved'); // the title isn't

    await page.reload();
    await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue('Keep me');
    await expect(page.locator('.cm-content')).toContainText('Typed with a blank title');
  });

  test('dragging nodes on the graph does not reorder the sidebar', async ({ page, api }) => {
    const older = await api.createNode({ title: 'Older' });
    await api.createNode({ title: 'Newer' });
    await page.request.patch(`/api/nodes/${older.id}`, { data: { position: { x: 9, y: 9 } } });

    await page.goto('/');
    await showNodeList(page);
    const links = page.getByRole('navigation', { name: 'Nodes' }).getByRole('link');
    await expect(links).toHaveText([/Newer/, /Older/]);
  });

  test('searches nodes by title', async ({ page, api }) => {
    await api.createNode({ title: 'Rust ownership' });
    await api.createNode({ title: 'Cooking pasta' });
    await page.goto('/');
    await showNodeList(page);

    const sidebar = page.getByRole('navigation', { name: 'Nodes' });
    await page.getByRole('searchbox', { name: 'Search nodes' }).fill('rust');
    await expect(sidebar.getByRole('link')).toHaveCount(1);
    await expect(sidebar.getByRole('link', { name: /Rust ownership/ })).toBeVisible();
  });

  test('searches the text too, and shows where the words are', async ({ page, api }) => {
    const found = await api.createNode({
      title: 'Bản đồ',
      content: '# Ghi chú\n\nCon **đường** ngắn nhất.',
    });
    await api.createNode({ title: 'Đường phố' });
    await api.createNode({ title: 'Cooking pasta' });
    await page.goto('/');
    await showNodeList(page);

    const links = page.getByRole('navigation', { name: 'Nodes' }).getByRole('link');
    await page.getByRole('searchbox', { name: 'Search nodes' }).fill('duong');
    // The title match first; the text match quotes the text.
    await expect(links).toHaveText([/Đường phố/, /Bản đồ.*Con \*\*đường\*\* ngắn nhất/]);
    await expect(links.last().getByRole('mark')).toHaveText('đường');
    await links.last().click();
    await expect(page).toHaveURL(new RegExp(`/nodes/${found.id}$`));
  });

  test('edits JSON properties', async ({ page, api }) => {
    const node = await api.createNode({ title: 'With props' });
    await page.goto(`/nodes/${node.id}`);

    const props = page.getByRole('textbox', { name: 'Properties JSON' });
    await props.fill('{ "priority": 2, "tags": ["a"] }');
    await props.blur();
    await expect(async () => {
      const res = await page.request.get(`/api/nodes/${node.id}`);
      expect(((await res.json()) as { props: unknown }).props).toEqual({
        priority: 2,
        tags: ['a'],
      });
    }).toPass();

    await props.fill('[1, 2]');
    await props.blur();
    await expect(page.getByText('Properties must be a JSON object')).toBeVisible();
  });

  test('JSON properties are saved without leaving the field; invalid ones count as unsaved', async ({
    page,
    api,
    isMobile,
  }) => {
    test.skip(isMobile, 'Keyboard; covered on desktop.');
    const node = await api.createNode({ title: 'With props' });
    await page.goto(`/nodes/${node.id}`);
    const props = page.getByRole('textbox', { name: 'Properties JSON' });
    const saved = async () => (await api.getNode(node.id)).props;

    await props.fill('{"k":"v"}');
    await page.keyboard.press('Control+s');
    await expect(page.locator('.toast', { hasText: 'All changes saved' })).toBeVisible();
    expect(await saved()).toEqual({ k: 'v' });

    // Left by a shortcut, with no pause: saved on the way out.
    await props.fill('{"k":"w"}');
    await page.keyboard.press('Alt+1');
    await expect(page.getByTestId('graph-canvas')).toBeVisible();
    await expect.poll(saved).toEqual({ k: 'w' });

    await page.goto(`/nodes/${node.id}`);
    await props.fill('{"k":');
    await page.keyboard.press('Control+s');
    await expect(page.locator('.toast', { hasText: 'Not saved' })).toBeVisible();
    expect(await saved()).toEqual({ k: 'w' });

    // Emptied to paste something else: a pause there is no wish to have none...
    await props.fill('');
    await page.waitForTimeout(800); // longer than the save's pause
    expect(await saved()).toEqual({ k: 'w' });
    await props.fill('{"a": oops');
    await page.keyboard.press('Alt+1');
    await expect(page.getByTestId('graph-canvas')).toBeVisible();
    expect(await saved()).toEqual({ k: 'w' });
    // ...but leaving it empty is.
    await page.goto(`/nodes/${node.id}`);
    await props.fill('');
    await props.blur();
    await expect.poll(saved).toEqual({});
  });

  test('a long line of code scrolls by itself, not the whole preview', async ({ page, api }) => {
    const node = await api.createNode({
      title: 'Wide',
      content: `Text\n\n\`\`\`\n${'long '.repeat(80)}\n\`\`\`\n`,
    });
    await page.goto(`/nodes/${node.id}`);
    await page.getByRole('tab', { name: 'Preview' }).click();
    const pane = await page.locator('.markdown-panes').boundingBox();
    const article = await page.getByTestId('markdown-preview').boundingBox();
    expect(article?.width ?? 0).toBeLessThanOrEqual((pane?.width ?? 0) + 1);
    await page.getByRole('tab', { name: 'Split' }).click();
    const source = await page.locator('.markdown-source').boundingBox();
    const beside = await page.getByTestId('markdown-preview').boundingBox();
    expect(Math.abs((source?.width ?? 0) - (beside?.width ?? 0))).toBeLessThan(2);
  });

  test('a list cut short says how many notes there are', async ({ page, api }) => {
    test.setTimeout(60_000);
    await api.createNode({ title: 'First' });
    await page.evaluate(`(async () => {
      for (let i = 0; i < 204; i++) {
        await window.__kmEngine.request('POST', '/nodes', { title: 'Many ' + i });
      }
    })()`);
    await page.goto('/');
    await showNodeList(page);
    const list = page.getByRole('navigation', { name: 'Nodes' });
    await expect(list.getByText('The 200 last edited of 205 nodes.')).toBeVisible();
    await page.getByRole('searchbox', { name: 'Search nodes' }).fill('many');
    await expect(list.getByText('The first 200 matches.')).toBeVisible();
    await page.getByRole('searchbox', { name: 'Search nodes' }).fill('first');
    await expect(list.getByRole('link')).toHaveCount(1);
    await expect(list.getByText('200')).toHaveCount(0);
  });

  test('opening a node puts the caret in its content, ready to type', async ({
    page,
    api,
    isMobile,
  }) => {
    test.skip(isMobile, 'Typing with a hardware keyboard.');
    const node = await api.createNode({ title: 'Ready', content: 'end' });
    await page.goto('/');
    await page.getByRole('navigation', { name: 'Nodes' }).getByText('Ready').click();
    await expect(page.locator('.cm-content')).toBeFocused();
    await page.keyboard.type('start ');
    await expect(page.locator('.cm-content')).toHaveText('start end');
    await expect(page.getByTestId('save-status')).toHaveText('Saved');
    expect((await api.getNode(node.id)).content).toBe('start end');
  });

  test('on a touch screen opening a node does not pop up the keyboard', async ({
    page,
    api,
    isMobile,
  }) => {
    test.skip(!isMobile, 'Touch screens only.');
    const node = await api.createNode({ title: 'Read me', content: 'text' });
    await page.goto(`/nodes/${node.id}`);
    await expect(page.locator('.cm-content')).toBeVisible();
    await expect(page.locator('.cm-content')).not.toBeFocused();
  });

  test('deletes a node after confirmation', async ({ page, api }) => {
    const node = await api.createNode({ title: 'Doomed' });
    await page.goto(`/nodes/${node.id}`);

    await page.getByRole('button', { name: 'Delete node' }).click();
    await page.getByRole('button', { name: 'Confirm delete' }).click();

    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('navigation', { name: 'Nodes' }).getByText('Doomed')).toHaveCount(
      0,
    );
  });

  test('offline, edits are saved on this device and other notes open', async ({
    page,
    api,
    context,
  }) => {
    const node = await api.createNode({ title: 'Edited' });
    const other = await api.createNode({ title: 'Not opened yet', content: 'Still here.' });
    await page.goto(`/nodes/${node.id}`);
    const title = page.getByRole('textbox', { name: 'Title' });
    await expect(title).toHaveValue('Edited');
    await context.setOffline(true);
    await title.fill('Edited offline');
    await expect.poll(async () => (await api.getNode(node.id)).title).toBe('Edited offline');

    await showNodeList(page);
    await page
      .getByRole('navigation', { name: 'Nodes' })
      .getByRole('link', { name: /Not opened yet/ })
      .click();
    await expect(page).toHaveURL(new RegExp(`/nodes/${other.id}$`));
    await expect(title).toHaveValue('Not opened yet');
  });
});
