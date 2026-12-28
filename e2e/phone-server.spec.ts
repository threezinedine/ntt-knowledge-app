import { asPhoneApp, connectOnServerPage, expect, hubUrl, test } from './fixtures';

test.describe('the phone’s Server tab', () => {
  test('opens first, says when an address is wrong, connects and pulls without asking', async ({
    page,
    api,
  }) => {
    await api.createNode({ title: 'From the PC' });
    await api.publishToHub();
    await asPhoneApp(page);
    await page.goto('/');

    // No hub yet: the phone app opens on its Server tab.
    await expect(page).toHaveURL(/\/server$/);
    await expect(
      page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Server' }),
    ).toBeVisible();

    // A bare name can't be guessed: it asks for the scheme.
    await page.getByLabel('Hub address').fill('my-pc');
    await page.getByRole('button', { name: 'Test' }).click();
    await expect(page.getByRole('alert')).toHaveText(/https:\/\/ or http:\/\//);

    // Nothing answers there.
    await connectOnServerPage(page, 'http://127.0.0.1:9');
    await expect(page.getByRole('alert')).toHaveText(/Can’t reach the hub/);

    // The right one: Test finds it without saving anything, Connect links it.
    await page.getByLabel('Hub address').fill(hubUrl());
    await page.getByRole('button', { name: 'Test' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Reachable' })).toHaveText(
      /^Reachable: version \d+ from E2E PC/,
    );
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Status' })).toBeVisible();

    // The phone never has changes of its own: Pull just pulls.
    await page.getByRole('button', { name: 'Pull newest' }).click();
    await expect(page.locator('.toast', { hasText: 'Pulled version' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Replace this device’s changes?' })).toHaveCount(
      0,
    );
    await page
      .getByRole('navigation', { name: 'Views' })
      .getByRole('link', { name: 'Graph', exact: true })
      .click();
    await expect(page.locator('.react-flow__node', { hasText: 'From the PC' })).toBeVisible();
  });

  test('disconnecting asks first and keeps the copy', async ({ page, api }) => {
    await api.createNode({ title: 'Kept' });
    await api.publishToHub();
    await asPhoneApp(page);
    await page.goto('/server');
    await connectOnServerPage(page);
    await page.getByRole('button', { name: 'Pull newest' }).click();
    await expect(page.locator('.toast', { hasText: 'Pulled version' })).toBeVisible();

    await page.getByRole('button', { name: 'Disconnect…' }).click();
    await expect(
      page.getByText('This device forgets the server; your local copy stays.'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Connect', exact: true })).toBeVisible();
    await page
      .getByRole('navigation', { name: 'Views' })
      .getByRole('link', { name: 'Graph', exact: true })
      .click();
    await expect(page.locator('.react-flow__node', { hasText: 'Kept' })).toBeVisible();
  });
});
