import type { Page } from '@playwright/test';
import { expect, isNarrow, phoneWithCopy, showFields, test } from './fixtures';

/** The statistics tab; on a phone-sized screen it is reached from the Fields tab. */
async function openStats(page: Page): Promise<void> {
  if (isNarrow(page)) {
    await showFields(page);
    await page.getByRole('link', { name: 'Learning statistics' }).click();
  } else await page.keyboard.press('Alt+4');
  await expect(page.getByRole('heading', { name: 'Learning statistics' })).toBeVisible();
}

test.describe('learning statistics', () => {
  test('new notes and level-ups of this week, and nothing left alone', async ({ page, api }) => {
    const computer = await api.createTag('Computer');
    const cpu = await api.createTag('CPU', computer.id);
    // The default first level needs more than one note.
    for (let i = 0; i < 12; i++) await api.createNode({ title: `Note ${i}`, tagIds: [cpu.id] });
    await page.goto('/');
    await openStats(page);

    const main = page.getByRole('main');
    await expect(main.getByText('new this week · last week: 0')).toContainText('12');
    await main.getByText('Show as a table').click();
    await expect(main.getByRole('row')).toHaveCount(13);
    await expect(main.getByRole('row', { name: /^This week/ })).toHaveText(/12$/);

    const ups = main.getByRole('list', { name: 'This week' });
    await expect(ups.getByRole('listitem')).toHaveCount(2);
    await expect(ups.getByRole('listitem').filter({ hasText: 'Computer / CPU' })).toHaveText(
      /level 1 → \d+/,
    );
    await expect(main.getByText(/^No field with notes has been left alone/)).toBeVisible();
  });

  test('the phone app has none', async ({ page, api }) => {
    await api.createNode({ title: 'A note' });
    await phoneWithCopy(page, api);
    await page.goto('/stats');
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('link', { name: /statistics/i })).toHaveCount(0);
  });
});
