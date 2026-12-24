import type { Page } from '@playwright/test';
import { mockSignedIn, SIGNED_IN } from './accounts';
import { expect, test } from './fixtures';
import { openDoc, resultsTab, WHATIF_DOC } from './whatif';

/**
 * The fix plan in Results (fix_plan, Pro; docs/design/paid-plans.md P61) in
 * the build with paid plans: Pro applies and copies it, Free sees what it
 * does and its first fix. With FIXPLAN_SHOTS=<dir>, saves screenshots there.
 */

const SHOTS = process.env.FIXPLAN_SHOTS;

async function open(page: Page, plan: 'free' | 'pro') {
  await mockSignedIn(page, { ...SIGNED_IN, user: { ...SIGNED_IN.user, plan } });
  await openDoc(page, WHATIF_DOC);
  await resultsTab(page).click();
  await page.getByRole('group', { name: 'Traffic to plan for' }).getByRole('button', { name: '×5' }).click();
}

test('Pro: every fix with its cost and risk, applied one by one or all at once', async ({ page }) => {
  await open(page, 'pro');
  const plan = page.getByTestId('fix-plan');
  const fixes = plan.getByTestId('fix-plan-fix');
  // The single database first, then the API the growth fills.
  await expect(fixes).toHaveCount(2);
  await expect(fixes.nth(0)).toContainText('Run 2 of Notes DB, not 1');
  await expect(fixes.nth(0)).toContainText('Medium risk');
  await expect(fixes.nth(1)).toContainText('Run 4 of Notes API, not 2');
  await expect(plan.getByTestId('fix-plan-totals')).toContainText('needs 2.5k/s');
  if (SHOTS) await plan.screenshot({ path: `${SHOTS}/fixplan-pro.png` });

  await plan.getByRole('button', { name: 'Apply: Run 2 of Notes DB, not 1' }).click();
  await expect(fixes).toHaveCount(1);
  await expect(page.locator('.cm-content')).toContainText('[PostgreSQL] x2');
  await plan.getByRole('button', { name: 'Apply every fix' }).click();
  await expect(plan.getByRole('status')).toContainText('Nothing to fix');
  await expect(page.locator('.cm-content')).toContainText('[REST API] x4');
});

test('Free: what the plan does and its first fix, then the way to Pro', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page, 'free');
  const plan = page.getByTestId('fix-plan');
  await expect(plan.getByTestId('fix-plan-fix')).toHaveCount(1);
  await expect(plan.getByTestId('fix-plan-teaser')).toContainText('1 more finding');
  await expect(plan.getByRole('button', { name: /Apply/ })).toHaveCount(0);
  await expect(plan.getByTestId('fix-plan-upgrade')).toHaveAttribute('href', /pricing/);
  if (SHOTS) await plan.screenshot({ path: `${SHOTS}/fixplan-free.png` });
});

test('“What breaks first?” leads to the plan of the design it broke', async ({ page }) => {
  await mockSignedIn(page, { ...SIGNED_IN, user: { ...SIGNED_IN.user, plan: 'pro' } });
  await page.goto('break/');
  await page.getByTestId('break-plan').click();
  await page.getByTestId('fix-plan').getByRole('button', { name: '×10' }).click();
  await expect(page.getByTestId('fix-plan-totals')).toBeVisible();
  if (SHOTS) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${SHOTS}/fixplan-phone.png` });
    await page.getByTestId('fix-plan').screenshot({ path: `${SHOTS}/fixplan-phone-panel.png` });
  }
});
