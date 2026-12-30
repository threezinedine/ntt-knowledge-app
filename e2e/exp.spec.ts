import type { Page } from '@playwright/test';
import { expect, showFields, test } from './fixtures';

// Default level table (no level-config.json for the test server): a node is
// worth 10 EXP plus 1 per 20 words (max +50); level 2 at 50, level 3 at 150.
const fields = (page: Page) => page.getByRole('region', { name: 'Fields' });

test.describe('fields and levels', () => {
  test('each tag shows its level; EXP rolls up to the parent', async ({ page, api }) => {
    const computer = await api.createTag('Computer');
    const cpu = await api.createTag('CPU', computer.id);
    await api.createTag('GPU', computer.id);
    for (let i = 0; i < 4; i++) await api.createNode({ title: `Note ${i}`, tagIds: [cpu.id] });
    // 10 + 2 (40 words): CPU reaches 52 EXP.
    await api.createNode({ title: 'Long', tagIds: [cpu.id], content: 'word '.repeat(40) });

    await page.goto('/');
    await showFields(page);
    const cpuRow = fields(page).getByTestId('field-CPU');
    await expect(cpuRow).toContainText('Lv 2');
    await expect(fields(page).getByTestId('field-Computer')).toContainText('Lv 2');
    await expect(fields(page).getByTestId('field-GPU')).toContainText('Lv 1');
    await expect(cpuRow.getByRole('progressbar', { name: 'CPU: level 2' })).toHaveAttribute(
      'aria-valuetext',
      '52 / 150 EXP · 5 nodes',
    );
  });

  test('linking two notes earns EXP at once, and removing the link takes it back', async ({
    page,
    api,
    isMobile,
  }) => {
    test.skip(
      isMobile,
      'Fields beside the editor: the desktop layout (a phone has them on a tab).',
    );
    const tag = await api.createTag('Embedded');
    const node = await api.createNode({ title: 'GPIO', tagIds: [tag.id] });
    const other = await api.createNode({ title: 'Pin' });
    await api.createEdge(node.id, other.id, 'USES');
    await page.goto(`/nodes/${node.id}`);
    const row = fields(page).getByTestId('field-Embedded');
    await expect(row).toContainText('15/50');
    await page.getByRole('button', { name: /^(Delete|Remove) .*USES/i }).click();
    await expect(row).toContainText('10/50');
  });

  test('tagging a node in the editor levels the field up', async ({ page, api, isMobile }) => {
    test.skip(
      isMobile,
      'Fields beside the editor: the desktop layout (a phone has them on a tab).',
    );
    const tag = await api.createTag('Embedded');
    for (let i = 0; i < 4; i++) await api.createNode({ title: `N${i}`, tagIds: [tag.id] });
    const node = await api.createNode({ title: 'GPIO' });
    await page.goto(`/nodes/${node.id}`);
    const row = fields(page).getByTestId('field-Embedded');
    await expect(row).toContainText('Lv 1');

    await page
      .getByRole('combobox', { name: 'Add tag to GPIO' })
      .selectOption({ label: 'Embedded' });
    await expect(row).toContainText('Lv 2');
  });

  // Which level-ups count (not on load, not a regained level) is unit-tested in
  // levelUps.test.ts; this covers the card itself.
  test('a level up is congratulated, then the card goes away', async ({ page, api, isMobile }) => {
    test.skip(
      isMobile,
      'Fields beside the editor: the desktop layout (a phone has them on a tab).',
    );
    await page.clock.install();
    const tag = await api.createTag('Rust');
    for (let i = 0; i < 4; i++) await api.createNode({ title: `R${i}`, tagIds: [tag.id] });
    const a = await api.createNode({ title: 'Ownership' });
    const b = await api.createNode({ title: 'Traits' });
    const cheer = page.getByRole('status').filter({ hasText: 'Level up!' });
    const row = fields(page).getByTestId('field-Rust');
    const addTag = (title: string) =>
      page.getByRole('combobox', { name: `Add tag to ${title}` }).selectOption({ label: 'Rust' });

    await page.goto(`/nodes/${a.id}`);
    await expect(row).toContainText('Lv 1');
    await addTag('Ownership');
    await expect(cheer).toContainText('Rust reached level 2');
    await page.clock.runFor(6000); // by itself after 5 s
    await expect(cheer).toHaveCount(0);

    // Level 3 at 150 EXP (15 nodes). Reloaded at Lv 2: nothing to celebrate yet.
    for (let i = 0; i < 9; i++) await api.createNode({ title: `S${i}`, tagIds: [tag.id] });
    await page.goto(`/nodes/${b.id}`);
    await expect(row).toContainText('Lv 2');
    await expect(cheer).toHaveCount(0);
    await addTag('Traits');
    await expect(cheer).toContainText('Rust reached level 3');
    await expect(cheer.getByRole('button', { name: 'Dismiss' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(cheer).toHaveCount(0);
  });

  test('listing notes gets a field stuck; text and 5 Whys break it through several levels', async ({
    page,
    api,
    isMobile,
  }) => {
    test.skip(
      isMobile,
      'Fields beside the editor: the desktop layout (a phone has them on a tab).',
    );
    const tag = await api.createTag('Rust');
    // 80 notes, two of them deep: as much as two can count, and it takes three.
    for (let i = 0; i < 80; i++) {
      const content = i < 2 ? 'word '.repeat(40) : '';
      const { id } = await api.createNode({ title: `R${i}`, tagIds: [tag.id], content });
      if (i >= 2) continue;
      const answered = (question: string, children: unknown[] = []) => ({
        question,
        answer: 'Because',
        children,
      });
      await page.request.post(`/api/nodes/${id}/whys`, {
        data: { whys: [answered('A?', [answered('B?', [answered('C?')])])] },
      });
    }
    const node = await api.createNode({ title: 'Ownership', tagIds: [tag.id] });
    const unanswered = (question: string, children: unknown[] = []) => ({
      question,
      answer: '',
      children,
    });
    await page.request.post(`/api/nodes/${node.id}/whys`, {
      data: {
        summary: 'First look',
        whys: [unanswered('A?', [unanswered('B?', [unanswered('C?')])])],
      },
    });
    await page.goto(`/nodes/${node.id}`);
    const row = fields(page).getByTestId('field-Rust');
    await expect(row).toContainText('Lv 3');
    await expect(row).toContainText('300/300');
    // Only a "!": what is missing shows on hover.
    await expect(row.getByTestId('field-alert')).toBeVisible();
    await row.hover();
    await expect(page.getByRole('tooltip')).toContainText(
      'Still needed: ~20 words (in a note with little yet) · 5 Whys 3 deep ×1 (in a note with little yet)',
    );
    await expect(row).toHaveAccessibleDescription(
      /stands still at 300.*Saved up for then: 584 EXP/,
    );

    // Text alone isn't enough.
    await page.locator('.cm-content').click();
    await page.keyboard.insertText('word '.repeat(200));
    await expect(row).toHaveAccessibleDescription(
      /Still needed: 5 Whys 3 deep ×1 \(in a note with little yet\)/,
    );
    await expect(row).toContainText('Lv 3');

    // Now the 5 Whys too: 35 more, and 929 EXP is level 6.
    await page.getByRole('button', { name: 'Open 5 Whys' }).click();
    const dialog = page.getByRole('dialog', { name: /^5 Whys:/ });
    await dialog.getByRole('button', { name: /First look/ }).click();
    for (const why of ['1', '1.1', '1.1.1']) {
      await dialog
        .getByRole('group', { name: `Why ${why}`, exact: true })
        .getByLabel('Answer')
        .first()
        .fill('Because');
    }
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    const cheer = page.getByRole('status').filter({ hasText: 'Breakthrough!' });
    await expect(cheer).toContainText('Rust broke through to level 6');
    await expect(row).toContainText('929/1050');
    await expect(row.getByTestId('field-alert')).toHaveCount(0);
  });

  test('on a touch screen, a tap on the "!" says what a stuck field lacks', async ({
    page,
    api,
    isMobile,
  }) => {
    test.skip(!isMobile, 'A mouse has the tooltip.');
    const tag = await api.createTag('Rust');
    for (let i = 0; i < 31; i++) await api.createNode({ title: `R${i}`, tagIds: [tag.id] });
    await page.goto('/');
    await showFields(page);
    const row = fields(page).getByTestId('field-Rust');
    const lacks = row.locator('.field-stuck');
    await expect(row).toContainText('300/300');
    await expect(lacks).toHaveCount(0);
    await row.getByTestId('field-alert').tap();
    await expect(lacks).toContainText('Still needed: ~100 words (3+ notes)');
    await row.getByTestId('field-alert').tap();
    await expect(lacks).toHaveCount(0);
  });

  test('there is no control to change levels', async ({ page, api }) => {
    await api.createTag('Solo');
    await page.goto('/');
    await showFields(page);
    await expect(fields(page).getByTestId('field-Solo')).toBeVisible();
    // The only button folds the section away; nothing edits a level.
    await expect(fields(page).getByRole('button')).toHaveCount(1);
    await expect(fields(page).getByRole('button', { name: 'Fields' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await expect(fields(page).getByRole('textbox')).toHaveCount(0);
    expect((await page.request.post('/api/exp', { data: {} })).status()).toBe(404);
  });

  test('the field tree folds by click and keyboard, and remembers it', async ({ page, api }) => {
    const computer = await api.createTag('Computer');
    const cpu = await api.createTag('CPU', computer.id);
    await api.createTag('Cache', cpu.id);
    await api.createTag('Math');

    await page.goto('/');
    await showFields(page);
    const tree = fields(page).getByRole('tree');
    const item = (name: string) => tree.getByRole('treeitem', { name, exact: true });
    await expect(item('Cache')).toBeVisible();
    await expect(item('Computer')).toHaveAttribute('aria-expanded', 'true');
    await expect(item('Math')).not.toHaveAttribute('aria-expanded');
    // The level is read after the name, not only shown.
    await expect(item('Math')).toHaveAccessibleDescription(/Lv 1 · 0 \/ 50 EXP · 0 nodes/);

    // Clicking a parent hides its whole subtree.
    await item('Computer').click();
    await expect(item('Computer')).toHaveAttribute('aria-expanded', 'false');
    await expect(item('CPU')).toHaveCount(0);
    await expect(item('Cache')).toHaveCount(0);

    // Keyboard: Right opens, Right again enters, Left on a leaf goes up.
    await item('Computer').focus();
    await page.keyboard.press('ArrowRight');
    await expect(item('CPU')).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(item('CPU')).toBeFocused();
    await page.keyboard.press('ArrowLeft'); // CPU is open: collapse it
    await expect(item('Cache')).toHaveCount(0);
    await page.keyboard.press('ArrowLeft'); // closed: go to the parent
    await expect(item('Computer')).toBeFocused();

    // The fold state survives a reload; the section header folds everything.
    await page.reload();
    await expect(item('CPU')).toBeVisible();
    await expect(item('Cache')).toHaveCount(0);
    const header = fields(page).getByRole('button', { name: 'Fields' });
    await header.click();
    await expect(header).toHaveAttribute('aria-expanded', 'false');
    await expect(fields(page).getByRole('tree')).toHaveCount(0);
    await page.reload();
    await expect(header).toHaveAttribute('aria-expanded', 'false');
  });
});
