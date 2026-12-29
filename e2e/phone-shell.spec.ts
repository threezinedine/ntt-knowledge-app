import type { Page } from '@playwright/test';
import { asPhoneApp, expect, hubUrl, phoneWithCopy, test } from './fixtures';

/** The phone's bridge with its Back button (`window.pressBack()`), noting native calls. */
const withBackButton = (page: Page) =>
  page.addInitScript({
    content: `
      window.nativeCalls = [];
      window.pressBack = () => undefined;
      window.Capacitor = {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        addListener: (plugin, event, callback) => {
          if (plugin === 'App' && event === 'backButton') window.pressBack = () => void callback();
        },
        nativePromise: (plugin, method) => {
          window.nativeCalls.push(plugin + '.' + method);
          return Promise.resolve({});
        },
      };
    `,
  });
const pressBack = (page: Page) => page.evaluate('window.pressBack()');

test.describe('the phone app’s shell', () => {
  test('Back closes what is open, then goes back, then leaves the app', async ({ page, api }) => {
    const a = await api.createNode({ title: 'Aaa', position: { x: 0, y: 0 } });
    const b = await api.createNode({ title: 'Bbb', position: { x: 200, y: 0 } });
    await api.createEdge(a.id, b.id, 'to');
    await phoneWithCopy(page, api);
    await withBackButton(page); // replaces the plain bridge from here on
    await page.goto(`/nodes/${a.id}`);
    await page.getByRole('link', { name: /Bbb/ }).last().click();
    await expect(page.getByRole('heading', { level: 1, name: 'Bbb' })).toBeVisible();

    // The palette is on top: only that closes.
    await page.locator('.command-center').click();
    await expect(page.locator('.quick-input')).toBeVisible();
    await pressBack(page);
    await expect(page.locator('.quick-input')).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1, name: 'Bbb' })).toBeVisible();

    // Also when a tap took the focus out of its input.
    await page.locator('.command-center').click();
    await page.locator('.quick-input input').fill('zzzz');
    await page.locator('.quick-input input').blur();
    await pressBack(page);
    await expect(page.locator('.quick-input')).toHaveCount(0);

    await pressBack(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Aaa' })).toBeVisible();
    expect(await page.evaluate('window.nativeCalls')).toEqual([]);
    await pressBack(page);
    await expect.poll(() => page.evaluate('window.nativeCalls')).toEqual(['App.minimizeApp']);
  });

  test('Copy Link gives the hub’s address, not the app’s own', async ({ page, api }) => {
    const a = await api.createNode({ title: 'Aaa', position: { x: 0, y: 0 } });
    await phoneWithCopy(page, api);
    // The real clipboard is shared by every browser on this machine.
    await page.evaluate(`
      navigator.clipboard.writeText = (text) => {
        document.title = text;
        return Promise.resolve();
      };
    `);
    await page.locator('.react-flow__node').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Copy Link' }).click();
    await expect(page.locator('.toast', { hasText: 'Link copied' })).toBeVisible();
    await expect(page).toHaveTitle(`${hubUrl()}/nodes/${a.id}`);
  });

  test('on its side, nothing is under the system bars', async ({ page, api, isMobile }) => {
    test.skip(isMobile, 'Sets its own size.');
    const node = await api.createNode({ title: 'Aaa' });
    await api.publishToHub();
    await asPhoneApp(page);
    await page.setViewportSize({ width: 915, height: 412 });
    await page.goto(`/nodes/${node.id}`);
    await page.addStyleTag({
      content:
        ':root { --safe-area-inset-top: 28px; --safe-area-inset-left: 40px;' +
        ' --safe-area-inset-right: 48px; --safe-area-inset-bottom: 24px; }',
    });
    const search = await page.locator('.command-center').boundingBox();
    const tab = await page
      .getByRole('navigation', { name: 'Views' })
      .getByRole('link')
      .first()
      .boundingBox();
    expect(search?.y).toBeGreaterThanOrEqual(28);
    expect(tab?.x).toBeGreaterThanOrEqual(40);
    await page.getByRole('navigation', { name: 'Views' }).getByRole('link').first().click();
    const canvas = await page.getByTestId('graph-canvas').boundingBox();
    if (!canvas) throw new Error('no canvas');
    expect(canvas.x + canvas.width).toBeLessThanOrEqual(915 - 48);
    expect(canvas.y + canvas.height).toBeLessThanOrEqual(412 - 24);
  });
});

test.describe('the service worker', () => {
  test.use({ serviceWorkers: 'allow' });

  test('opens the app offline, and offers a reload once an update has taken over', async ({
    page,
    context,
    isMobile,
  }) => {
    test.skip(isMobile, 'The same worker; covered on desktop.');
    await page.goto('/');
    await page.evaluate('navigator.serviceWorker.ready.then(() => true)');
    await page.waitForFunction('navigator.serviceWorker.controller !== null');
    // The first install is no update.
    await expect(page.getByText('A new version of the app is ready.')).toHaveCount(0);

    await context.setOffline(true);
    await page.reload();
    await expect(page.getByTestId('graph-canvas')).toBeVisible();
    await context.setOffline(false);

    await page.evaluate(`navigator.serviceWorker.dispatchEvent(new Event('controllerchange'))`);
    await expect(page.getByText('A new version of the app is ready.')).toBeVisible();
    await page.getByRole('button', { name: 'Reload', exact: true }).click();
    await expect(page.getByText('A new version of the app is ready.')).toHaveCount(0);
    await expect(page.getByTestId('graph-canvas')).toBeVisible();
  });

  test('the phone app has none, and drops one left by an earlier version', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'The same code; covered on desktop.');
    await page.goto('/');
    await page.evaluate('navigator.serviceWorker.ready.then(() => true)');
    await asPhoneApp(page);
    await page.reload();
    const left = () =>
      page.evaluate(`Promise.all([
        navigator.serviceWorker.getRegistrations(),
        caches.keys(),
      ]).then((lists) => lists.map((l) => l.length))`);
    await expect.poll(left).toEqual([0, 0]);
  });
});
