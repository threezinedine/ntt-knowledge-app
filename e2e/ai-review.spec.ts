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

  test('a note’s page has it reviewed on demand, and keeps what comes back', async ({
    page,
    api,
  }) => {
    const cache = await api.createNode({ title: 'Cache', content: 'Near the CPU.' });
    await api.publishToHub();
    const reviews = [review(cache.id, 'Cache', { text: 'An old remark.' })];
    let done: () => void = () => undefined;
    let thinking = new Promise<void>((resolve) => (done = resolve));
    let problem: string | null = null;
    const sent: unknown[] = [];
    await page.route('**/api/hub/ai-reviews*', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({ json: { enabled: true, hour: 6, problem: null, reviews } });
        return;
      }
      sent.push(route.request().postDataJSON());
      await thinking;
      if (problem !== null) {
        await route.fulfill({ json: { review: null, problem } });
        return;
      }
      const made = review(cache.id, 'Cache', { pick: 'asked', text: 'A new remark.' });
      reviews.unshift(made);
      await route.fulfill({ json: { review: made, problem: null } });
    });
    await page.goto(`/nodes/${cache.id}`);
    const panel = page.getByRole('region', { name: 'AI review' });
    await expect(panel).not.toContainText('pushed yet');
    await panel.getByRole('button', { name: 'Review this note' }).click();
    const busy = panel.getByRole('button', { name: 'Reviewing…' });
    await expect(busy).toBeVisible();
    await page.keyboard.press('Alt+R'); // already at it

    // Away and back: still at it.
    await page.getByRole('link', { name: 'Graph', exact: true }).first().click();
    await expect(panel).toHaveCount(0);
    await page.goBack();
    await expect(busy).toBeVisible();
    done();
    await expect(panel.getByRole('group')).toHaveCount(2);
    expect(sent).toEqual([{ nodeId: cache.id }]);
    await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue('Cache');

    // A change not pushed yet is not what the AI reads; the shortcut, and a failure.
    await api.call('PATCH', `/api/nodes/${cache.id}`, { content: 'Nearer.' }, 200);
    await page.reload();
    await expect(panel).toContainText("changes that aren't pushed yet");
    problem = 'limit';
    thinking = new Promise<void>((resolve) => (done = resolve));
    await page.keyboard.press('Alt+R');
    await expect(busy).toBeVisible();
    // A push meanwhile doesn't wait for the AI (it waits up to 5 s for saves).
    const from = Date.now();
    await page.keyboard.press('Alt+U');
    await expect(panel).not.toContainText('pushed yet');
    await expect(page.locator('.toast', { hasText: /Pushed/ })).toBeVisible();
    expect(Date.now() - from).toBeLessThan(4_500);
    // Away, and back while it runs: how it ended is still said.
    await page.getByRole('link', { name: 'Graph', exact: true }).first().click();
    await expect(panel).toHaveCount(0);
    await page.goBack();
    await expect(busy).toBeVisible();
    done();
    await expect(panel).toContainText("used up today's reviews (20 a day)");
    problem = null;
    await panel.getByRole('button', { name: 'Review this note' }).click();
    await expect(panel.getByRole('group').first()).toContainText('A new remark.'); // open at once
    await expect(panel.getByRole('group')).toHaveCount(3);
  });
});
