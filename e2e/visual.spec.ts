import type { Page, TestInfo } from '@playwright/test';
import { expect, phoneWithCopy, test } from './fixtures';

/**
 * Screenshots of the main screens, attached to the report for a human to
 * look at (the depth look: raised cards, wells, shaded dots). Nothing is
 * compared pixel by pixel: fonts and GPUs differ between machines.
 */
const snap = async (page: Page, info: TestInfo, name: string) => {
  await info.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
};

test.describe('the look (screenshots in the report)', () => {
  test('graph, node page and a dialog', async ({ page, api, isMobile }, info) => {
    test.skip(isMobile, 'The phone has its own screenshots below.');
    const tag = await api.createTag('Science', null, '#7aa2f7');
    const a = await api.createNode({
      title: 'Photosynthesis',
      position: { x: 0, y: 0 },
      tagIds: [tag.id],
      content: '# Light\n\nPlants turn **light** into sugar. See `chlorophyll`.',
    });
    const b = await api.createNode({ title: 'Chlorophyll', position: { x: 260, y: 40 } });
    const c = await api.createNode({ title: 'Sunlight', position: { x: -40, y: 220 } });
    await api.createEdge(a.id, b.id, 'USES');
    await api.createEdge(c.id, a.id, 'DRIVES');

    await page.goto('/');
    await expect(page.locator('.react-flow__node', { hasText: 'Photosynthesis' })).toBeVisible();
    await snap(page, info, 'graph');

    await page.goto(`/nodes/${a.id}`);
    await expect(page.getByTestId('save-status')).toBeVisible();
    await snap(page, info, 'node page');

    await page.keyboard.press('Control+Shift+P');
    await expect(page.locator('.quick-input')).toBeVisible();
    await snap(page, info, 'command palette');
    await page.keyboard.press('Escape');

    await page.goto(`/nodes/${a.id}`);
    await page.getByRole('button', { name: 'Delete node' }).click();
    await expect(page.getByRole('button', { name: 'Confirm delete' })).toBeVisible();
    await snap(page, info, 'inline confirm');

    // A real <dialog>: the card, its dimmed ::backdrop and the entry motion.
    await page.goto('/shortcuts');
    await page
      .getByTestId('shortcut-km.go.tags')
      .getByRole('button', { name: 'Change keybinding of Go to Tags' })
      .click();
    await expect(page.getByRole('dialog', { name: 'New keybinding for Go to Tags' })).toBeVisible();
    await page.waitForTimeout(300); // let the entry animation finish
    await snap(page, info, 'dialog');
  });

  test('the phone tabs', async ({ page, api, isMobile }, info) => {
    test.skip(!isMobile, 'Phone layout.');
    await api.createNode({ title: 'Pocket note', position: { x: 0, y: 0 } });
    await phoneWithCopy(page, api);
    await expect(page.locator('.react-flow__node', { hasText: 'Pocket note' })).toBeVisible();
    await snap(page, info, 'phone graph');
    const bar = page.getByRole('navigation', { name: 'Views' });
    for (const tab of ['Nodes', 'Fields', 'Graph settings', 'Server']) {
      await bar.getByRole('link', { name: tab, exact: true }).click();
      await snap(page, info, `phone ${tab}`);
    }
  });
});
