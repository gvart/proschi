import type { Page } from '@playwright/test';
import { SAMPLE_JOB } from '../src/practice/job/sample';
import { mockSignedIn, SIGNED_IN } from './accounts';
import { mockInterviews } from './aiInterview';
import { answerDialog, expect, test, toSetupStep } from './fixtures';

/**
 * Preparing for a job (job_prep, Pro; P60) in the build with accounts and
 * paid plans, API mocked: paste a posting, get the study list and the mock
 * interviews, and an interview held for the job. Others see a sample.
 */

const PRO = { ...SIGNED_IN, user: { ...SIGNED_IN.user, plan: 'pro' } };
const JOB = { ...SAMPLE_JOB, createdAt: 1, title: 'Staff Engineer', company: 'Acme', mocks: ['url-shortener'] };
const POSTING = 'Staff Engineer at Acme. You own the services that sell tickets, in Kotlin on AWS. '.repeat(4);

/** /api/roadmap/job, mocked: `job` at first; each POST answers `answer`. */
async function mockJob(page: Page, job: object | null, answer: { status: number; json: object } = { status: 201, json: { prep: JOB } }) {
  const posts: string[] = [];
  let now = job;
  await page.route('**/api/roadmap/job', (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      posts.push((req.postDataJSON() as { posting: string }).posting);
      if (answer.status === 201) now = JOB;
      return route.fulfill(answer);
    }
    if (req.method() === 'DELETE') {
      now = null;
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ json: { prep: now } });
  });
  return posts;
}

test('Pro: a posting becomes a study list, kept until it is removed', async ({ page }) => {
  await mockSignedIn(page, PRO);
  const posts = await mockJob(page, null);
  await page.goto('practice/#/roadmap');
  await page.getByTestId('job-link').click();
  await expect(page.getByRole('heading', { name: 'Prepare for one job' })).toBeVisible();
  // Too short: said here, nothing sent.
  await page.getByLabel('The job posting').fill('Staff Engineer');
  await page.getByRole('button', { name: 'Read the posting' }).click();
  await expect(page.getByRole('alert')).toContainText('too short');
  expect(posts).toEqual([]);

  await page.getByLabel('The job posting').fill(POSTING);
  await page.getByRole('button', { name: 'Read the posting' }).click();
  await expect(page.getByRole('heading', { name: 'Staff Engineer at Acme' })).toBeFocused();
  expect(posts).toEqual([POSTING.trim()]);
  const steps = page.getByRole('region', { name: /Do these, in order/ });
  await expect(steps.getByRole('listitem')).toHaveCount(5);
  await expect(steps.getByRole('link').first()).toHaveAttribute('href', '#/ticket-booking');
  await expect(steps).toContainText('0 of 4 problems solved');

  await page.getByRole('button', { name: 'Remove this job' }).click();
  await answerDialog(page, 'Remove');
  await expect(page.getByLabel('The job posting')).toBeVisible();
});

test('Pro: a text that is no posting is said so, and can be changed', async ({ page, errors }) => {
  await mockSignedIn(page, PRO);
  await mockJob(page, null, { status: 422, json: { error: 'not_a_posting' } });
  await page.goto('practice/#/job');
  await page.getByLabel('The job posting').fill(POSTING);
  await page.getByRole('button', { name: 'Read the posting' }).click();
  await expect(page.getByRole('alert')).toContainText('does not look like a job posting');
  await expect(page.getByLabel('The job posting')).toBeEnabled();
  // Chromium logs the 422.
  expect(errors.splice(0).every((e) => e.includes('422'))).toBe(true);
});

test('Pro: a mock interview from the job is held for it, unless switched off', async ({ page }) => {
  await mockSignedIn(page, PRO);
  await mockJob(page, JOB);
  const mock = await mockInterviews(page, { replies: [], plan: 'pro', credits: 800 });
  await page.goto('practice/#/job');
  await page.getByRole('region', { name: 'Then interview for it' }).getByRole('link', { name: 'URL Shortener' }).click();
  await toSetupStep(page);
  const forJob = page.getByRole('checkbox', { name: /Hold it for Staff Engineer at Acme/ });
  await expect(forJob).toBeChecked();
  await page.getByRole('button', { name: 'Start the mock interview' }).click();
  await expect.poll(() => mock.starts).toEqual([{ replace: false, deep: false, job: true }]);
});

async function mockSignedOut(page: Page): Promise<void> {
  await page.route('**/api/me', (route) => route.fulfill({ status: 401, json: { error: 'Sign in first' } }));
  await page.route('**/auth/providers', (route) => route.fulfill({ json: { providers: ['github'] } }));
  await page.route('**/api/stats', (route) => route.fulfill({ json: { problems: {}, solvers: 0 } }));
  await page.route('**/api/leaderboard', (route) => route.fulfill({ json: { problems: 0, entries: [] } }));
}

for (const [who, mock] of [
  ['signed out', mockSignedOut],
  ['Free', (page: Page) => mockSignedIn(page)],
] as const) {
  test(`${who}: a sample and the way to Pro`, async ({ page, errors }) => {
    await mock(page);
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('practice/#/job');
    await expect(page.getByTestId('job-upgrade')).toHaveAttribute('href', /pricing/);
    await expect(page.getByTestId('job-sample')).toContainText('Ticket');
    await expect(page.getByLabel('The job posting')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    // Chromium logs the 401 a signed-out page expects.
    expect(errors.splice(0).filter((e) => !e.includes('401'))).toEqual([]);
  });
}
