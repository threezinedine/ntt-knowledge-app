import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/** The dot's drawn colour as [r, g, b]. */
const rgbOf = async (page: Page, title: string) => {
  const css = await page
    .locator('.react-flow__node', { hasText: title })
    .locator('.km-node')
    // Runs in the browser; the e2e project has no DOM types, so name the one call it makes.
    .evaluate(
      (el) =>
        (
          globalThis as unknown as { getComputedStyle: (e: unknown) => { backgroundColor: string } }
        ).getComputedStyle(el).backgroundColor,
    );
  return (css.match(/\d+/g) ?? []).slice(0, 3).map(Number);
};
const redness = async (page: Page, title: string) => {
  const [r = 0, g = 0, b = 0] = await rgbOf(page, title);
  return r - (g + b) / 2;
};

test.describe('tag colours on the graph', () => {
  test('a dot takes the colours of its own tags, an untagged one a paler one from its links', async ({
    page,
    api,
    isMobile,
  }) => {
    test.skip(isMobile, 'Uses the settings panel beside the canvas.');
    const science = await api.createTag('Science', null, '#ff0000');
    const physics = await api.createTag('Physics', science.id); // a shade of red
    const biology = await api.createTag('Biology', science.id, '#0000ff'); // its own colour
    const at = (x: number, y: number) => ({ x, y });
    const hub = await api.createNode({
      title: 'Hub',
      position: at(0, 0),
      tagIds: [physics.id],
    });
    const near = await api.createNode({ title: 'Near', position: at(300, 0) });
    const far = await api.createNode({ title: 'Far', position: at(600, 0) });
    const cell = await api.createNode({
      title: 'Cell',
      position: at(0, 300),
      tagIds: [biology.id],
    });
    await api.createNode({
      title: 'Both',
      position: at(300, 300),
      tagIds: [science.id, biology.id],
    });
    await api.createNode({ title: 'Lone', position: at(600, 300) });
    await api.createEdge(hub.id, near.id, 'HAS');
    await api.createEdge(far.id, near.id, 'HAS'); // pointing back still spreads
    await api.createEdge(cell.id, hub.id, 'HAS');

    await page.goto('/');
    // On without touching any setting.
    await expect.poll(() => redness(page, 'Hub')).toBeGreaterThan(40);
    // Polled: the colours fade in. All start together, so the rest is settled after this.
    await expect.poll(() => rgbOf(page, 'Cell')).toEqual([0, 0, 255]); // not mixed with Hub's
    expect(await redness(page, 'Hub')).toBeGreaterThan(await redness(page, 'Near'));
    expect(await redness(page, 'Near')).toBeGreaterThan(await redness(page, 'Far'));
    const sliced = (title: string) =>
      page.locator('.react-flow__node', { hasText: title }).locator('.km-node');
    await expect(sliced('Both')).toHaveCSS('background-image', /conic-gradient/);
    await expect(sliced('Cell')).not.toHaveCSS('background-image', /conic-gradient/);
    const grey = await rgbOf(page, 'Lone'); // nothing reaches it
    expect(Math.max(...grey) - Math.min(...grey)).toBeLessThan(40);

    await page.getByRole('button', { name: 'Graph Settings' }).click();
    const panel = page.getByRole('region', { name: 'Graph settings', exact: true });
    const colours = panel.getByRole('region', { name: 'Tag colours' });
    await colours.getByRole('checkbox', { name: 'Colour dots by their tags' }).uncheck();
    await expect.poll(() => rgbOf(page, 'Hub')).toEqual(grey);
    await expect(sliced('Both')).not.toHaveCSS('background-image', /conic-gradient/);
    await expect(colours.getByRole('slider').first()).toBeDisabled();
  });

  test('a sliced dot: on the local graph, shaded or flat, and one colour while hovered', async ({
    page,
    api,
    isMobile,
  }) => {
    test.skip(isMobile, 'Hovering and the settings panel: desktop.');
    const red = await api.createTag('Red', null, '#ff0000');
    const blue = await api.createTag('Blue', null, '#0000ff');
    const both = await api.createNode({
      title: 'Both',
      position: { x: 0, y: 0 },
      tagIds: [red.id, blue.id],
    });
    const other = await api.createNode({ title: 'Other', position: { x: 300, y: 0 } });
    await api.createEdge(both.id, other.id, 'HAS');
    const dot = page.locator('.react-flow__node', { hasText: 'Both' }).locator('.km-node');
    const slices = /conic-gradient/;

    await page.goto('/');
    await expect(dot).toHaveCSS('background-image', slices); // shaded (the default here)
    await dot.hover();
    await expect(dot).not.toHaveCSS('background-image', slices);
    await page.getByRole('button', { name: 'Graph Settings' }).click();
    await expect(dot).toHaveCSS('background-image', slices);
    await page.getByRole('checkbox', { name: /3D shading/ }).uncheck();
    await expect(dot).toHaveCSS('background-image', /^conic-gradient/);

    await page.goto(`/nodes/${other.id}`);
    const local = page.getByRole('region', { name: 'Local graph' });
    await expect(
      local.locator('.react-flow__node', { hasText: 'Both' }).locator('.km-node'),
    ).toHaveCSS('background-image', slices);
  });

  test('says why every dot is grey when no tag has a colour', async ({ page, api, isMobile }) => {
    test.skip(isMobile, 'Uses the settings panel beside the canvas.');
    await api.createTag('Plain');
    await page.goto('/');
    await page.getByRole('button', { name: 'Graph Settings' }).click();
    await expect(page.getByRole('note')).toContainText('No tag has a colour yet');
  });

  test('a nested tag can pick its own colour and go back to its parent', async ({ page, api }) => {
    const science = await api.createTag('Science', null, '#ff0000');
    await api.createTag('Physics', science.id);
    await page.goto('/tags');
    const edit = page.getByRole('button', { name: 'Edit tag Physics' });
    const form = page.getByRole('form', { name: 'Edit Physics' });
    const dot = page.getByTestId('tag-row-Physics').locator('.color-dot');

    await edit.click();
    await expect(form.getByText('Colour comes from the parent tag')).toBeVisible();
    await form.getByLabel('Tag colour').fill('#0000ff');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(dot).toHaveCSS('background-color', 'rgb(0, 0, 255)');

    await edit.click();
    await form.getByRole('button', { name: 'Like its parent' }).click();
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(dot).not.toHaveCSS('background-color', 'rgb(0, 0, 255)');
  });
});
