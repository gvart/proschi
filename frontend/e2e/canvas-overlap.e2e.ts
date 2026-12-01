import type { Page } from '@playwright/test';
import lz from 'lz-string';
import { canvasNodes, editorText, expect, layoutSettled, mockClipboard, multiSelectSetup, test, waitForCanvas } from './fixtures';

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

test.describe('the view', () => {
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
