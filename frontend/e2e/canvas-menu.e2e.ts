import type { Page } from '@playwright/test';
import lz from 'lz-string';
import { addFromPalette, answerDialog, canvasNodes, codeEditor, editorText, expect, layoutSettled, mockClipboard, multiSelectSetup, setMode, test, waitForCanvas } from './fixtures';

// The right-click menus edit, so the tests run in Visual mode and read the code from the hidden editor's document.
test.use({ mode: 'visual', userAgent: multiSelectSetup().userAgent });

/**
 * The right-click menu on both editable canvases: on a component, a
 * connection, several selected and the empty canvas, each item with its key.
 * It works from the keyboard (the arrows, Home and End; Shift+F10 opens it)
 * and gives the canvas its keys back when it closes. Also the selection
 * (Shift-click adds to it) and Escape, which clears it and keeps the keys.
 */

const SOURCE = `client "Shop" [Browser]
api "Orders API" [REST API]
db "Orders" [PostgreSQL]
client -> api : HTTP
api -> db : SQL
`;

const node = (page: Page, name: string) => canvasNodes(page).filter({ hasText: name });
const selected = (page: Page) => page.locator('.react-flow__node.selected');
const commandBar = (page: Page) => page.getByRole('dialog', { name: 'Command bar' });
/** A connection's label on the canvas, by its text: what a right-click on the connection lands on. */
const edgeLabel = (page: Page, text: string) => page.locator('.react-flow__edge-text').filter({ hasText: new RegExp(`^${text}$`) });

async function open(page: Page, source = SOURCE) {
  await mockClipboard(page);
  await page.goto(`app/#code=${lz.compressToEncodedURIComponent(source)}`);
  await waitForCanvas(page, 3);
  await layoutSettled(page);
}

/** A point on the empty canvas, clear of the nodes, the top bar and the controls. */
async function emptySpot(page: Page): Promise<{ x: number; y: number }> {
  const spot = await page.locator('.react-flow__pane:visible').first().evaluate((pane) => {
    const box = pane.getBoundingClientRect();
    for (let fy = 0.9; fy >= 0.3; fy -= 0.1)
      for (let fx = 0.9; fx >= 0.1; fx -= 0.1) {
        const x = box.left + box.width * fx;
        const y = box.top + box.height * fy;
        if (document.elementFromPoint(x, y) === pane) return { x, y };
      }
    return null;
  });
  if (!spot) throw new Error('no empty spot on the canvas');
  return spot;
}

/** Whether the canvas has the keys: A opens the command bar (then closed again). */
async function expectCanvasKeys(page: Page) {
  await page.keyboard.press('a');
  await expect(commandBar(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(commandBar(page)).toHaveCount(0);
}

test.describe('the canvas keeps its keys', () => {
  test('after a switch back to Visual, by the button or Ctrl/Cmd+\\', async ({ page }) => {
    await open(page);
    const modes = page.getByRole('radiogroup', { name: 'Editor mode' });
    await modes.getByRole('radio', { name: /Code/ }).click();
    await modes.getByRole('radio', { name: /Visual/ }).click();
    await expectCanvasKeys(page);
    await page.keyboard.press('ControlOrMeta+\\');
    await expect(modes.getByRole('radio', { name: /Code/ })).toBeChecked();
    await page.keyboard.press('ControlOrMeta+\\');
    await expect(modes.getByRole('radio', { name: /Visual/ })).toBeChecked();
    await expectCanvasKeys(page);
  });

  test('keys the canvas has no use for never reach the hidden code editor', async ({ page }) => {
    await open(page);
    await setMode(page, 'code');
    await codeEditor(page).click();
    await page.keyboard.press('ControlOrMeta+End');
    const before = await editorText(page);
    await setMode(page, 'visual');
    await page.locator('.react-flow__pane').click({ position: { x: 30, y: 300 } });
    await page.keyboard.press('x');
    await page.keyboard.press('q');
    // Nothing pinned: laying out again has nothing to do, and must not type an "r" either.
    await page.keyboard.press('r');
    await layoutSettled(page);
    expect(await editorText(page)).toBe(before);
    await expect(canvasNodes(page)).toHaveCount(3);
  });

  test('the top bar takes the pointer only on its buttons, not across the canvas', async ({ page }) => {
    await open(page);
    // A point in the bar's row, past its buttons (and before any tools on its right).
    const hit = await page.locator('[data-canvas-topbar]:visible').first().evaluate((bar) => {
      const box = bar.getBoundingClientRect();
      const left = bar.firstElementChild!.getBoundingClientRect();
      const right = bar.querySelector('[data-topbar-right]')?.getBoundingClientRect().left ?? box.right;
      const at = document.elementFromPoint((left.right + right) / 2, left.top + left.height / 2);
      return !!at?.closest('[data-canvas-topbar]');
    });
    expect(hit).toBe(false);
  });

  test('Escape clears the selection and the canvas keys still work', async ({ page }) => {
    await open(page);
    await node(page, 'Orders API').click();
    await expect(selected(page)).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(selected(page)).toHaveCount(0);
    await expectCanvasKeys(page);
  });
});

test.describe('Escape on the canvas', () => {
  test('clears the selection first, then leaves zen mode', async ({ page }) => {
    await open(page);
    await page.keyboard.press('ControlOrMeta+Period');
    await expect(page.getByRole('status').filter({ hasText: 'Zen mode on' })).toBeAttached();
    await node(page, 'Orders API').click();
    await page.keyboard.press('Escape');
    await expect(selected(page)).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: 'Zen mode off' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('status').filter({ hasText: 'Zen mode off' })).toBeAttached();
  });
  test('zen from its button: Escape clears the selection, then leaves zen, and the diagram is fitted again', async ({ page }) => {
    await open(page);
    await node(page, 'Orders API').click();
    await page.getByRole('button', { name: 'Zen mode' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Zen mode on' })).toBeAttached();
    await page.keyboard.press('Escape');
    await expect(selected(page)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('status').filter({ hasText: 'Zen mode off' })).toBeAttached();
    // Every component in the pane again.
    const pane = (await page.locator('.react-flow').first().boundingBox())!;
    await expect
      .poll(() => canvasNodes(page).evaluateAll((nodes, p) => nodes.filter((n) => { const b = n.getBoundingClientRect(); return b.top < p.y || b.bottom > p.y + p.height || b.left < p.x || b.right > p.x + p.width; }).length, pane))
      .toBe(0);
    await page.keyboard.press('a');
    await expect(page.getByRole('dialog', { name: 'Command bar' })).toBeVisible();
  });

  test('two quick Escapes clear the selection and leave zen mode', async ({ page }) => {
    await open(page);
    await page.keyboard.press('ControlOrMeta+Period');
    await expect(page.getByRole('status').filter({ hasText: 'Zen mode on' })).toBeAttached();
    await node(page, 'Orders API').click();
    // The second comes before anything waiting for a later task: as fast as a key can follow another.
    await page.evaluate(async () => {
      const escape = () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      escape();
      await Promise.resolve();
      escape();
    });
    await expect(selected(page)).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: 'Zen mode off' })).toBeAttached();
  });
});

test.describe('selecting several', () => {
  test('Shift-click adds to the selection; Delete removes them all, and one undo brings them back', async ({ page }) => {
    await open(page);
    await node(page, 'Orders API').click();
    await node(page, 'Orders').filter({ hasNotText: 'API' }).click({ modifiers: ['Shift'] });
    await expect(selected(page)).toHaveCount(2);
    await page.keyboard.press('Delete');
    await expect(canvasNodes(page)).toHaveCount(1);
    await expect(page.getByRole('status').filter({ hasText: /^Deleted 2 components; (⌘|Ctrl)\+Z undoes\.$/ })).toBeVisible();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(canvasNodes(page)).toHaveCount(3);
  });

  test('a notice with an Undo stays long enough to reach it', async ({ page }) => {
    await open(page);
    const notice = page.getByRole('status').filter({ hasText: /^Deleted “Shop”/ });
    await node(page, 'Shop').click();
    await page.keyboard.press('Delete');
    await expect(notice).toBeVisible();
    await page.waitForTimeout(6000);
    await expect(notice).toBeVisible();
  });

  test('deleting a pinned component, and its undo, leave the view where it was', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await open(page);
    const box = (await node(page, 'Shop').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 160, box.y + box.height / 2 + 40, { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => editorText(page)).toMatch(/"Shop" \[Browser\] pos /);
    await page.getByRole('button', { name: 'Fit View' }).click();
    await page.waitForTimeout(600);
    await node(page, 'Shop').click();
    await page.waitForTimeout(600);
    const view = () => page.locator('.react-flow__viewport').evaluate((el) => new DOMMatrix(getComputedStyle(el).transform));
    // The same zoom, and at most the nudge that keeps the diagram clear of the selection bar as it goes.
    const same = (a: DOMMatrix, b: DOMMatrix) => a.a === b.a && Math.abs(a.e - b.e) <= 30 && Math.abs(a.f - b.f) <= 30;
    const before = await view();
    await page.keyboard.press('Delete');
    await expect(canvasNodes(page)).toHaveCount(2);
    await page.waitForTimeout(800);
    expect(same(await view(), before), `${await view()} vs ${before}`).toBe(true);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(canvasNodes(page)).toHaveCount(3);
    await page.waitForTimeout(800);
    expect(same(await view(), before), `${await view()} vs ${before}`).toBe(true);
  });

  test('deleting the last pinned component of the starter diagram, and its undo, keep the zoom', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto('app/');
    await page.evaluate(() => localStorage.setItem('proschi.editor.mode', 'visual'));
    await page.reload();
    await layoutSettled(page);
    const start = await canvasNodes(page).count();
    await page.locator('.react-flow__pane').click({ position: { x: 40, y: 400 } });
    await page.keyboard.press('a');
    await page.keyboard.type('queue');
    await page.keyboard.press('Enter');
    await page.locator('.pc-node__name-field').press('Escape');
    await expect(canvasNodes(page)).toHaveCount(start + 1);
    await layoutSettled(page);
    const added = canvasNodes(page).last();
    const box = (await added.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 60, { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => editorText(page)).toMatch(/ pos -?\d+,-?\d+/);
    const zoom = () => page.locator('.react-flow__viewport').evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
    await added.click();
    await page.waitForTimeout(600);
    await page.getByRole('button', { name: 'Fit View' }).click();
    await page.waitForTimeout(600);
    const before = await zoom();
    await page.keyboard.press('Delete');
    await expect(canvasNodes(page)).toHaveCount(start);
    await page.waitForTimeout(800);
    expect(await zoom()).toBe(before);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(canvasNodes(page)).toHaveCount(start + 1);
    await page.waitForTimeout(800);
    expect(await zoom()).toBe(before);
  });

  test('after a delete that kept the view, a resize fits the diagram again', async ({ page }) => {
    await open(page);
    await node(page, 'Shop').click();
    await page.keyboard.press('Delete');
    await expect(canvasNodes(page)).toHaveCount(2);
    await page.waitForTimeout(800);
    const view = () => page.locator('.react-flow__viewport').evaluate((el) => getComputedStyle(el).transform);
    const kept = await view();
    await page.setViewportSize({ width: 1100, height: 700 });
    await expect.poll(view, { timeout: 3000 }).not.toBe(kept);
  });

  test('the delete notice goes once Ctrl/Cmd+Z undoes the delete', async ({ page }) => {
    await open(page);
    const notice = page.getByRole('status').filter({ hasText: /^Deleted “Shop”/ });
    await node(page, 'Shop').click();
    await page.keyboard.press('Delete');
    await expect(notice).toBeVisible();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(canvasNodes(page)).toHaveCount(3);
    await expect(notice).toHaveCount(0, { timeout: 1000 });
  });

  test('the selection bar shows what several selected are in full', async ({ page }) => {
    await open(page);
    await node(page, 'Shop').click();
    await page.keyboard.press('ControlOrMeta+a');
    await edgeLabel(page, 'HTTP').click({ modifiers: ['Shift'] });
    await edgeLabel(page, 'SQL').click({ modifiers: ['Shift'] });
    const label = page.getByRole('toolbar', { name: 'Selection' }).locator('span').first();
    await expect(label).toHaveText(/^3 components, 2 connections$/);
    expect(await label.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  });

  test('the same notice said again shows its full time again', async ({ page }) => {
    await open(page);
    const notice = page.getByRole('status').filter({ hasText: /^Deleted “Shop”/ });
    await node(page, 'Shop').click();
    await page.keyboard.press('Delete');
    await expect(notice).toBeVisible();
    await page.waitForTimeout(2500);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(canvasNodes(page)).toHaveCount(3);
    await node(page, 'Shop').click();
    await page.keyboard.press('Delete');
    await page.waitForTimeout(2000);
    await expect(notice).toBeVisible();
  });

  test('after the command bar, the first Shift-click adds to the selection', async ({ page }) => {
    await open(page);
    await node(page, 'Shop').click();
    await page.keyboard.press('a');
    await expect(page.getByRole('dialog', { name: 'Command bar' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Command bar' })).toHaveCount(0);
    await node(page, 'Shop').click();
    await node(page, 'Orders API').click({ modifiers: ['Shift'] });
    await expect(selected(page)).toHaveCount(2);
  });

  test('a plain click on one of several selected selects only it; dragging one moves them all', async ({ page }) => {
    await open(page);
    await node(page, 'Shop').click();
    await node(page, 'Orders API').click({ modifiers: ['Shift'] });
    await expect(selected(page)).toHaveCount(2);
    // Dragging one keeps the others with it.
    const box = (await node(page, 'Shop').boundingBox())!;
    await page.mouse.move(box.x + 30, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 90, box.y + box.height / 2 + 30, { steps: 8 });
    await page.mouse.up();
    await expect(selected(page)).toHaveCount(2);
    await node(page, 'Shop').click();
    await expect(selected(page)).toHaveCount(1);
    await expect(selected(page)).toContainText('Shop');
  });

  test('Ctrl/Cmd+Z in a settings field just written undoes the diagram, and the field follows', async ({ page }) => {
    await open(page);
    await node(page, 'Shop').click();
    await page.getByRole('tab', { name: 'Selection' }).click();
    const owner = page.getByRole('textbox', { name: 'Owner team' });
    await owner.fill('cache-team');
    await owner.press('Enter');
    await expect.poll(() => editorText(page)).toContain('@cache-team');
    // Once the diagram has the new team (a moment after the code), the field is as written.
    await expect(owner).toHaveAttribute('data-unedited', 'true');
    await owner.press('ControlOrMeta+z');
    await expect.poll(() => editorText(page)).not.toContain('@cache-team');
    await expect(owner).toHaveValue('');
  });

  test('Ctrl/Cmd+Z from a settings field that closes it leaves the canvas the keys', async ({ page }) => {
    await open(page);
    const count = await canvasNodes(page).count();
    await node(page, 'Orders API').click();
    await page.keyboard.press('Escape');
    await page.keyboard.press('a');
    await page.keyboard.type('kafka');
    await page.keyboard.press('Enter');
    await expect(canvasNodes(page)).toHaveCount(count + 1);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await node(page, 'Shop').click();
    await page.getByRole('tab', { name: 'Selection' }).click();
    const owner = page.getByRole('textbox', { name: 'Owner team' });
    await owner.click();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(canvasNodes(page)).toHaveCount(count);
    await page.keyboard.press('a');
    await expect(page.getByRole('dialog', { name: 'Command bar' })).toBeVisible();
  });

  test('a new diagram gives the canvas the keys', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'File' }).click();
    await page.getByRole('menuitem', { name: 'New diagram' }).click();
    await expect(canvasNodes(page)).toHaveCount(0);
    await page.keyboard.press('a');
    await expect(page.getByRole('dialog', { name: 'Command bar' })).toBeVisible();
  });

  test('a new diagram opens on its starter, even when the last was left in Flows', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Flows', exact: true }).click();
    await expect(page.getByTestId('flows-view')).toBeVisible();
    await page.getByRole('button', { name: 'File' }).click();
    await page.getByRole('menuitem', { name: 'New diagram' }).click();
    await expect(page.getByTestId('flows-view')).toHaveCount(0);
    await page.keyboard.press('a');
    await expect(page.getByRole('dialog', { name: 'Command bar' })).toBeVisible();
  });

  test('Flows stays the view to come back to when the code is emptied for a moment', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Flows', exact: true }).click();
    await expect(page.getByTestId('flows-view')).toBeVisible();
    await setMode(page, 'code');
    const text = await editorText(page);
    const editor = codeEditor(page);
    await editor.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Delete');
    await page.waitForTimeout(800);
    await page.keyboard.insertText(text);
    await expect.poll(() => editorText(page)).toBe(text);
    await setMode(page, 'visual');
    await expect(page.getByTestId('flows-view')).toBeVisible();
  });

  test('Escape in a settings field puts back what was typed, then gives the canvas the keys', async ({ page }) => {
    await open(page);
    await node(page, 'Shop').click();
    await page.getByRole('tab', { name: 'Selection' }).click();
    const owner = page.getByRole('textbox', { name: 'Owner team' });
    await owner.fill('half');
    await owner.press('Escape');
    await expect(owner).toHaveValue('');
    await expect(owner).toBeFocused();
    await owner.press('Escape');
    await expect(owner).not.toBeFocused();
    await page.keyboard.press('a');
    await expect(page.getByRole('dialog', { name: 'Command bar' })).toBeVisible();
  });

  test('undo and redo select again what was selected at that point', async ({ page }) => {
    await open(page);
    await node(page, 'Shop').click();
    await node(page, 'Orders API').click({ modifiers: ['Shift'] });
    await page.keyboard.press('ControlOrMeta+d');
    await expect(canvasNodes(page)).toHaveCount(5);
    await expect(selected(page)).toHaveCount(2);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(canvasNodes(page)).toHaveCount(3);
    // The originals, selected before the duplicate.
    await expect(selected(page)).toHaveCount(2);
    await expect(selected(page).filter({ hasText: 'Shop' })).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(canvasNodes(page)).toHaveCount(5);
    await expect(selected(page)).toHaveCount(2);
    await page.keyboard.press('Delete');
    await expect(canvasNodes(page)).toHaveCount(3);
  });

  test('undo selects again after an edit that kept the selection (a drag that pins)', async ({ page }) => {
    await open(page);
    const shop = node(page, 'Shop');
    await shop.click();
    const box = (await shop.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 - 120, box.y + box.height / 2 + 10, { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => editorText(page)).toMatch(/"Shop" \[Browser\] pos /);
    await expect(selected(page)).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+d');
    await expect(canvasNodes(page)).toHaveCount(4);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(canvasNodes(page)).toHaveCount(3);
    await expect(selected(page)).toHaveCount(1);
    await expect(selected(page)).toContainText('Shop');
  });

  test('undo selects again the components and the connection that were selected', async ({ page }) => {
    await open(page);
    await node(page, 'Shop').click();
    await node(page, 'Orders API').click({ modifiers: ['Shift'] });
    await edgeLabel(page, 'HTTP').click({ modifiers: ['Shift'] });
    await expect(page.locator('.react-flow__edge.selected')).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+d');
    await expect(canvasNodes(page)).toHaveCount(5);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(canvasNodes(page)).toHaveCount(3);
    await expect(selected(page)).toHaveCount(2);
    await expect(page.locator('.react-flow__edge.selected')).toHaveCount(1);
  });

  test('after a box selection, one found with / is selected alone, without the group’s frame', async ({ page }) => {
    await open(page);
    await layoutSettled(page);
    const boxes = await Promise.all((await canvasNodes(page).all()).map(async (n) => (await n.boundingBox())!));
    await page.keyboard.down('Shift');
    await page.mouse.move(Math.min(...boxes.map((b) => b.x)) - 16, Math.min(...boxes.map((b) => b.y)) - 16);
    await page.mouse.down();
    await page.mouse.move(Math.max(...boxes.map((b) => b.x + b.width)) + 16, Math.max(...boxes.map((b) => b.y + b.height)) + 16, { steps: 10 });
    await page.mouse.up();
    await page.keyboard.up('Shift');
    await expect(selected(page)).toHaveCount(3);
    await expect(page.locator('.react-flow__nodesselection-rect')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('/');
    await page.keyboard.type('Orders API');
    await page.keyboard.press('Enter');
    await expect(selected(page)).toHaveCount(1);
    await expect(page.locator('.react-flow__nodesselection-rect')).toHaveCount(0);
    await node(page, 'Orders API').click({ button: 'right' });
    await expect(page.getByRole('menu', { name: 'Orders API actions' })).toBeVisible();
  });

  test('a box selection takes only the connections inside the box', async ({ page }) => {
    // Two side by side, each connected only to the store below them, outside the box.
    await mockClipboard(page);
    await page.goto(`app/#code=${lz.compressToEncodedURIComponent('web "Web" [Web App]\nmobile "Mobile" [Mobile App]\napi "Orders API" [REST API]\nweb -> api\nmobile -> api\n')}`);
    await waitForCanvas(page, 3);
    await layoutSettled(page);
    const boxes = [(await node(page, 'Web').boundingBox())!, (await node(page, 'Mobile').boundingBox())!];
    const left = Math.min(...boxes.map((b) => b.x)) - 16;
    const top = Math.min(...boxes.map((b) => b.y)) - 16;
    const right = Math.max(...boxes.map((b) => b.x + b.width)) + 16;
    const bottom = Math.max(...boxes.map((b) => b.y + b.height)) + 16;
    await page.keyboard.down('Shift');
    await page.mouse.move(left, top);
    await page.mouse.down();
    await page.mouse.move(right, bottom, { steps: 10 });
    await page.mouse.up();
    await page.keyboard.up('Shift');
    await expect(selected(page)).toHaveCount(2);
    await expect(page.getByRole('toolbar', { name: 'Selection' })).toContainText('2 components');
    await expect(page.getByRole('toolbar', { name: 'Selection' })).not.toContainText('connection');
    await expect(page.locator('.react-flow__edge.selected')).toHaveCount(0);

    // The keys keep working after the box selection is duplicated (its focused frame goes away).
    await page.keyboard.press('ControlOrMeta+d');
    await expect(canvasNodes(page)).toHaveCount(5);
    await page.keyboard.press('ControlOrMeta+d');
    await expect(canvasNodes(page)).toHaveCount(7);
  });

  test('a new diagram does not open on a Selection tab left open, with nothing selected', async ({ page }) => {
    await open(page);
    await node(page, 'Shop').click();
    const tabs = page.getByRole('tablist', { name: 'Canvas panel' });
    await expect(tabs.getByRole('tab', { name: 'Selection' })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Escape');
    await expect(selected(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'File' }).click();
    await page.getByRole('menuitem', { name: 'New diagram' }).click();
    await expect(canvasNodes(page)).toHaveCount(0);
    await expect(page.getByText('Nothing selected')).toHaveCount(0);
  });

  test('Duplicate in the Selection tab says what it did, in place of the last notice', async ({ page }) => {
    await open(page);
    await node(page, 'Shop').click();
    await node(page, 'Orders API').click({ modifiers: ['Shift'] });
    await page.getByRole('group', { name: 'Selection actions' }).getByRole('button', { name: /Duplicate/ }).click();
    await expect(canvasNodes(page)).toHaveCount(5);
    await expect(page.getByRole('status').filter({ hasText: /^Duplicated 2 components; .*Z undoes\.$/ })).toBeVisible();
  });

  test('a duplicate is told apart by its name', async ({ page }) => {
    await open(page);
    await node(page, 'Orders API').click();
    await page.keyboard.press('ControlOrMeta+d');
    await expect(canvasNodes(page).filter({ hasText: /^Orders API 2/ })).toHaveCount(1);
    await expect.poll(() => editorText(page)).toMatch(/^api2 "Orders API 2" \[REST API\]/m);
  });

  test('a paste says so, in place of the copy’s notice', async ({ page }) => {
    await open(page);
    await node(page, 'Orders API').click();
    await page.keyboard.press('ControlOrMeta+c');
    await expect(page.getByRole('status').filter({ hasText: /^Copied a component/ })).toBeVisible();
    await page.keyboard.press('ControlOrMeta+v');
    await expect(page.getByRole('status').filter({ hasText: /^Pasted a component/ })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: /^Copied/ })).toHaveCount(0);
  });

  test('a selected connection is drawn in the selection colour, its arrowhead too', async ({ page }) => {
    await open(page);
    await edgeLabel(page, 'HTTP').click();
    const edge = page.locator('.react-flow__edge.selected');
    await expect(edge).toHaveCount(1);
    const pink = await page.evaluate(() => `rgb(${getComputedStyle(document.documentElement).getPropertyValue('--c-pink').trim().split(/\s+/).join(', ')})`);
    await expect.poll(() => edge.locator('.react-flow__edge-path').evaluate((p) => getComputedStyle(p).stroke)).toBe(pink);
    await expect.poll(() => edge.locator('.pc-edge-head').evaluate((p) => getComputedStyle(p).fill)).toBe(pink);
  });

  test('a connection a use case goes along stays through a delete, with the components at its ends', async ({ page }) => {
    await open(page, `${SOURCE}usecase "Buy" {\n  client -> api\n}\n`);
    await node(page, 'Shop').click();
    await node(page, 'Orders API').click({ modifiers: ['Shift'] });
    await edgeLabel(page, 'HTTP').click({ modifiers: ['Shift'] });
    await page.keyboard.press('Delete');
    // Nothing could go: the notice says why.
    await expect(page.getByRole('status').filter({ hasText: /Used in the use case “Buy”/ })).toBeVisible();
    await expect.poll(() => editorText(page)).toMatch(/^client -> api : HTTP$/m);
  });

  test('Delete removes what it can and says what a use case keeps', async ({ page }) => {
    await open(page, `${SOURCE}cache "Cache" [Redis]\nusecase "Buy" {\n  client -> api\n}\n`);
    await expect(canvasNodes(page)).toHaveCount(4);
    await node(page, 'Orders API').click();
    await node(page, 'Cache').click({ modifiers: ['Shift'] });
    await page.keyboard.press('Delete');
    await expect(canvasNodes(page)).toHaveCount(3);
    await expect(node(page, 'Orders API')).toHaveCount(1);
    await expect(page.getByRole('status').filter({ hasText: 'Deleted the rest; “Orders API” stays.' })).toBeVisible();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(canvasNodes(page)).toHaveCount(4);
  });

  test('Ctrl/Cmd+A selects every component', async ({ page }) => {
    await open(page);
    await node(page, 'Shop').click();
    await page.keyboard.press('ControlOrMeta+a');
    await expect(selected(page)).toHaveCount(3);
  });
});

test.describe('the right-click menu', () => {
  test('works from the keyboard and gives the canvas its keys back', async ({ page }) => {
    await open(page);
    await node(page, 'Orders API').click({ button: 'right' });
    const menu = page.getByRole('menu', { name: 'Orders API actions' });
    const items = menu.getByRole('menuitem');
    await expect(items.first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(items.nth(1)).toBeFocused();
    await page.keyboard.press('End');
    await expect(items.last()).toHaveText(/Delete/);
    await expect(items.last()).toBeFocused();
    await page.keyboard.press('Home');
    await expect(items.first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expectCanvasKeys(page);
  });

  test('a click on the empty canvas closes it and keeps the selection', async ({ page }) => {
    await open(page);
    await node(page, 'Orders API').click({ button: 'right' });
    await expect(page.getByRole('menu', { name: 'Orders API actions' })).toBeVisible();
    const at = await emptySpot(page);
    await page.mouse.click(at.x, at.y);
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(selected(page)).toHaveCount(1);
    // A second click clears it, as always.
    await page.mouse.click(at.x, at.y);
    await expect(selected(page)).toHaveCount(0);
  });

  test('Shift+F10 opens the selection’s menu, or the canvas’s with nothing selected', async ({ page }) => {
    await open(page);
    await node(page, 'Orders API').click();
    await page.keyboard.press('Shift+F10');
    await expect(page.getByRole('menu', { name: 'Orders API actions' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Shift+F10');
    await expect(page.getByRole('menu', { name: 'Canvas actions' })).toBeVisible();
  });

  test('a component’s menu shows its keys, adds a replica and changes its type', async ({ page }) => {
    await open(page);
    await node(page, 'Orders API').click({ button: 'right' });
    const menu = page.getByRole('menu', { name: 'Orders API actions' });
    for (const [item, key] of [['Rename', 'F2'], ['Change type…', 'T'], ['Add connected component…', 'C'], ['Copy', /C$/], ['Add a replica', '+']] as const) {
      await expect(menu.getByRole('menuitem', { name: item, exact: false })).toContainText(key);
    }
    await menu.getByRole('menuitem', { name: /Add a replica/ }).click();
    await expect.poll(() => editorText(page)).toMatch(/^api "Orders API" \[REST API\] x2$/m);
    await node(page, 'Orders API').click({ button: 'right' });
    await menu.getByRole('menuitem', { name: /Change type/ }).click();
    await expect(page.getByRole('group', { name: 'Change type' })).toBeVisible();
    // On the type it has.
    await expect(page.getByRole('group', { name: 'Change type' }).getByRole('option', { selected: true })).toContainText('REST API');
  });

  test('a connection’s menu reverses it, labels it, and puts a component in its middle', async ({ page }) => {
    await open(page);
    await edgeLabel(page, 'SQL').click({ button: 'right' });
    const menu = page.getByRole('menu', { name: 'Orders API → Orders actions' });
    await menu.getByRole('menuitem', { name: 'Reverse direction' }).click();
    await expect.poll(() => editorText(page)).toMatch(/^db -> api : SQL$/m);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => editorText(page)).toMatch(/^api -> db : SQL$/m);

    await layoutSettled(page);
    await edgeLabel(page, 'SQL').click({ button: 'right' });
    await menu.getByRole('menuitem', { name: 'Edit label…' }).click();
    await page.locator('.ps-dialog input').fill('JDBC');
    await answerDialog(page, 'Save');
    await expect.poll(() => editorText(page)).toMatch(/^api -> db : JDBC$/m);

    await layoutSettled(page);
    await edgeLabel(page, 'JDBC').click({ button: 'right' });
    await menu.getByRole('menuitem', { name: 'Insert component between…' }).click();
    const picker = page.getByRole('dialog', { name: 'Insert between Orders API and Orders' });
    await expect(picker).toBeVisible();
    await page.keyboard.type('redis');
    await page.keyboard.press('Enter');
    await page.locator('.pc-node__name-field').press('Escape');
    await expect.poll(() => editorText(page)).toMatch(/^api -> redis : RESP$/m);
    expect(await editorText(page)).toMatch(/^redis -> db : JDBC$/m);
  });

  test('the empty canvas’s menu adds a component where it was opened, and pastes', async ({ page }) => {
    await open(page);
    const at = await emptySpot(page);
    await page.mouse.click(at.x, at.y, { button: 'right' });
    const menu = page.getByRole('menu', { name: 'Canvas actions' });
    await expect(menu.getByRole('menuitem')).toHaveText([/Add component here/, /Select all/, /Find a component/, /Fit to screen/]);
    await menu.getByRole('menuitem', { name: /Add component here/ }).click();
    await expect(page.getByRole('dialog', { name: 'Add a component here' })).toBeVisible();
    await page.keyboard.type('redis');
    await page.keyboard.press('Enter');
    await page.locator('.pc-node__name-field').press('Escape');
    // Placed where the menu was opened: pinned there.
    await expect.poll(() => editorText(page)).toMatch(/^redis "Redis" \[Redis\] pos -?\d+,-?\d+$/m);

    await layoutSettled(page);
    await node(page, 'Shop').click();
    await page.keyboard.press('ControlOrMeta+c');
    const spot = await emptySpot(page);
    await page.mouse.click(spot.x, spot.y, { button: 'right' });
    await menu.getByRole('menuitem', { name: /Paste/ }).click();
    await expect(canvasNodes(page)).toHaveCount(5);
  });

  test('the Selection tab and the bar name several selected, and act on them all', async ({ page }) => {
    await open(page);
    await node(page, 'Shop').click();
    await node(page, 'Orders API').click({ modifiers: ['Shift'] });
    await edgeLabel(page, 'HTTP').click({ modifiers: ['Shift'] });
    const panel = page.getByRole('group', { name: 'Selection actions' });
    await expect(page.getByText('2 components, 1 connection selected')).toBeVisible();
    await expect(panel.getByRole('button')).toHaveText([/Copy/, /Duplicate/, /Connect all to/, /Delete/]);
    await panel.getByRole('button', { name: /Duplicate/ }).click();
    await expect(canvasNodes(page)).toHaveCount(5);
    await expect(page.getByRole('toolbar', { name: 'Selection' })).toContainText('2 components');
  });

  test('several selected share one menu: Delete removes them all', async ({ page }) => {
    await open(page);
    await node(page, 'Shop').click();
    await node(page, 'Orders API').click({ modifiers: ['Shift'] });
    await node(page, 'Orders API').click({ button: 'right' });
    const menu = page.getByRole('menu', { name: '2 components actions' });
    await expect(menu.getByRole('menuitem')).toHaveText([/Copy/, /Duplicate/, /Connect all to/, /Delete/]);
    await menu.getByRole('menuitem', { name: /Delete/ }).click();
    await expect(canvasNodes(page)).toHaveCount(1);
  });
});

test.describe('the command bar', () => {
  test('A then Enter, with nothing typed, does nothing; an arrow picks an action', async ({ page }) => {
    await open(page);
    const before = await editorText(page);
    const at = await emptySpot(page);
    await page.mouse.click(at.x, at.y);
    await page.keyboard.press('a');
    await expect(commandBar(page)).toBeVisible();
    await expect(commandBar(page).getByRole('option', { selected: true })).toHaveCount(0);
    await page.keyboard.press('Enter');
    await expect(commandBar(page)).toBeVisible();
    expect(await editorText(page)).toBe(before);
    await page.keyboard.press('ArrowDown');
    await expect(commandBar(page).getByRole('option', { selected: true })).toHaveCount(1);
  });
});

test.describe('the menu keys', () => {
  test('Space runs the item in focus', async ({ page }) => {
    await open(page);
    await node(page, 'Orders API').click({ button: 'right' });
    const menu = page.getByRole('menu', { name: 'Orders API actions' });
    await menu.getByRole('menuitem', { name: /Add a replica/ }).focus();
    await page.keyboard.press(' ');
    await expect(menu).toHaveCount(0);
    await expect.poll(() => editorText(page)).toMatch(/^api "Orders API" \[REST API\] x2$/m);
  });
});

test.describe('the practice canvas', () => {
  test('deleting the problem’s component with one of the design’s own deletes the own one, and says the other stays', async ({ page }) => {
    await page.goto('practice/#/url-shortener');
    await waitForCanvas(page, 2);
    await layoutSettled(page);
    await page.locator('.react-flow__pane').dispatchEvent('click');
    await addFromPalette(page, 'redis', 'Redis');
    await layoutSettled(page);
    await node(page, 'Visitor').click();
    await node(page, 'Redis').click({ modifiers: ['Shift'] });
    await page.keyboard.press('Delete');
    const notice = page.locator('p[role="status"]');
    await expect(notice).toHaveText('Deleted; one item that comes with the problem stays.');
    await expect(node(page, 'Redis')).toHaveCount(0);
    await expect(node(page, 'Visitor')).toHaveCount(1);
  });

  test('selects several with Shift-click and has the empty canvas’s menu', async ({ page }) => {
    await page.goto('practice/#/url-shortener');
    await waitForCanvas(page, 2);
    await layoutSettled(page);
    const nodes = canvasNodes(page);
    await nodes.nth(0).click();
    await nodes.nth(1).click({ modifiers: ['Shift'] });
    await expect(selected(page)).toHaveCount(2);
    await page.keyboard.press('Escape');
    await expect(selected(page)).toHaveCount(0);
    const at = await emptySpot(page);
    await page.mouse.click(at.x, at.y, { button: 'right' });
    await expect(page.getByRole('menu', { name: 'Canvas actions' }).getByRole('menuitem', { name: /Add component here/ })).toBeVisible();
  });
});

test.describe('first-time hints', () => {
  test('the menu tip shows once: seen for a moment, it does not come back with the next selection', async ({ page }) => {
    await open(page);
    const hint = page.getByRole('note').filter({ hasText: 'Right-click for more' });
    await node(page, 'Orders API').click();
    await expect(hint).toBeVisible();
    await page.waitForTimeout(2500);
    await page.keyboard.press('Escape');
    await expect(hint).toHaveCount(0);
    await node(page, 'Shop').click();
    await expect(page.getByRole('region', { name: 'Shop settings' })).toBeVisible();
    await expect(hint).toHaveCount(0);
  });

  test('selecting a component says where the rest of its actions are, until a right-click menu is opened', async ({ page }) => {
    await open(page);
    const hint = page.getByRole('note').filter({ hasText: 'Right-click for more' });
    await expect(hint).toHaveCount(0);
    await node(page, 'Orders API').click();
    await expect(hint).toBeVisible();
    await node(page, 'Orders API').click({ button: 'right' });
    await expect(hint).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.reload();
    await waitForCanvas(page, 3);
    await node(page, 'Orders API').click();
    await expect(page.getByRole('region', { name: 'Orders API settings' })).toBeVisible();
    await expect(hint).toHaveCount(0);
  });
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true });

  /** Holds a finger still at a point for `ms`, as a long press does. */
  async function longPress(page: Page, x: number, y: number, ms = 700) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await page.waitForTimeout(ms);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }

  test('a long press opens the menu of a component, and of the empty canvas', async ({ page }) => {
    await open(page);
    const box = (await node(page, 'Orders API').boundingBox())!;
    await longPress(page, box.x + box.width / 2, box.y + box.height / 2);
    const menu = page.getByRole('menu', { name: 'Orders API actions' });
    await expect(menu).toBeVisible();
    await expect(page.getByRole('menu')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);

    const at = await emptySpot(page);
    await longPress(page, at.x, at.y);
    await expect(page.getByRole('menu', { name: 'Canvas actions' })).toBeVisible();
  });

  test('the menu has finger-sized rows and leaves out the keyboard shortcuts', async ({ page }) => {
    await open(page);
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
    const box = (await node(page, 'Orders API').boundingBox())!;
    await longPress(page, box.x + box.width / 2, box.y + box.height / 2);
    const menu = page.getByRole('menu', { name: 'Orders API actions' });
    await expect(menu).toBeVisible();
    await expect(menu.locator('kbd:visible')).toHaveCount(0);
    const heights = await menu.getByRole('menuitem').evaluateAll((items) => items.map((i) => i.getBoundingClientRect().height));
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
  });

  test('a short tap only selects', async ({ page }) => {
    await open(page);
    const box = (await node(page, 'Orders API').boundingBox())!;
    await longPress(page, box.x + box.width / 2, box.y + box.height / 2, 100);
    await expect(page.getByRole('menu')).toHaveCount(0);
  });
});
