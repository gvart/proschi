import type { Page } from '@playwright/test';
import lz from 'lz-string';
import { appendCode, canvasNodes, editorText, expect, test, waitForCanvas } from './fixtures';

// The command bar and the canvas keys are Visual mode's; the last tests check Code mode leaves them alone, all but undo and redo.
test.use({ mode: 'visual' });

/**
 * The keyboard on the canvas: the command bar (A or Ctrl/Cmd+K) takes plain
 * words and adds a component connected from the selection, or runs an action;
 * Tab walks the components, C adds one after the selection, T changes its
 * type, + and - its replicas.
 */

const SOURCE = `client "Shop" [Browser]
api "Orders API" [REST API]
db "Orders" [PostgreSQL]
client -> api
api -> db
`;

const node = (page: Page, name: string) => canvasNodes(page).filter({ hasText: name });

async function open(page: Page) {
  await page.goto(`app/#code=${lz.compressToEncodedURIComponent(SOURCE)}`);
  await waitForCanvas(page, 3);
  await expect(page.locator('[data-layout-busy]')).toHaveCount(0);
}

const selected = (page: Page) => page.locator('.react-flow__node.selected');

test.describe('the command bar', () => {
  test('A, "redis" and Enter add a Redis connected from the selected component', async ({ page }) => {
    await open(page);
    await node(page, 'Orders API').click();
    await page.keyboard.press('a');
    const bar = page.getByRole('dialog', { name: 'Command bar' });
    await expect(bar).toBeVisible();
    await expect(bar).toContainText('connected from Orders API');
    await page.keyboard.type('redis');
    await expect(bar.getByRole('option').first()).toContainText('Add Redis');
    await page.keyboard.press('Enter');
    await expect(bar).toHaveCount(0);
    // Named in place, as a palette click adds it.
    await page.locator('.pc-node__name-field').press('Escape');
    await expect.poll(() => editorText(page)).toMatch(/^redis "Redis" \[Redis\]$/m);
    expect(await editorText(page)).toMatch(/^api -> redis : RESP$/m);
  });

  test('Ctrl/Cmd+Z straight after an add, in its name not yet typed in, undoes the add', async ({ page }) => {
    await open(page);
    const before = await editorText(page);
    const count = await canvasNodes(page).count();
    await node(page, 'Orders API').click();
    await page.keyboard.press('a');
    await page.keyboard.type('redis');
    await page.keyboard.press('Enter');
    await expect(page.locator('.pc-node__name-field')).toBeFocused();
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => editorText(page)).toBe(before);
    await expect(canvasNodes(page)).toHaveCount(count);
    await expect(page.locator('.pc-node__name-field')).toHaveCount(0);
  });

  test('Ctrl/Cmd+Z while renaming a component already there leaves the diagram alone', async ({ page }) => {
    await open(page);
    await node(page, 'Orders API').click();
    await page.keyboard.press('+');
    await expect.poll(() => editorText(page)).toMatch(/^api "Orders API" \[REST API\] x2$/m);
    const after = await editorText(page);
    await page.keyboard.press('F2');
    await expect(page.locator('.pc-node__name-field')).toBeFocused();
    await page.keyboard.press('ControlOrMeta+z');
    await page.waitForTimeout(300);
    expect(await editorText(page)).toBe(after);
  });

  test('Ctrl/Cmd+Z while renaming a component added and named earlier leaves the diagram alone', async ({ page }) => {
    await open(page);
    await node(page, 'Orders API').click();
    await page.keyboard.press('a');
    await page.keyboard.type('kafka');
    await page.keyboard.press('Enter');
    const name = page.locator('.pc-node__name-field');
    await name.fill('Events');
    await name.press('Enter');
    await expect(node(page, 'Events')).toBeVisible();
    await node(page, 'Events').click();
    await page.keyboard.press('+');
    await expect.poll(() => editorText(page)).toMatch(/"Events" \[Kafka\] x2/);
    const after = await editorText(page);
    await page.keyboard.press('F2');
    await expect(name).toBeFocused();
    await page.keyboard.press('ControlOrMeta+z');
    await page.waitForTimeout(300);
    expect(await editorText(page)).toBe(after);
    await expect(name).toBeFocused();
  });

  test('a pointer resting over the list doesn’t take the highlight from the first match as the list changes', async ({ page }) => {
    await open(page);
    await node(page, 'Orders API').click();
    await page.keyboard.press('a');
    const bar = page.getByRole('dialog', { name: 'Command bar' });
    await expect(bar).toBeVisible();
    // The pointer stops over the fourth row; then only the keys are used.
    const row = (await bar.getByRole('option').nth(3).boundingBox())!;
    await page.mouse.move(row.x + row.width / 2, row.y + row.height / 2);
    await page.keyboard.type('redis');
    await expect(bar.getByRole('option').first()).toContainText('Add Redis');
    // Safari tells the row now under the resting pointer it was entered (Chromium waits for a move): stand in for it.
    const x = row.x + row.width / 2;
    const y = row.y + row.height / 2;
    await page.evaluate(([x, y]) => {
      const under = document.elementFromPoint(x, y)!;
      for (const type of ['mouseover', 'mousemove']) under.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }));
    }, [x, y]);
    await expect(bar.getByRole('option', { selected: true })).toContainText('Add Redis');
  });

  test('the Selection tab, already open, shows the component the bar added, not "Nothing selected"', async ({ page }) => {
    await open(page);
    await node(page, 'Orders API').click();
    const rail = page.getByTestId('palette-dock');
    await expect(rail.getByRole('region', { name: 'Orders API settings' })).toBeVisible();
    await page.keyboard.press('a');
    await page.keyboard.type('redis');
    await page.keyboard.press('Enter');
    await page.locator('.pc-node__name-field').press('Enter');
    await expect(rail.getByRole('region', { name: 'Redis settings' })).toBeVisible();
    await expect(rail.getByText('Nothing selected')).toHaveCount(0);
  });

  test('Ctrl/Cmd+K lists the actions; one runs by its words', async ({ page }) => {
    await open(page);
    await node(page, 'Orders API').click();
    await page.keyboard.press('ControlOrMeta+k');
    const bar = page.getByRole('dialog', { name: 'Command bar' });
    await expect(bar.getByRole('option')).toHaveText([/New use case/, /Rename/, /Delete/, /Fit view/, /Switch to Code/]);
    await page.keyboard.type('rename');
    await page.keyboard.press('Enter');
    const field = page.locator('.pc-node__name-field');
    await expect(field).toBeFocused();
    await field.fill('Checkout API');
    await field.press('Enter');
    await expect.poll(() => editorText(page)).toContain('api "Checkout API" [REST API]');

    await page.keyboard.press('a');
    await page.keyboard.type('switch to code');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('radio', { name: 'Code', exact: true })).toBeChecked();
  });

  test('New use case asks its name and opens it in Flows', async ({ page }) => {
    await open(page);
    await canvasNodes(page).first().click();
    await page.keyboard.press('a');
    await page.keyboard.type('new use case');
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'New use case' });
    await dialog.getByLabel('Name').fill('Checkout');
    await dialog.getByRole('button', { name: 'Add' }).click();
    await expect.poll(() => editorText(page)).toContain('usecase "Checkout" {');
    // On a wide screen, in the Flows view, on the new use case.
    const flows = page.getByRole('region', { name: 'Flows' });
    await expect(flows).toBeVisible();
    await expect(page.getByTestId('flows-view')).toBeVisible();
    await expect(flows.getByRole('button', { name: 'Rename the use case Checkout' })).toBeVisible();
  });
});

test.describe('canvas keys', () => {
  test('Tab and Shift+Tab walk the components in reading order', async ({ page }) => {
    await open(page);
    await node(page, 'Shop').click();
    await expect(selected(page)).toContainText('Shop');
    await page.keyboard.press('Tab');
    await expect(selected(page)).toContainText('Orders API');
    await expect(page.getByRole('region', { name: 'Orders API settings' })).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(selected(page)).toHaveCount(1);
    await expect(selected(page)).not.toContainText('API');
    await page.keyboard.press('Shift+Tab');
    await expect(selected(page)).toContainText('Orders API');
  });

  test('+ and - change the replicas, T the type, C adds one after the selection', async ({ page }) => {
    await open(page);
    await node(page, 'Orders API').click();
    await page.keyboard.press('+');
    await page.keyboard.press('+');
    await expect.poll(() => editorText(page)).toContain('api "Orders API" [REST API] x3');
    await page.keyboard.press('-');
    await expect.poll(() => editorText(page)).toContain('api "Orders API" [REST API] x2');

    await page.keyboard.press('t');
    const search = page.getByRole('combobox', { name: 'Search types' });
    await expect(search).toBeFocused();
    await search.fill('graphql');
    await search.press('Enter');
    await expect.poll(() => editorText(page)).toContain('api "Orders API" [GraphQL] x2');

    // The type picked, the keys are the canvas's again.
    await page.keyboard.press('c');
    const picker = page.getByRole('dialog', { name: /^Add after Orders API/ });
    await expect(picker).toBeVisible();
    await picker.getByRole('button', { name: 'Redis', exact: true }).click();
    await page.locator('.pc-node__name-field').press('Escape');
    await expect.poll(() => editorText(page)).toMatch(/^api -> redis : RESP$/m);
  });

  test('the first T after a load keeps every key typed straight after it', async ({ page }) => {
    await open(page);
    await node(page, 'Orders API').click();
    await page.keyboard.press('t');
    await page.keyboard.type('redis', { delay: 40 });
    await expect(page.getByRole('combobox', { name: 'Search types' })).toHaveValue('redis');
  });

  test('T again with the type search open takes the keys typed after it', async ({ page }) => {
    await open(page);
    await node(page, 'Orders API').click();
    await page.keyboard.press('t');
    const search = page.getByRole('combobox', { name: 'Search types' });
    await expect(search).toBeFocused();
    await node(page, 'Orders API').click();
    await page.keyboard.press('t');
    await page.keyboard.type('redis', { delay: 40 });
    await expect(search).toHaveValue('redis');
  });

  test('Backspace among the first keys after T takes back a letter, not the component', async ({ page }) => {
    await open(page);
    const count = await canvasNodes(page).count();
    await node(page, 'Orders API').click();
    await page.keyboard.press('t');
    await page.keyboard.type('redx', { delay: 20 });
    await page.keyboard.press('Backspace');
    await page.keyboard.type('is', { delay: 20 });
    await expect(page.getByRole('combobox', { name: 'Search types' })).toHaveValue('redis');
    await expect(canvasNodes(page)).toHaveCount(count);
  });

  test('one Backspace too many among the first keys after T leaves the component', async ({ page }) => {
    await open(page);
    const count = await canvasNodes(page).count();
    await node(page, 'Orders API').click();
    await page.keyboard.press('t');
    await page.keyboard.type('r');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Backspace');
    await expect(page.getByRole('combobox', { name: 'Search types' })).toBeFocused();
    await page.waitForTimeout(300);
    await expect(canvasNodes(page)).toHaveCount(count);
  });

  test('T then a name picks the type of that name, not the first in the list', async ({ page }) => {
    await open(page);
    await node(page, 'Orders API').click();
    await page.keyboard.press('t');
    const search = page.getByRole('combobox', { name: 'Search types' });
    await search.fill('redis');
    await search.press('Enter');
    await expect.poll(() => editorText(page)).toMatch(/^api "Orders API" \[Redis\]$/m);
    await node(page, 'Orders API').click();
    await page.keyboard.press('t');
    await search.fill('cache');
    await search.press('Enter');
    await expect.poll(() => editorText(page)).toMatch(/^api "Orders API" \[Cache\]$/m);
  });

  test('on the practice canvas too: A adds connected from the selection, + raises replicas', async ({ page }) => {
    await page.goto('practice/#/url-shortener');
    await waitForCanvas(page, 2);
    await node(page, 'Shortener API').click();
    await page.keyboard.press('+');
    await expect.poll(() => editorText(page)).toMatch(/^api "Shortener API" \[REST API\] x2$/m);
    await page.keyboard.press('a');
    await page.keyboard.type('redis');
    await page.keyboard.press('Enter');
    await page.locator('.pc-node__name-field').press('Escape');
    await expect.poll(() => editorText(page)).toMatch(/^api -> redis : RESP$/m);
  });
});

test.describe('in Code mode', () => {
  test.use({ mode: 'code' });

  test('none of the keys edits the view-only diagram', async ({ page }) => {
    await open(page);
    const before = await editorText(page);
    await node(page, 'Orders API').click();
    for (const key of ['a', 'ControlOrMeta+k', 'c', 't', '+', '-', 'r']) await page.keyboard.press(key);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByTestId('palette-dock')).toHaveCount(0);
    // Tab leaves the canvas as it would anywhere: it does not walk the components.
    await page.keyboard.press('Tab');
    await expect(selected(page)).toContainText('Orders API');
    expect(await editorText(page)).toBe(before);
  });

  test('undo and redo on the diagram are the code editor’s', async ({ page }) => {
    await open(page);
    const before = await editorText(page);
    await appendCode(page, 'cache "Cache" [Redis]\n');
    await expect.poll(() => editorText(page)).toContain('cache "Cache" [Redis]');
    await waitForCanvas(page, 4);
    const pane = page.locator('.react-flow__pane');
    const box = (await pane.boundingBox())!;
    await pane.click({ position: { x: 6, y: box.height / 2 } });
    // The keys reach the diagram, not the code editor (which would undo on its own).
    expect(await page.evaluate(() => !!document.activeElement?.closest('.react-flow') || !!document.activeElement?.querySelector('.react-flow'))).toBe(true);
    expect(await page.evaluate(() => !!document.activeElement?.closest('.cm-editor'))).toBe(false);

    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => editorText(page)).toBe(before);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(() => editorText(page)).toContain('cache "Cache" [Redis]');
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => editorText(page)).toBe(before);
    await page.keyboard.press('Control+y');
    await expect.poll(() => editorText(page)).toContain('cache "Cache" [Redis]');
  });
});
