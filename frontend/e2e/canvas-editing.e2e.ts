import type { Page } from '@playwright/test';
import { appendCode, canvasNodes, codeEditor, editorText, expect, multiSelectClick, multiSelectSetup, setMode, test, waitForCanvas } from './fixtures';

// The canvas edits in Visual mode; each diagram's code is typed in Code mode first (newDiagram).
test.use({ mode: 'visual' });

/**
 * The canvas's editing basics: copy, paste and duplicate, moving a
 * connection's end, the right-click menu, finding a node, the minimap and the
 * shortcut sheet. Every edit lands in the code, which stays the source of truth.
 */

async function newDiagram(page: Page, code: string, nodes: number) {
  await page.goto('app/');
  await waitForCanvas(page, 1);
  await page.getByRole('button', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'New diagram' }).click();
  await expect(canvasNodes(page)).toHaveCount(0);
  await setMode(page, 'code');
  await appendCode(page, code);
  await setMode(page, 'visual');
  await waitForCanvas(page, nodes);
  await layoutSettled(page);
}

const node = (page: Page, name: string) => canvasNodes(page).filter({ hasText: name });

/** Waits until the canvas stops moving nodes around (layout runs after every edit). */
async function layoutSettled(page: Page) {
  await expect(page.locator('[data-layout-busy]')).toHaveCount(0);
  let last = '';
  await expect
    .poll(async () => {
      const now = JSON.stringify(await canvasNodes(page).evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON())));
      const same = now === last;
      last = now;
      return same;
    }, { intervals: [250] })
    .toBe(true);
}

/** Clicks an empty spot of the canvas, which puts the focus there. */
async function focusCanvas(page: Page) {
  await page.locator('.react-flow__pane').click({ position: { x: 30, y: 200 } });
}

const PINNED = 'title "Shop"\napi "API" [REST API] pos 0,0\ndb "Orders DB" [PostgreSQL] pos 0,220\ncache "Cache" [Redis] pos 300,0\napi -> db : reads\napi -> cache\n';

test.describe('canvas editing, copy and paste', () => {
  // Cmd+click on a Mac host, Ctrl+click elsewhere (see multiSelectSetup).
  const { userAgent } = multiSelectSetup();
  test.use(userAgent ? { userAgent } : {});

  test('the multi-select key follows the host: Cmd on a Mac, Ctrl elsewhere', () => {
    expect(multiSelectSetup('linux')).toEqual({ modifier: 'Control' });
    expect(multiSelectSetup('win32')).toEqual({ modifier: 'Control' });
    expect(multiSelectSetup('darwin')).toMatchObject({ modifier: 'Meta', userAgent: expect.stringContaining('Macintosh') });
  });

  test('Ctrl+C and Ctrl+V copy the selected components with the connections between them, renamed and moved', async ({ page }) => {
    await newDiagram(page, PINNED, 3);
    await node(page, 'API').click();
    await multiSelectClick(node(page, 'Orders DB'));
    await expect(page.getByRole('toolbar', { name: 'Selection' })).toContainText('2 components');
    await page.keyboard.press('ControlOrMeta+c');
    await expect(page.getByRole('status').filter({ hasText: 'Copied 2 components' })).toBeVisible();
    await page.keyboard.press('ControlOrMeta+v');
    await expect.poll(() => editorText(page)).toMatch(/^api2 "API 2" \[REST API\] pos -?\d+,-?\d+\ndb2 "Orders DB 2" \[PostgreSQL\] pos -?\d+,-?\d+\napi2 -> db2 : reads\n/m);
    await expect(canvasNodes(page)).toHaveCount(5);
    // The copies keep their places to each other, beside the originals rather than on them.
    const pos = (id: string, text: string) => text.match(new RegExp(`^${id} .* pos (-?\\d+),(-?\\d+)$`, 'm'))!.slice(1).map(Number);
    const pasted = await editorText(page);
    const [ax, ay] = pos('api2', pasted);
    const [dx, dy] = pos('db2', pasted);
    expect([dx - ax, dy - ay]).toEqual([0, 220]);
    expect(ax >= 240 || ay >= 280 || ax <= -240 || ay <= -60).toBe(true);
    // Only the connection between the copied components came along.
    expect(await editorText(page)).not.toContain('api2 -> cache');

    // A second paste lands somewhere else again; one Ctrl+Z takes a whole paste back.
    await page.keyboard.press('ControlOrMeta+v');
    await expect.poll(() => editorText(page)).toMatch(/^api3 "API 3" \[REST API\] pos /m);
    expect(pos('api3', await editorText(page))).not.toEqual([ax, ay]);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => editorText(page)).not.toContain('api3');
    expect(await editorText(page)).toContain('api2 -> db2');
  });
});

test.describe('canvas editing', () => {
  test('Ctrl+D duplicates the selection, but not while typing in the code', async ({ page }) => {
    await newDiagram(page, PINNED, 3);
    await node(page, 'Cache').click();
    await page.keyboard.press('ControlOrMeta+d');
    await expect.poll(() => editorText(page)).toMatch(/^cache2 "Cache 2" \[Redis\] pos (?!300,0$)-?\d+,-?\d+$/m);
    await expect(canvasNodes(page)).toHaveCount(4);
    // The copy is selected: its settings are open.
    await expect(page.getByRole('region', { name: 'Cache 2 settings' })).toBeVisible();
    // In the code editor the same keys are the editor's own.
    const before = await editorText(page);
    await setMode(page, 'code');
    await codeEditor(page).click();
    await page.keyboard.press('ControlOrMeta+d');
    await page.keyboard.press('ControlOrMeta+v');
    await page.keyboard.type('/?');
    expect((await editorText(page)).match(/\[Redis\]/g)).toHaveLength(2);
    expect((await editorText(page)).length).toBeGreaterThan(before.length);
    await expect(page.getByRole('dialog', { name: 'Find a component' })).toHaveCount(0);
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toHaveCount(0);
  });

  test('dragging the end of a connection onto another component moves it in the code', async ({ page }) => {
    await newDiagram(page, 'web [Web App]\napi [REST API]\ncache [Redis]\nweb -> api : calls\n', 3);
    const end = page.locator('.react-flow__edge .react-flow__edgeupdater-target').first();
    const from = (await end.boundingBox())!;
    const to = (await node(page, 'Redis').boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + 6, { steps: 12 });
    await page.mouse.up();
    await expect.poll(() => editorText(page)).toMatch(/^web -> cache : calls$/m);
    expect(await editorText(page)).not.toMatch(/web -> api/);
  });

  test('the right-click menu duplicates, renames, connects, unpins and jumps to the code', async ({ page }) => {
    await newDiagram(page, PINNED, 3);
    const open = async (name: string) => {
      await layoutSettled(page);
      await node(page, name).click({ button: 'right' });
      return page.getByRole('menu', { name: `${name} actions` });
    };

    let menu = await open('Cache');
    for (const item of ['Settings', 'Rename…', /Duplicate/, 'Connect to…', 'Unpin position', 'Jump to code', /Delete/]) {
      await expect(menu.getByRole('menuitem', { name: item })).toBeVisible();
    }
    await menu.getByRole('menuitem', { name: 'Unpin position' }).click();
    await expect.poll(() => editorText(page)).toMatch(/^cache "Cache" \[Redis\]$/m);

    menu = await open('Cache');
    await expect(menu.getByRole('menuitem', { name: 'Unpin position' })).toHaveCount(0);
    await menu.getByRole('menuitem', { name: 'Connect to…' }).click();
    const finder = page.getByRole('dialog', { name: 'Connect Cache to' });
    // Not to itself.
    await expect(finder.getByRole('option')).toHaveCount(2);
    await finder.getByRole('combobox').fill('postgres');
    await finder.getByRole('combobox').press('Enter');
    await expect.poll(() => editorText(page)).toMatch(/^cache -> db : SQL$/m);

    menu = await open('Cache');
    await menu.getByRole('menuitem', { name: 'Rename…' }).click();
    // Named in place on the canvas; `cache` is an id the author typed, so it stays.
    await page.locator('.pc-node__name-field').fill('Sessions');
    await page.locator('.pc-node__name-field').press('Enter');
    await expect.poll(() => editorText(page)).toMatch(/^cache "Sessions" \[Redis\]$/m);

    menu = await open('Sessions');
    await menu.getByRole('menuitem', { name: /Duplicate/ }).click();
    await expect.poll(() => editorText(page)).toMatch(/^cache2 "Sessions 2" \[Redis\]$/m);

    // In Visual mode the code is View code's: it opens on the declaration.
    menu = await open('API');
    await menu.getByRole('menuitem', { name: 'Jump to code' }).click();
    const drawer = page.getByRole('complementary', { name: 'Code, read-only' });
    await expect(drawer.locator('.cm-selectionBackground').first()).toBeAttached();
    await drawer.getByRole('button', { name: 'Close the code' }).click();

    // In Code mode, in the code editor, the menu only looks.
    await setMode(page, 'code');
    menu = await open('API');
    await expect(menu.getByRole('menuitem')).toHaveText(['Jump to code']);
    await menu.getByRole('menuitem', { name: 'Jump to code' }).click();
    await expect(codeEditor(page)).toBeFocused();
    const selected = await page.evaluate(() => window.getSelection()?.toString());
    expect(selected).toContain('api');
  });

  test('/ and Ctrl+F find a component, then fit and select it', async ({ page }) => {
    await newDiagram(page, PINNED, 3);
    await focusCanvas(page);
    await page.keyboard.press('/');
    const finder = page.getByRole('dialog', { name: 'Find a component' });
    await expect(finder.getByRole('option')).toHaveCount(3);
    await finder.getByRole('combobox').fill('psql');
    await expect(finder.getByRole('option')).toHaveText([/Orders DB/]);
    await finder.getByRole('combobox').press('Enter');
    await expect(finder).toBeHidden();
    await expect(page.getByRole('region', { name: 'Orders DB settings' })).toBeVisible();

    await focusCanvas(page);
    await page.keyboard.press('ControlOrMeta+f');
    await expect(finder).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(finder).toBeHidden();
  });

  test('the minimap is toggled from the canvas controls and remembered', async ({ page }) => {
    await newDiagram(page, PINNED, 3);
    const toggle = page.getByRole('button', { name: 'Minimap' });
    await expect(page.locator('.react-flow__minimap')).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.react-flow__minimap')).toBeVisible();
    await page.reload();
    await waitForCanvas(page, 3);
    await expect(page.locator('.react-flow__minimap')).toBeVisible();
    await page.getByRole('button', { name: 'Minimap' }).click();
    await expect(page.locator('.react-flow__minimap')).toHaveCount(0);
  });

  test('? and Help → Keyboard shortcuts open the shortcut sheet', async ({ page }) => {
    await newDiagram(page, PINNED, 3);
    await focusCanvas(page);
    await page.keyboard.press('?');
    const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await expect(sheet).toBeVisible();
    for (const section of ['Canvas', 'Flows', 'Code editor', 'Everywhere']) await expect(sheet.getByRole('region', { name: section })).toBeVisible();
    await expect(sheet.getByText('Duplicate the selection')).toBeVisible();
    await expect(sheet.getByRole('region', { name: 'Flows' })).toContainText('Move the selected step up or down');
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();

    await page.getByRole('button', { name: 'Help' }).click();
    await page.getByRole('menuitem', { name: /Keyboard shortcuts/ }).click();
    await expect(sheet).toBeVisible();
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toBeHidden();
  });
});

test.describe('connecting by drag', () => {
  /** The canvas's zoom, from React Flow's viewport transform. */
  const zoomOf = (page: Page) => page.locator('.react-flow__viewport').evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);

  /** Presses the mouse on a node's bottom dot and moves it to the middle of another node's body. */
  async function dragToBody(page: Page, from: string, to: string) {
    const dot = (await node(page, from).locator('.react-flow__handle.source').boundingBox())!;
    const body = (await node(page, to).boundingBox())!;
    await page.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);
    await page.mouse.down();
    await page.mouse.move(body.x + body.width / 2, body.y + body.height / 2, { steps: 12 });
  }

  test('at half zoom, a drop on the middle of a node connects with its type’s protocol, and a duplicate says why', async ({ page }) => {
    await newDiagram(page, 'api "API" [REST API] pos 0,0\ndb "Orders DB" [PostgreSQL] pos 0,300\n', 2);
    // The first layout's fit comes once it settles; zooming before that would be undone.
    await layoutSettled(page);
    for (let zoom = await zoomOf(page); zoom > 0.55; zoom = await zoomOf(page)) {
      await page.getByRole('button', { name: 'zoom out' }).click();
      await expect.poll(() => zoomOf(page)).toBeLessThan(zoom);
    }
    expect(await zoomOf(page)).toBeGreaterThan(0.4);

    await dragToBody(page, 'API', 'Orders DB');
    // The node under the pointer is outlined while the connection is over it.
    await expect(node(page, 'Orders DB').locator('.pc-body-target')).toHaveAttribute('data-connect', 'valid');
    await page.mouse.up();
    await expect.poll(() => editorText(page)).toMatch(/^api -> db : SQL$/m);
    expect(await zoomOf(page)).toBeLessThan(0.6);

    await layoutSettled(page);
    await dragToBody(page, 'API', 'Orders DB');
    await expect(node(page, 'Orders DB').locator('.pc-body-target')).toHaveAttribute('data-connect', 'invalid');
    await page.mouse.up();
    await expect(page.getByRole('status').filter({ hasText: '"API" already connects to "Orders DB".' })).toBeVisible();
    expect((await editorText(page)).match(/^api -> db/gm)).toHaveLength(1);
  });

  test('zoomed out, a press in the middle of a hovered or selected node drags it, and starts no connection', async ({ page }) => {
    await newDiagram(page, 'api "API" [REST API] pos 0,0\ndb "Orders DB" [PostgreSQL] pos 0,300\n', 2);
    await layoutSettled(page);
    for (const below of [0.7, 0.55]) {
      for (let zoom = await zoomOf(page); zoom > below; zoom = await zoomOf(page)) {
        await page.getByRole('button', { name: 'zoom out' }).click();
        await expect.poll(() => zoomOf(page)).toBeLessThan(zoom);
      }
      for (let i = 0; i < 2; i++) {
        // Hovered (and, from the second press, selected), the dots have grown before the press.
        await layoutSettled(page);
        const before = await editorText(page);
        const box = (await node(page, 'API').boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await expect(node(page, 'API').locator('.react-flow__handle.source')).toHaveCSS('scale', '1.45');
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 5 });
        await page.mouse.up();
        await expect.poll(() => editorText(page)).not.toBe(before);
        expect(await editorText(page)).not.toMatch(/^api -> /m);
      }
    }
  });

  test('a connection’s settings offer its target’s protocol and the labels the design already uses', async ({ page }) => {
    await newDiagram(page, PINNED, 3);
    // Halfway along the connection to the cache.
    const path = page.getByTestId('rf__edge-api->cache').locator('path.react-flow__edge-interaction');
    await expect(path).toHaveAttribute('d', /\d/);
    const at = await path.evaluate((el) => {
      const line = el as SVGPathElement;
      const p = line.getPointAtLength(line.getTotalLength() / 2).matrixTransform(line.getScreenCTM()!);
      return { x: p.x, y: p.y };
    });
    await page.mouse.click(at.x, at.y);
    const suggested = page.getByRole('region', { name: 'API → Cache settings' }).getByRole('group', { name: 'Suggested labels' });
    await expect(suggested.getByRole('button')).toHaveText(['RESP', 'reads']);
    await suggested.getByRole('button', { name: 'RESP' }).click();
    await expect.poll(() => editorText(page)).toMatch(/^api -> cache : RESP$/m);
  });
});

test.describe('canvas editing on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('there is no minimap to cover the diagram', async ({ page }) => {
    await page.goto('app/');
    await waitForCanvas(page, 2);
    await expect(page.getByRole('button', { name: 'Minimap' })).toHaveCount(0);
    await expect(page.locator('.react-flow__minimap')).toHaveCount(0);
  });

  test('a tap opens the selection sheet and keeps the component readable, rather than fitting the diagram into what is left', async ({ page }) => {
    await page.goto('app/');
    await waitForCanvas(page, 2);
    await layoutSettled(page);
    const tour = page.getByRole('dialog').getByRole('button', { name: /close/i });
    if (await tour.count()) await tour.first().tap();
    await canvasNodes(page).filter({ hasText: 'Notes API' }).tap();
    await expect(page.getByRole('tab', { name: 'Selection' })).toHaveAttribute('aria-selected', 'true');
    await page.waitForTimeout(800);
    const width = await canvasNodes(page).filter({ hasText: 'Notes API' }).evaluate((el) => el.getBoundingClientRect().width);
    // A component is 240 wide: at 0.75 or more it reads; a fit of the whole diagram into the strip left made it about 35.
    expect(width).toBeGreaterThanOrEqual(170);
    const pane = (await page.locator('.react-flow').boundingBox())!;
    const box = (await canvasNodes(page).filter({ hasText: 'Notes API' }).boundingBox())!;
    expect(box.y + box.height / 2).toBeGreaterThan(pane.y);
    expect(box.y + box.height / 2).toBeLessThan(pane.y + pane.height);
    // The tip about press and hold is in the sheet, not over the component in the little canvas left.
    const tip = page.getByRole('note').filter({ hasText: 'Press and hold' });
    await expect(tip).toBeVisible();
    const tipBox = (await tip.boundingBox())!;
    expect(tipBox.y).toBeGreaterThanOrEqual(pane.y + pane.height);
    // With the tip there, the settings below it still scroll: their scrolling area ends inside the sheet (not cut
    // off by it, where a finger can't scroll it), and has more below.
    const sheet = (await page.getByTestId('palette-dock').boundingBox())!;
    const scroller = page.getByRole('region', { name: 'Notes API settings' }).locator('.overflow-y-auto').first();
    const area = (await scroller.boundingBox())!;
    expect(area.y + area.height).toBeLessThanOrEqual(sheet.y + sheet.height + 1);
    expect(await scroller.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  });
});
