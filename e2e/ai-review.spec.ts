import type { AiReview, AiReviewList } from '@km/core';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

const DAY = 24 * 60 * 60_000;

const review = (nodeId: string, nodeTitle: string, more: Partial<AiReview> = {}): AiReview => ({
  id: crypto.randomUUID(),
  nodeId,
  nodeTitle,
  pick: 'recent',
  text: `## Overall\n\nYou know ${nodeTitle} well. ![x](https://elsewhere.test/x.png)`,
  model: 'test-model',
  version: 7,
  createdAt: Date.now(),
  ...more,
});

/** The hub's answer, as if its AI had been at work (the e2e server has no key). */
async function hubSays(page: Page, list: Partial<AiReviewList>) {
  await page.route('**/api/hub/ai-reviews*', (route) => {
    const nodeId = new URL(route.request().url()).searchParams.get('nodeId');
    const reviews = (list.reviews ?? []).filter((r) => nodeId === null || r.nodeId === nodeId);
    return route.fulfill({
      json: { enabled: true, hour: 6, problem: null, ...list, reviews },
    });
  });
}

test.describe('AI reviews', () => {
  test.beforeEach(({ isMobile }) => {
    test.skip(isMobile, 'The review tab and the side panel; the phone app only views.');
  });

  test('the Review tab shows the newest ones, the older on demand; the note shows its own', async ({
    page,
    api,
  }) => {
    const cache = await api.createNode({ title: 'Cache' });
    const ram = await api.createNode({ title: 'RAM' });
    await api.publishToHub();
    await hubSays(page, {
      reviews: [
        review(cache.id, 'Cache'),
        review(ram.id, 'RAM', { pick: 'stuck', createdAt: Date.now() - 2 * DAY }),
      ],
    });
    const outside: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('elsewhere.test')) outside.push(r.url());
    });
    await page.goto('/review');
    const section = page.getByRole('region', { name: 'AI review' });
    await expect(section).toContainText('Last worked on');
    await expect(section.getByText('RAM', { exact: true })).toHaveCount(0);
    await section.getByText('Cache', { exact: true }).click();
    await expect(section).toContainText('You know Cache well.');
    await expect(section).toContainText('test-model · read from hub version 7');

    await section.getByRole('button', { name: 'Show older reviews (1)' }).click();
    await expect(section).toContainText('Stuck field');

    await section.getByRole('link', { name: 'Open this note: Cache' }).click();
    await expect(page).toHaveURL(new RegExp(`/nodes/${cache.id}$`));
    const panel = page.getByRole('region', { name: 'AI review' });
    await panel.getByRole('group').click();
    await expect(panel).toContainText('You know Cache well.');
    expect(outside).toEqual([]); // what an AI writes loads nothing from elsewhere
  });

  test('says when it is not set up, when nothing is there yet, and what went wrong', async ({
    page,
    api,
  }) => {
    await api.createNode({ title: 'Cache' });
    await page.goto('/review');
    const section = page.getByRole('region', { name: 'AI review' });
    await expect(page.getByRole('heading', { name: 'Review today' })).toBeVisible();
    await expect(section).toHaveCount(0); // no hub, nothing to say

    await api.publishToHub();
    await page.reload();
    await expect(section).toContainText('Not set up');

    await hubSays(page, {});
    await page.reload();
    await expect(section).toContainText('from 6:00');

    await hubSays(page, { problem: 'balance' });
    await page.reload();
    await expect(section).toContainText('run out of credit');
  });
});
