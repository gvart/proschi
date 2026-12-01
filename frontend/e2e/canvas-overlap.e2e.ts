import type { Page } from '@playwright/test';
import lz from 'lz-string';
import { addFromPalette, canvasNodes, editorText, expect, layoutSettled, mockClipboard, multiSelectSetup, test, waitForCanvas } from './fixtures';

// Edits on the canvas: Visual mode, the code read from the hidden editor's document.
test.use({ mode: 'visual', userAgent: multiSelectSetup().userAgent });

/**
 * The layout never puts a component on top of another: one the user pinned
 * (`pos`, by dragging it) keeps its place, and the ones the layout places go
 * around it, whatever the edit (a duplicate, a paste, Add component here).
 */

async function open(page: Page, source: string, count: number) {
  await mockClipboard(page);
  await page.goto(`app/#code=${lz.compressToEncodedURIComponent(source)}`);
  await waitForCanvas(page, count);
  await layoutSettled(page);
}

/** The pairs of components whose boxes overlap, by name. */
async function overlaps(page: Page): Promise<string[]> {
  return page.locator('.react-flow__node').evaluateAll((nodes) => {
    const boxes = nodes.filter((n) => !n.classList.contains('react-flow__node-groupNode')).map((n) => ({ name: n.textContent ?? '', box: n.getBoundingClientRect() }));
    const hits: string[] = [];
    for (const [i, a] of boxes.entries())
      for (const b of boxes.slice(i + 1)) {
        const x = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
        const y = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
        if (x > 1 && y > 1) hits.push(`${a.name} / ${b.name}`);
      }
    return hits;
  });
}

async function expectNoOverlaps(page: Page) {
  await layoutSettled(page);
  await expect.poll(() => overlaps(page)).toEqual([]);
}

const CHAIN = `user "User" [Actor]
api "Notes API" [REST API]
queue "Message Queue" [RabbitMQ]
worker "Worker" [Worker]
db "Notes DB" [PostgreSQL]
user -> api
api -> queue
queue -> worker
worker -> db
`;

test.describe('nothing lands on a pinned component', () => {
  test('a component pinned where the layout would put another', async ({ page }) => {
    // The top of the layout, where User would go.
    await open(page, CHAIN.replace('db "Notes DB" [PostgreSQL]', 'db "Notes DB" [PostgreSQL] pos 0,0'), 5);
    await expectNoOverlaps(page);
  });

  test('a duplicate or a paste of a pinned component lands beside it, not on it', async ({ page }) => {
    await open(page, CHAIN.replace('worker "Worker" [Worker]', 'worker "Worker" [Worker] pos 0,0'), 5);
    await canvasNodes(page).filter({ hasText: 'Worker' }).click();
    await page.keyboard.press('ControlOrMeta+d');
    await expect(canvasNodes(page)).toHaveCount(6);
    await expectNoOverlaps(page);
    await page.keyboard.press('ControlOrMeta+c');
    await page.keyboard.press('ControlOrMeta+v');
    await page.keyboard.press('ControlOrMeta+v');
    await expect(canvasNodes(page)).toHaveCount(8);
    await expectNoOverlaps(page);
  });

  test('Add component here, right next to a component', async ({ page }) => {
    await open(page, CHAIN, 5);
    const api = (await canvasNodes(page).filter({ hasText: 'Notes API' }).boundingBox())!;
    // Just left of the API: a new component's box, which starts where it was asked for, would cover it.
    await page.mouse.click(api.x - 12, api.y + api.height / 2, { button: 'right' });
    await page.getByRole('menuitem', { name: /Add component here/ }).click();
    await expect(page.getByRole('dialog', { name: 'Add a component here' })).toBeVisible();
    await page.keyboard.type('redis');
    await page.keyboard.press('Enter');
    await page.locator('.pc-node__name-field').press('Escape');
    await expect(canvasNodes(page)).toHaveCount(6);
    await expectNoOverlaps(page);
  });

  test('Add component here keeps the new component off a connection', async ({ page }) => {
    // Pinned far apart: a long line with free canvas on both sides of it.
    await open(page, 'web "Web" [Web App] pos 0,0\ndb "Orders DB" [PostgreSQL] pos 0,600\nweb -> db\n', 2);
    const line = page.locator('.react-flow__edge[aria-label="Edge from web to db"] .react-flow__edge-path');
    const at = (await line.boundingBox())!;
    // Left of the line, halfway down: a new component's box, starting there, would lie across it.
    await page.mouse.click(at.x - 100, at.y + at.height / 2, { button: 'right' });
    await page.getByRole('menuitem', { name: /Add component here/ }).click();
    await page.keyboard.type('redis');
    await page.keyboard.press('Enter');
    await page.locator('.pc-node__name-field').press('Escape');
    await expect(canvasNodes(page)).toHaveCount(3);
    await layoutSettled(page);
    const added = (await canvasNodes(page).filter({ hasText: 'Redis' }).boundingBox())!;
    const now = (await line.boundingBox())!;
    const crosses = added.x < now.x + now.width && now.x < added.x + added.width && added.y < now.y + now.height && now.y < added.y + added.height;
    expect(crosses).toBe(false);
  });
});

/** How far below the canvas's top bar (its tallest button) the highest component starts; negative when under it. */
async function belowTopBar(page: Page): Promise<number> {
  return page.evaluate(() => {
    const bar = document.querySelector('[data-canvas-topbar]')!;
    const barBottom = Math.max(...Array.from(bar.querySelectorAll('button')).filter((b) => b.getClientRects().length > 0).map((b) => b.getBoundingClientRect().bottom));
    const top = Math.min(...Array.from(document.querySelectorAll('.react-flow__node')).map((n) => n.getBoundingClientRect().top));
    return top - barBottom;
  });
}

/** The components drawn outside the canvas's pane, by name. */
async function offScreen(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const pane = document.querySelector('.react-flow')!.getBoundingClientRect();
    return Array.from(document.querySelectorAll('.react-flow__node'))
      .filter((n) => {
        const b = n.getBoundingClientRect();
        return b.left < pane.left || b.right > pane.right || b.top < pane.top || b.bottom > pane.bottom;
      })
      .map((n) => n.textContent ?? '');
  });
}

test.describe('the console', () => {
  test('adding components never leaves a ResizeObserver loop error', async ({ page }) => {
    // Chrome reports the loop as a window error event without an exception, which pageerror doesn't see.
    await page.addInitScript(() => window.addEventListener('error', (e) => console.error(`window error: ${e.message}`)));
    const errors: string[] = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await open(page, CHAIN, 5);
    for (const [i, tech] of ['redis', 'kafka', 'postgres', 'nginx'].entries()) {
      await page.locator('.react-flow__pane').click({ position: { x: 40, y: 500 } });
      await page.keyboard.press('a');
      await page.keyboard.type(tech);
      await page.keyboard.press('Enter');
      await expect(canvasNodes(page)).toHaveCount(6 + i);
      await page.keyboard.press('Escape');
      await layoutSettled(page);
    }
    expect(errors.filter((e) => e.includes('ResizeObserver'))).toEqual([]);
  });
});

test.describe('the view', () => {
  test('duplicates keep a readable zoom rather than shrinking the diagram each time', async ({ page }) => {
    await open(page, CHAIN, 5);
    const zoom = () => page.locator('.react-flow__viewport').evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
    const start = await zoom();
    await canvasNodes(page).filter({ hasText: 'Notes API' }).click();
    // Eight copies in the API's row: fitting them all would need well under half the zoom.
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('ControlOrMeta+d');
      await expect(canvasNodes(page)).toHaveCount(6 + i);
      await layoutSettled(page);
    }
    await page.waitForTimeout(400);
    expect(await zoom()).toBeGreaterThanOrEqual(Math.min(start, 0.75) - 0.01);

    // A resized window keeps to the copies rather than fitting them all small again.
    await page.setViewportSize({ width: 1300, height: 860 });
    await page.waitForTimeout(800);
    expect(await zoom()).toBeGreaterThanOrEqual(0.74);

    // Zoomed in closer than a fit would go, a duplicate keeps that zoom.
    for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'zoom in' }).click();
    await page.waitForTimeout(400);
    const close = await zoom();
    expect(close).toBeGreaterThan(1.1);
    // The selected copy moved to the left edge of the view, so a copy beside it fits in sight at this zoom.
    const view = (await page.locator('.react-flow__pane').boundingBox())!;
    const chosen = (await page.locator('.react-flow__node.selected').first().boundingBox())!;
    const grab = await page.evaluate(({ x, y, w, h }) => {
      for (let fy = 0.1; fy < 0.95; fy += 0.1)
        for (let fx = 0.1; fx < 0.95; fx += 0.1) {
          const at = { x: x + w * fx, y: y + h * fy };
          if (document.elementFromPoint(at.x, at.y)?.classList.contains('react-flow__pane')) return at;
        }
      return null;
    }, { x: view.x, y: view.y, w: view.width, h: view.height });
    expect(grab).not.toBeNull();
    await page.mouse.move(grab!.x, grab!.y);
    await page.mouse.down();
    await page.mouse.move(grab!.x + view.x + 24 - chosen.x, grab!.y + view.y + view.height * 0.3 - chosen.y, { steps: 10 });
    await page.mouse.up();
    // Dragged a little, so pinned: its copy goes right beside it rather than to the end of its row.
    const pinned = (await page.locator('.react-flow__node.selected').first().boundingBox())!;
    await page.mouse.move(pinned.x + 20, pinned.y + pinned.height / 2);
    await page.mouse.down();
    await page.mouse.move(pinned.x + 60, pinned.y + pinned.height / 2 + 40, { steps: 8 });
    await page.mouse.up();
    await layoutSettled(page);
    await page.waitForTimeout(400);
    await page.keyboard.press('ControlOrMeta+d');
    await expect(canvasNodes(page)).toHaveCount(14);
    await layoutSettled(page);
    await page.waitForTimeout(400);
    expect(await zoom()).toBeCloseTo(close, 2);
    // Panned away, then an addition out of sight: the view zooms out to a readable size around the whole
    // diagram, as much of it as fits with the new component in view, rather than keeping the close zoom.
    const pane = (await page.locator('.react-flow__pane').boundingBox())!;
    await page.mouse.move(pane.x + pane.width / 2, pane.y + pane.height / 2);
    await page.mouse.down();
    await page.mouse.move(pane.x + pane.width / 2 - 1500, pane.y + pane.height / 2, { steps: 10 });
    await page.mouse.up();
    await page.keyboard.press('Escape');
    await page.keyboard.press('a');
    await page.keyboard.type('redis');
    await page.keyboard.press('Enter');
    await page.locator('.pc-node__name-field').press('Escape');
    await expect(canvasNodes(page)).toHaveCount(15);
    await layoutSettled(page);
    await expect.poll(zoom).toBeCloseTo(0.75, 2);
    expect((await offScreen(page)).some((text) => text.includes('Redis'))).toBe(false);
    // The rest of the diagram is to the left: the view goes as far that way as keeps Redis in, rather than
    // centring Redis alone.
    const flow = (await page.locator('.react-flow').boundingBox())!;
    const redis = (await canvasNodes(page).filter({ hasText: 'Redis' }).boundingBox())!;
    expect(redis.x + redis.width).toBeGreaterThan(flow.x + flow.width - 64);
  });

  test('R with nothing pinned still fits the diagram, so it never does nothing', async ({ page }) => {
    await open(page, CHAIN, 5);
    const zoom = () => page.locator('.react-flow__viewport').evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
    const fitted = await zoom();
    for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'zoom in' }).click();
    await page.waitForTimeout(400);
    expect(await zoom()).toBeGreaterThan(fitted + 0.1);
    await page.locator('[data-canvas-focus]').focus();
    await page.keyboard.press('r');
    await expect.poll(zoom).toBeCloseTo(fitted, 2);
  });

  test('at 1024 wide, the fitted diagram stays clear of the hint line along the bottom', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await open(page, CHAIN, 5);
    await page.waitForTimeout(500);
    const hint = page.getByText('Drag to pin · select to edit');
    await expect(hint).toBeVisible();
    const line = (await hint.boundingBox())!;
    const lowest = await canvasNodes(page).evaluateAll((nodes) => Math.max(...nodes.map((n) => n.getBoundingClientRect().bottom)));
    expect(lowest).toBeLessThanOrEqual(line.y);
  });

  test('at 1024 wide, a duplicate doesn’t land under the legend', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto('app/');
    await page.evaluate(() => localStorage.setItem('proschi.editor.mode', 'visual'));
    await page.reload();
    await waitForCanvas(page, 3);
    await layoutSettled(page);
    // Opened: folded at this size, it is only its title.
    const legend = page.locator('.pc-legend');
    await legend.locator('summary').click();
    await expect(legend.getByText('Bottleneck')).toBeVisible();
    await canvasNodes(page).filter({ hasText: 'Notes API' }).click();
    await page.keyboard.press('ControlOrMeta+d');
    const copy = canvasNodes(page).filter({ hasText: 'Notes API 2' });
    await expect(copy).toBeVisible();
    await layoutSettled(page);
    await page.waitForTimeout(700);
    const [a, b] = [(await copy.boundingBox())!, (await legend.boundingBox())!];
    const under = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    expect(under, `the copy at ${JSON.stringify(a)} is under the legend at ${JSON.stringify(b)}`).toBe(false);
  });

  test('keeping the selection clear of the legend never pushes the rest of a fitted diagram out', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    const wide = ['web "Web" [Web App]', 'mobile "Mobile" [Mobile App]', 'admin "Admin" [Web App]', 'partner "Partner" [Actor]', 'api "Orders API" [REST API]', 'db "Orders DB" [PostgreSQL]']
      .concat(['web -> api', 'mobile -> api', 'admin -> api', 'partner -> api', 'api -> db'])
      // A use case with traffic, for the load overlay and its legend.
      .concat(['usecase "Order" {', '  web -> api : POST /orders', '  api -> db : INSERT order', '}', 'traffic {', '  "Order" 100 rps', '}'])
      .join('\n');
    await page.goto(`app/#code=${lz.compressToEncodedURIComponent(wide)}`);
    await page.evaluate(() => localStorage.setItem('proschi.editor.mode', 'visual'));
    await page.reload();
    await waitForCanvas(page, 6);
    await layoutSettled(page);
    await page.locator('.pc-legend summary').click();
    // The top row's rightmost component, selected.
    const tops = await canvasNodes(page).evaluateAll((nodes) => nodes.map((n) => ({ name: n.textContent ?? '', box: n.getBoundingClientRect().toJSON() as DOMRect })));
    const top = Math.min(...tops.map((t) => t.box.top));
    const right = tops.filter((t) => t.box.top < top + 5).sort((a, b) => b.box.left - a.box.left)[0];
    await canvasNodes(page).filter({ hasText: right.name.slice(0, 6) }).first().click();
    await page.setViewportSize({ width: 1000, height: 768 });
    await page.waitForTimeout(900);
    const pane = (await page.locator('.react-flow').first().boundingBox())!;
    const left = await canvasNodes(page).evaluateAll((nodes) => Math.min(...nodes.map((n) => n.getBoundingClientRect().left)));
    expect(left).toBeGreaterThanOrEqual(pane.x);
  });

  test('after additions, none of the components is left under the legend open on a first view', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    // A first view, where the legend shows open by itself (from the next one on it starts folded).
    await page.addInitScript(() => localStorage.setItem('proschi.editor.mode', 'visual'));
    await page.goto('app/');
    await waitForCanvas(page, 3);
    await layoutSettled(page);
    const legend = page.locator('.pc-legend');
    await expect(legend.getByText('Bottleneck')).toBeVisible();
    await canvasNodes(page).filter({ hasText: 'User' }).click();
    await page.keyboard.press('Escape');
    await addFromPalette(page, 'worker', 'Worker');
    await page.keyboard.press('Escape');
    await addFromPalette(page, 'dns', 'DNS');
    await expect(canvasNodes(page)).toHaveCount(5);
    await layoutSettled(page);
    await page.waitForTimeout(800);
    const card = (await legend.boundingBox())!;
    const under = await canvasNodes(page).evaluateAll(
      (nodes, b) =>
        nodes
          .filter((n) => {
            const a = n.getBoundingClientRect();
            return a.left < b.x + b.width && b.x < a.right && a.top < b.y + b.height && b.y < a.bottom;
          })
          .map((n) => n.textContent),
      card,
    );
    expect(under).toEqual([]);
    // Here there was no room but its own: it folded. Opened again by the reader, it stays open through the next fit
    // (folding it is theirs now).
    await expect(legend).not.toHaveAttribute('open');
    await legend.locator('summary').click();
    await expect(legend.getByText('Bottleneck')).toBeVisible();
    await page.keyboard.press('Escape');
    await addFromPalette(page, 'cdn', 'CDN');
    await expect(canvasNodes(page)).toHaveCount(6);
    await layoutSettled(page);
    await page.waitForTimeout(500);
    await expect(legend.getByText('Bottleneck')).toBeVisible();
  });

  test('a resized window fits the diagram again', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, CHAIN.replace('worker -> db', 'worker -> db\ndb2 "Archive" [S3]\nworker -> db2\ncache "Cache" [Redis]\napi -> cache'), 7);
    await page.setViewportSize({ width: 1024, height: 768 });
    await expect.poll(() => offScreen(page), { timeout: 5000 }).toEqual([]);
  });

  test('a narrow window folds the pinned diagrams list, so the canvas keeps its room', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, CHAIN, 5);
    await expect(page.getByRole('complementary', { name: 'Diagrams' })).toBeVisible();
    await page.setViewportSize({ width: 1024, height: 768 });
    await expect(page.getByRole('complementary', { name: 'Diagrams' })).toHaveCount(0);
    expect((await page.locator('.react-flow').first().boundingBox())!.width).toBeGreaterThan(650);
    // The list still opens over the panes, and stays pinned for a wider window.
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.getByRole('complementary', { name: 'Diagrams' })).toBeVisible();
  });

  test('Fit to screen keeps the top component below the top bar', async ({ page }) => {
    await open(page, CHAIN, 5);
    await page.mouse.wheel(0, -600);
    await page.getByRole('button', { name: 'fit view' }).click();
    await expect.poll(() => belowTopBar(page)).toBeGreaterThan(0);
  });

  test('Lay out again (R) fits what it laid out', async ({ page }) => {
    await open(page, CHAIN, 5);
    // Pinned far off, then zoomed in on it: R must bring everything back into view.
    const worker = canvasNodes(page).filter({ hasText: 'Worker' });
    const box = (await worker.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 500, box.y + box.height / 2 - 300, { steps: 10 });
    await page.mouse.up();
    await expect.poll(() => editorText(page)).toMatch(/"Worker" \[Worker\] pos /);
    for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'zoom in' }).click();
    await page.mouse.click(5 + (await page.locator('.react-flow__pane').boundingBox())!.x, 400);
    await page.keyboard.press('r');
    await expect.poll(() => editorText(page)).not.toMatch(/ pos /);
    await layoutSettled(page);
    await expect.poll(() => offScreen(page)).toEqual([]);
  });

  test('Find pans to the component and keeps the zoom', async ({ page }) => {
    await open(page, CHAIN, 5);
    const zoom = () => page.locator('.react-flow__viewport').evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
    const before = await zoom();
    await page.mouse.click(5 + (await page.locator('.react-flow__pane').boundingBox())!.x, 400);
    await page.keyboard.press('/');
    await page.keyboard.type('Notes DB');
    await page.keyboard.press('Enter');
    await expect(page.locator('.react-flow__node.selected')).toContainText('Notes DB');
    await page.waitForTimeout(400);
    expect(await zoom()).toBeCloseTo(before, 2);
  });
});
