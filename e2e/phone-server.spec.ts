import { asPhoneApp, connectOnServerPage, expect, hubUrl, phoneWithCopy, test } from './fixtures';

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

  test('sends its copy to another server, asking first when that one has data', async ({
    page,
    api,
  }) => {
    await api.createNode({ title: 'Moves along' });
    await phoneWithCopy(page, api);

    // A second hub, played by the test: it already has a version of its own.
    const other = 'http://100.64.0.9:4317';
    const head = { version: 4, hash: 'other', createdAt: Date.now(), deviceName: 'Old laptop' };
    const pushes: { over: number | null; titles: string[] }[] = [];
    await page.route(`${other}/**`, async (route) => {
      const request = route.request();
      const headers = {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'content-type',
      };
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      if (request.method() === 'GET') {
        const json = {
          app: 'knowledge-manager',
          snapshotFormat: 'km-snapshot/1',
          head,
          levelConfig: null,
        };
        return route.fulfill({ json, headers });
      }
      const body = request.postDataJSON() as {
        baseVersion: number | null;
        snapshot: { tables: { nodes: { title: string }[] } };
      };
      pushes.push({
        over: body.baseVersion,
        titles: body.snapshot.tables.nodes.map((n) => n.title),
      });
      if (body.baseVersion !== head.version) {
        const error = { code: 'CONFLICT', reason: 'SYNC_BEHIND', message: 'x', details: { head } };
        return route.fulfill({ status: 409, json: { error }, headers });
      }
      const synced = (await (await page.request.get('/api/hub/head')).json()) as {
        head: { hash: string };
      };
      const json = { ...head, version: 5, hash: synced.head.hash, deviceName: 'Phone' };
      return route.fulfill({ status: 201, json, headers });
    });

    await page
      .getByRole('navigation', { name: 'Views' })
      .getByRole('link', { name: 'Server' })
      .click();
    const panel = page.getByRole('region', { name: 'Send to another server' });
    const address = panel.getByLabel('New server’s address');

    await address.fill('my-pc');
    await panel.getByRole('button', { name: 'Send copy' }).click();
    await expect(panel.getByRole('alert')).toHaveText(/https:\/\/ or http:\/\//);

    // The bare Tailscale address is completed; other data there is asked about.
    await address.fill('100.64.0.9');
    await panel.getByRole('button', { name: 'Send copy' }).click();
    await expect(panel.getByText(/It has version 4 from Old laptop/)).toBeVisible();
    await panel.getByRole('button', { name: 'Cancel' }).click();
    await expect(address).toHaveValue(other);
    expect(pushes.map((p) => p.over)).toEqual([null]);

    await panel.getByRole('button', { name: 'Send copy' }).click();
    await panel.getByRole('button', { name: 'Send anyway' }).click();
    await expect(panel.getByRole('status')).toHaveText(/^Sent: it is version 5 on that server/);
    expect(pushes.at(-1)).toEqual({ over: 4, titles: ['Moves along'] });
    // Still linked to the first one.
    await expect(page.getByLabel('Hub address')).toHaveValue(hubUrl());
  });

  test('a browser has no such panel (it can’t reach a second hub)', async ({ page }) => {
    await page.goto('/server');
    await expect(page.getByRole('heading', { name: 'Send to another server' })).toHaveCount(0);
  });
});
