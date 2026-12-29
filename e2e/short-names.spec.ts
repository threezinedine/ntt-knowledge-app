import type { Page } from '@playwright/test';
import { expect, phoneWithCopy, showNodeList, test } from './fixtures';

const FULL = 'Instruction Set Architecture';
const dot = (page: Page, name: string) =>
  page.locator('.react-flow__node').filter({ hasText: new RegExp(`^${name}$`) });
const listItem = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Nodes' }).getByRole('link', { name });
const toGraph = (page: Page) =>
  page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Graph' }).click();

test.describe('full and short names', () => {
  test('a note gets a short name; its links keep working and show the chosen name', async ({
    page,
    api,
    isMobile,
  }) => {
    test.skip(isMobile, 'Editing; the phone app only views.');
    const isa = await api.createNode({ title: 'ISA' });
    const cpu = await api.createNode({ title: 'CPU', content: 'Runs an [[ISA]].' });
    await page.goto(`/nodes/${isa.id}`);
    const toggle = page.getByRole('button', { name: 'Show short name' });
    await expect(toggle).toBeDisabled();
    await page.getByRole('textbox', { name: 'Title' }).fill(FULL);
    await page.getByRole('textbox', { name: 'Short name' }).fill('ISA');
    await expect(page.getByTestId('save-status')).toHaveText('Saved');

    // The full name, until told otherwise.
    await listItem(page, 'CPU').click();
    await page.getByRole('tab', { name: 'Preview' }).click();
    const preview = page.getByTestId('markdown-preview');
    await expect(preview.getByRole('link', { name: FULL, exact: true })).toBeVisible();
    expect((await api.getNode(cpu.id)).content).toBe('Runs an [[ISA]].');

    await preview.getByRole('link').click();
    await expect(page).toHaveURL(new RegExp(`${isa.id}$`));
    await expect(toggle).toBeEnabled(); // this note's page, not the last one's
    await page.keyboard.press('Alt+S');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    // The title field always holds the full name.
    await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue(FULL);
    await listItem(page, 'CPU').click();
    await page.getByRole('tab', { name: 'Preview' }).click();
    await expect(preview.getByRole('link', { name: 'ISA', exact: true })).toBeVisible();

    await toGraph(page);
    await expect(dot(page, 'ISA')).toBeVisible();
  });

  test('from the keyboard: jump to the short name, switch, go on to the content', async ({
    page,
    api,
    isMobile,
  }) => {
    test.skip(isMobile, 'Hardware keyboard.');
    const isa = await api.createNode({ title: FULL });
    await page.goto(`/nodes/${isa.id}`);
    await expect(page.getByTestId('jump-hint')).toContainText('Alt+Shift+S short name');
    await expect(page.getByTestId('jump-hint')).toContainText('Alt+S full ↔ short');
    await expect(page.locator('.cm-content')).toBeFocused();
    await page.keyboard.press('Alt+Shift+S');
    const field = page.getByRole('textbox', { name: 'Short name' });
    await expect(field).toBeFocused();
    await page.keyboard.type('ISA');
    // Without leaving the field, there and back.
    const toggle = page.getByRole('button', { name: 'Show short name' });
    await page.keyboard.press('Alt+S');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(listItem(page, 'ISA')).toBeVisible();
    await page.keyboard.press('Alt+S');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(field).toHaveValue('ISA');
    await page.keyboard.press('Enter');
    await expect(page.locator('.cm-content')).toBeFocused();
  });

  test('the right-click menu switches the name, on the graph too', async ({
    page,
    api,
    isMobile,
  }) => {
    test.skip(isMobile, 'Right-click.');
    await api.createNode({ title: FULL, shortTitle: 'ISA' });
    await page.goto('/');
    await dot(page, FULL).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Show as “ISA”' }).click();
    await expect(dot(page, 'ISA')).toBeVisible();
    await expect(listItem(page, 'ISA')).toBeVisible();
    await dot(page, 'ISA').click({ button: 'right' });
    await page.getByRole('menuitem', { name: `Show as “${FULL}”` }).click();
    await expect(dot(page, FULL)).toBeVisible();
  });

  test('search and Go to Note find both names', async ({ page, api, isMobile }) => {
    const isa = await api.createNode({ title: FULL, shortTitle: 'ISA', showShort: true });
    await api.createNode({ title: 'Redis' });
    await page.goto('/');
    await showNodeList(page);
    const links = page.getByRole('navigation', { name: 'Nodes' }).getByRole('link');
    const search = page.getByRole('searchbox', { name: 'Search nodes' });
    await search.fill('isa');
    await expect(links).toHaveText(['ISA']);
    await search.fill('architecture');
    // The name that matched is quoted under the one shown.
    await expect(links).toHaveText([`ISA${FULL}`]);

    test.skip(isMobile, 'Ctrl+P.');
    await page.keyboard.press('Control+P');
    await page.keyboard.type('instruction');
    const options = page.getByRole('dialog').getByRole('option');
    await expect(options).toHaveCount(1);
    await expect(options).toContainText('ISA');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`${isa.id}$`));
  });

  test('the phone shows the chosen name, with the other under it', async ({ page, api }) => {
    await api.createNode({ title: FULL, shortTitle: 'ISA', showShort: true });
    await phoneWithCopy(page, api);
    await dot(page, 'ISA').click();
    await expect(page.getByRole('heading', { name: 'ISA', exact: true })).toBeVisible();
    await expect(page.getByRole('main').getByText(FULL)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show short name' })).toHaveCount(0);
  });
});
