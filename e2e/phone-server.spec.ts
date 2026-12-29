import type { Page } from '@playwright/test';
import { asPhoneApp, connectOnServerPage, expect, hubUrl, phoneWithCopy, test } from './fixtures';

/** What the phone's WebView reports: a network or none (the test server stays reachable). */
const setNetwork = (page: Page, online: boolean) =>
  page.evaluate(`
    Object.defineProperty(navigator, 'onLine', { value: ${String(online)}, configurable: true });
    window.dispatchEvent(new Event('${online ? 'online' : 'offline'}'));
  `);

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
    await expect(
      page.getByRole('region', { name: 'Can’t reach the server. Is Tailscale on?' }),
    ).toBeVisible();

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

  test('server not reached: suggests Tailscale, opens it, and tries again on coming back', async ({
    page,
    api,
    context,
  }) => {
    await api.createNode({ title: 'Kept' });
    // The native bridge, with Tailscale installed: notes what it is asked to open.
    await phoneWithCopy(page, api);
    await page.addInitScript(() => {
      const w = window as unknown as { Capacitor: object; opened: string[] };
      w.opened = [];
      Object.assign(w.Capacitor, {
        nativePromise: (_plugin: string, _method: string, options: { url: string }) => {
          w.opened.push(options.url);
          return Promise.resolve({ completed: true });
        },
      });
    });
    const hub = '**/api/hub/**';
    await context.route(hub, (route) => route.abort());
    await page.goto('/server');
    const card = page.getByRole('region', { name: 'Can’t reach the server. Is Tailscale on?' });
    await expect(card).toBeVisible();

    await card.getByRole('button', { name: 'Open Tailscale' }).click();
    expect(await page.evaluate(() => (window as unknown as { opened: string[] }).opened)).toEqual([
      'com.tailscale.ipn',
    ]);
    // Still off: Try again says the same.
    await card.getByRole('button', { name: 'Try again' }).click();
    await expect(card.getByRole('button', { name: 'Try again' })).toBeEnabled();

    // Switched on; back in the app, it finds the server without a tap.
    await context.unroute(hub);
    await page.evaluate(`document.dispatchEvent(new Event('visibilitychange'))`);
    await expect(card).toHaveCount(0);
    await expect(page.getByTestId('server-state')).toHaveText(/Up to date/);
  });

  test('first connection not reached: the same suggestion, and it connects on coming back', async ({
    page,
    api,
    context,
  }) => {
    await api.publishToHub();
    await asPhoneApp(page);
    const hub = '**/api/hub/**';
    await context.route(hub, (route) => route.abort());
    await page.goto('/');
    await expect(page).toHaveURL(/\/server$/);
    // The page above linked itself to publish: start as a new phone.
    await page.request.delete('/api/sync');
    await page.reload();
    await connectOnServerPage(page);
    const card = page.getByRole('region', { name: 'Can’t reach the server. Is Tailscale on?' });
    await expect(card).toBeVisible();

    // No network at all: Tailscale isn't to blame.
    await setNetwork(page, false);
    const offline = page.getByRole('region', { name: 'This phone has no network' });
    await expect(offline.getByRole('button', { name: 'Open Tailscale' })).toHaveCount(0);

    await context.unroute(hub);
    await setNetwork(page, true);
    await expect(page.getByRole('heading', { name: 'Status' })).toBeVisible();
    await expect(offline).toHaveCount(0);
  });

  test('tries a second time when the first try after coming back gets no answer', async ({
    page,
    api,
    context,
  }) => {
    await api.createNode({ title: 'Kept' });
    await phoneWithCopy(page, api);
    // An address that never answers: the app gives up after 5 s, longer than the
    // pause before the second try.
    let asked = 0;
    let answers = false;
    await context.route('**/api/hub/**', async (route) => {
      asked++;
      if (answers) await route.continue();
    });
    await page.goto('/server');
    const card = page.getByRole('region', { name: 'Can’t reach the server. Is Tailscale on?' });
    await expect(card).toBeVisible({ timeout: 10_000 });
    const before = asked;
    await page.evaluate(`document.dispatchEvent(new Event('visibilitychange'))`);
    await expect.poll(() => asked).toBeGreaterThan(before);
    answers = true; // Tailscale is up now, too late for the try under way
    await expect(card).toHaveCount(0, { timeout: 15_000 });
  });

  test('editing the address takes the suggestion away', async ({ page }) => {
    await asPhoneApp(page);
    await page.goto('/server');
    await connectOnServerPage(page, 'http://127.0.0.1:9');
    const card = page.getByRole('region', { name: 'Can’t reach the server. Is Tailscale on?' });
    await expect(card).toBeVisible();
    await page.getByLabel('Hub address').fill('http://127.0.0.1:99');
    await expect(card).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
  });
});
