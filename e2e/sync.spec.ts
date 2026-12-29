import type { HubLatest, HubVersion, SyncStatus } from '@km/core';
import type { APIRequestContext, Page } from '@playwright/test';
import { expect, hubUrl, openSync, showNodeList, test } from './fixtures';

// The e2e server is both this device's server and the hub it syncs with.

const syncDialog = (page: Page) => page.getByRole('dialog', { name: 'Sync' });
const indicator = (page: Page) =>
  page
    .getByRole('banner')
    .getByRole('button', { name: /^(Sync|Up to date|A newer|Changes|Changed here)/ });

async function connectInUi(page: Page): Promise<void> {
  await page.goto('/');
  await openSync(page);
  const dialog = syncDialog(page);
  await dialog.getByLabel('Hub address').fill(hubUrl());
  await dialog.getByText('Advanced').click();
  await dialog.getByLabel('Name of this device').fill('Desk');
  await dialog.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(dialog.getByText('Not synced yet')).toBeVisible();
}

/**
 * Another device pushes a version: the hub's newest snapshot with one node
 * renamed, as if edited elsewhere. No sign-in: it just names itself.
 */
async function otherDevicePushes(request: APIRequestContext, title: string): Promise<HubVersion> {
  const latest = (await (await request.get('/api/hub/latest')).json()) as HubLatest;
  const node = latest.snapshot.tables.nodes.find((n) => n.deleted_at === null);
  if (!node) throw new Error('no live node in the hub version');
  node.title = title;
  node.updated_at += 1;
  const res = await request.post('/api/hub/versions', {
    data: {
      baseVersion: latest.head.version,
      snapshot: latest.snapshot,
      deviceName: 'Laptop',
    },
  });
  expect(res.status()).toBe(201);
  return (await res.json()) as HubVersion;
}

test.describe('sync with a hub', () => {
  test('connect, then push this device as the hub’s newest version', async ({ page, api }) => {
    // The hub already has a version (as it would from another device)...
    await api.publishToHub();
    await page.request.delete('/api/sync'); // ...and this device starts unconnected,
    await api.createNode({ title: 'Synced note' }); // with data of its own.
    await connectInUi(page);
    const dialog = syncDialog(page);
    await expect(dialog.getByText('Has changes that aren’t on the hub')).toBeVisible();
    await dialog.getByRole('button', { name: 'Push' }).click();
    // A device that never pulled can't push over the hub's version unasked.
    await expect(
      dialog.getByRole('heading', { name: 'Overwrite the hub’s newest version?' }),
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Push anyway' }).click();
    await expect(page.locator('.toast', { hasText: 'Pushed' })).toBeVisible();
    await expect(dialog.getByText('No changes since then')).toBeVisible();
    await expect(dialog.getByText('Up to date: nothing to push or pull.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(indicator(page)).toHaveAccessibleName(/^Up to date with the hub/);
  });

  test('a newer version on the hub: warned once on editing, and pushing over it asks first', async ({
    page,
    api,
  }) => {
    const node = await api.createNode({ title: 'Shared' });
    await api.publishToHub();
    const theirs = await otherDevicePushes(page.request, 'Renamed elsewhere');

    await page.goto(`/nodes/${node.id}`);
    await expect(indicator(page)).toHaveAccessibleName(
      `A newer version is on the hub: version ${String(theirs.version)}`,
    );

    // Editing anyway: one warning, the edit still goes through.
    const title = page.getByRole('textbox', { name: 'Title' });
    await title.fill('Mine');
    const warning = page.getByRole('alert').filter({ hasText: 'A newer version' });
    await expect(warning).toBeVisible();
    await warning.getByRole('button', { name: 'Keep editing' }).click();
    await expect(page.getByText('Saved')).toBeVisible();
    await title.fill('Mine again');
    await expect(page.getByText('Saved')).toBeVisible();
    await expect(warning).toHaveCount(0);

    // Pushing over their version asks first.
    await openSync(page);
    const dialog = syncDialog(page);
    await dialog.getByRole('button', { name: 'Push' }).click();
    await expect(
      dialog.getByRole('heading', { name: 'Overwrite the hub’s newest version?' }),
    ).toBeVisible();
    await expect(dialog.getByText(/from Laptop/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Push anyway' }).click();
    await expect(page.locator('.toast', { hasText: 'Pushed' })).toBeVisible();
    await expect(
      dialog.getByText(new RegExp(`Newest: version ${String(theirs.version + 1)} from E2E PC`)),
    ).toBeVisible();
  });

  test('pulling over changes here asks first, then replaces them', async ({ page, api }) => {
    const node = await api.createNode({ title: 'Original' });
    await api.publishToHub();
    await otherDevicePushes(page.request, 'From the laptop');
    await api.createNode({ title: 'Only here' }); // a change the hub doesn't have

    await page.goto('/');
    await openSync(page);
    const dialog = syncDialog(page);
    // Both sides changed: explained, and neither button put forward.
    await expect(dialog.getByText(/^Both sides changed/)).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Pull', exact: true })).not.toHaveClass(
      /primary/,
    );
    await expect(dialog.getByRole('button', { name: 'Push', exact: true })).not.toHaveClass(
      /primary/,
    );
    await dialog.getByRole('button', { name: 'Pull', exact: true }).click();
    await expect(
      dialog.getByRole('heading', { name: 'Replace this device’s changes?' }),
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Pull anyway' }).click();

    await expect(page.locator('.toast', { hasText: 'Pulled version' })).toBeVisible();
    expect((await api.getNode(node.id)).title).toBe('From the laptop');
    await showNodeList(page);
    const nodes = page.getByRole('navigation', { name: 'Nodes' });
    await expect(nodes.getByRole('link', { name: /From the laptop/ })).toBeVisible();
    await expect(nodes.getByRole('link', { name: /Only here/ })).toHaveCount(0);
    await expect(indicator(page)).toHaveAccessibleName(/^Up to date with the hub/);
  });

  test('Alt+U pushes from a note without a dialog; over a newer version it asks', async ({
    page,
    api,
    isMobile,
  }) => {
    test.skip(isMobile, 'Hardware keyboard.');
    const node = await api.createNode({ title: 'Quick' });
    await api.publishToHub();
    await page.goto(`/nodes/${node.id}`);
    await expect(page.getByTestId('jump-hint')).toContainText('Alt+U push to the hub');
    await expect(indicator(page)).toHaveAccessibleName(/^Up to date/);
    await expect(page.locator('.cm-content')).toBeFocused();
    await page.keyboard.type('typed just now');
    await page.keyboard.press('Alt+U'); // not saved yet: saved first, then pushed
    await expect(page.locator('.toast', { hasText: 'Pushed' })).toBeVisible();
    await expect(syncDialog(page)).toHaveCount(0);
    await expect(page.locator('.cm-content')).toBeFocused();
    const latest = (await (await page.request.get('/api/hub/latest')).json()) as HubLatest;
    expect(latest.snapshot.tables.nodes.find((n) => n.id === node.id)?.content).toBe(
      'typed just now',
    );

    // Nothing new to push: says so, no new version.
    await page.keyboard.press('Alt+U');
    await expect(page.locator('.toast', { hasText: 'Up to date' })).toBeVisible();

    // The title bar has the same as a button, its key shown, on every page.
    await page.keyboard.press('Alt+1');
    const push = page.getByRole('banner').getByRole('button', { name: 'Push', exact: true });
    await expect(push).toHaveText(/Push\s*Alt\+U/);
    await page.goBack();
    await page.locator('.cm-content').click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type(' and more');
    await expect(push).toHaveClass(/push-button-changes/);
    await push.click();
    await expect(page.locator('.toast', { hasText: 'Pushed' })).toBeVisible();
    await expect(push).not.toHaveClass(/push-button-changes/);
    await expect(syncDialog(page)).toHaveCount(0);

    // This page hasn't noticed the laptop's version: the hub refuses, and it asks.
    await otherDevicePushes(page.request, 'From the laptop');
    await page.locator('.cm-content').click();
    await page.keyboard.type('!');
    await page.keyboard.press('Alt+U');
    await expect(
      syncDialog(page).getByRole('heading', { name: 'Overwrite the hub’s newest version?' }),
    ).toBeVisible();
  });

  test('restore an older hub version, then push it as the newest', async ({
    page,
    api,
    isMobile,
  }) => {
    test.skip(isMobile, 'The version history is in the desktop Sync dialog only.');
    const node = await api.createNode({ title: 'Before' });
    await api.publishToHub();
    const mine = (await (await page.request.get('/api/sync/status')).json()) as SyncStatus;
    if (!mine.connected || !mine.synced) throw new Error('not synced');
    const older = mine.synced.version;
    await otherDevicePushes(page.request, 'After');
    expect((await page.request.post('/api/sync/pull', { data: { force: false } })).status()).toBe(
      200,
    );
    expect((await api.getNode(node.id)).title).toBe('After');

    await page.goto('/');
    await openSync(page);
    const dialog = syncDialog(page);
    await dialog.getByText('Version history').click();
    await dialog
      .getByRole('button', { name: `Restore version ${String(older)}`, exact: true })
      .click();
    await expect(
      dialog.getByRole('heading', { name: `Restore version ${String(older)}?` }),
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Restore', exact: true }).click();

    // The page reloads with the restored data, which reads as not pushed yet.
    await expect(page.locator('.toast', { hasText: 'Restored version' })).toBeVisible();
    expect((await api.getNode(node.id)).title).toBe('Before');
    await expect(indicator(page)).toHaveAccessibleName(/^Changes not pushed yet/);

    // A plain push (no "overwrite?" question) makes it the newest version.
    await openSync(page);
    await syncDialog(page).getByRole('button', { name: 'Push', exact: true }).click();
    await expect(page.locator('.toast', { hasText: 'Pushed' })).toBeVisible();
  });

  test('restoring over changes here asks once, then reloads without "Leave site?"', async ({
    page,
    api,
    isMobile,
  }) => {
    test.skip(isMobile, 'The version history is in the desktop Sync dialog only.');
    const node = await api.createNode({ title: 'Kept on the hub' });
    await api.publishToHub();
    const mine = (await (await page.request.get('/api/sync/status')).json()) as SyncStatus;
    if (!mine.connected || !mine.synced) throw new Error('not synced');
    const older = mine.synced.version;
    await otherDevicePushes(page.request, 'Newer elsewhere');
    expect((await page.request.post('/api/sync/pull', { data: { force: false } })).status()).toBe(
      200,
    );
    // A change the hub doesn't have.
    expect(
      (
        await page.request.patch(`/api/nodes/${node.id}`, { data: { title: 'Unpushed edit' } })
      ).status(),
    ).toBe(200);

    // The reload after a restore is on purpose: no beforeunload prompt.
    const dialogs: string[] = [];
    page.on('dialog', (d) => {
      dialogs.push(d.type());
      void d.accept();
    });

    await page.goto('/');
    await openSync(page);
    const dialog = syncDialog(page);
    await dialog.getByText('Version history').click();
    await dialog
      .getByRole('button', { name: `Restore version ${String(older)}`, exact: true })
      .click();
    await expect(
      dialog.getByRole('heading', { name: `Restore version ${String(older)}?` }),
    ).toBeVisible();
    await expect(dialog.getByText(/restoring replaces them/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Restore', exact: true }).click();

    await expect(page.locator('.toast', { hasText: 'Restored version' })).toBeVisible();
    expect((await api.getNode(node.id)).title).toBe('Kept on the hub');
    expect(dialogs).toEqual([]);
  });

  test('a wrong hub address says so', async ({ page }) => {
    await page.goto('/');
    await openSync(page);
    const dialog = syncDialog(page);
    await dialog.getByLabel('Hub address').fill('http://127.0.0.1:9');
    await dialog.getByRole('button', { name: 'Connect', exact: true }).click();
    await expect(dialog.getByRole('alert')).toHaveText(/Can’t reach the hub/);
  });
});
