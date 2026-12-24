import { canvasNodes, expect, test, waitForCanvas } from './fixtures';
import type { Page } from '@playwright/test';

const verdict = (page: Page) => page.getByTestId('break-verdict');
const breakIt = (page: Page) => page.getByRole('button', { name: 'Send traffic until it breaks' });

test.describe('What breaks first?', () => {
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
  });

  test('a guess, the break, a fix, and the next one to give out', async ({ page }) => {
    await page.goto('break/#system=link-shortener');
    await waitForCanvas(page, 3);
    await expect(verdict(page)).toHaveText('Link shortener is holding.');
    // The answer stays hidden until it breaks.
    await expect(page.getByRole('heading', { name: 'What gives out, in order' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Links DB', exact: true }).click();
    await breakIt(page).click();
    await expect(verdict(page)).toHaveText('Links API broke first. You said Links DB.');
    await expect(canvasNodes(page).filter({ hasText: 'Links API' })).toContainText('104%');
    await expect(page.getByTestId('break-cost')).toHaveText('$600/month');

    await page.getByRole('button', { name: 'Run 4 of Links API, not 2' }).click();
    await expect(verdict(page)).toHaveText('Link shortener is holding.');
    await expect(page.getByTestId('break-cost')).toHaveText('$800/month, after 1 change');
    // The changed design is in the address: a reload keeps it.
    await page.reload();
    await breakIt(page).click();
    await expect(page.getByRole('button', { name: 'Run 8 of Links API, not 4' })).toBeVisible();
  });

  test('a pasted Mermaid diagram, and what it says about text it cannot read', async ({ page }) => {
    await page.goto('break/');
    await page.getByRole('button', { name: 'Paste your own' }).click();
    const box = page.getByLabel(/A Mermaid flowchart/);
    await box.fill('hello');
    await page.getByRole('button', { name: 'Load it' }).click();
    await expect(page.getByRole('alert')).toContainText('No connections found');
    await box.fill('flowchart LR\n  user[User] --> api[REST API]\n  api --> db[PostgreSQL]');
    await page.getByRole('button', { name: 'Load it' }).click();
    await waitForCanvas(page, 3);
    await breakIt(page).click();
    await expect(verdict(page)).toHaveText('REST API broke first.');
    // It opens in the editor as it is here.
    await page.getByRole('link', { name: /Redesign it in the editor/ }).click();
    await waitForCanvas(page, 3);
    await expect(page.locator('.cm-content')).toContainText('One request');
  });

  test('sharing copies the result and a link to the design', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('break/');
    await breakIt(page).click();
    await page.getByRole('button', { name: 'Share the result' }).click();
    await expect(page.getByRole('button', { name: /Copied/ })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/breaks at 5k requests a second, and Payments goes first\..*\/break\/#system=ticket-sale$/);
  });

  test('fits a phone, and the slider works from the keyboard', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('break/');
    await waitForCanvas(page, 6);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    await page.getByRole('slider').press('End');
    await expect(page.getByTestId('break-rps')).toHaveText('10m');
    await expect(verdict(page)).toContainText('Payments broke first.');
  });
});

test('the design stays on screen while the traffic climbs', async ({ page }) => {
  await page.goto('break/');
  await waitForCanvas(page, 6);
  await breakIt(page).click();
  // Every frame of the ramp, in the page: how few components any of them showed.
  const seen = await page.evaluate(async () => {
    const shown = () => Array.from(document.querySelectorAll('.react-flow__node')).filter((n) => getComputedStyle(n).visibility === 'visible').length;
    let frames = 0;
    let fewest = Infinity;
    while (!document.querySelector('[data-testid="break-verdict"]')?.textContent?.includes('broke first')) {
      await new Promise(requestAnimationFrame);
      fewest = Math.min(fewest, shown());
      frames++;
    }
    return { frames, fewest };
  });
  expect(seen.frames).toBeGreaterThan(5);
  expect(seen.fewest).toBe(6);
});
