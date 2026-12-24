import type { Page } from '@playwright/test';

/** GET /api/me's answer (Me in src/services/api.ts, which this tsconfig cannot compile). */
interface Me {
  user: { id: string; displayName: string; publicProfile: boolean; dailyGoal?: number; providers?: string[]; plan?: string; practiceGoal?: unknown };
  progress: Record<string, unknown>;
}

/**
 * A signed-in session for the build with accounts (`npm run build:accounts`,
 * the `accounts` project in playwright.config.ts): page.route answers the
 * API the practice page reads on load, so no Worker is needed. Requests it
 * does not know get a 404, which fails the test as a console error.
 */
export const SIGNED_IN: Me = {
  user: { id: 'u-e2e', displayName: 'gvart', publicProfile: true, dailyGoal: 10, providers: ['github'] },
  progress: {},
};

/** GET /api/game/me for a player with no progress yet. */
export const GAME_ME = {
  meta: { v: 1, blueprints: 0, unlocked: [], perks: {}, equipped: [], scenarios: {}, seen: [], runs: 0 },
  best: {},
  daily: { day: new Date().toISOString().slice(0, 10), scenario: 'shortly' },
};

/** GET /api/me/plan's `features` for a plan, as backend/src/features.ts answers them with billing on. */
export function featuresFor(plan: string | undefined): Record<string, { ok: boolean; reason?: string }> {
  const pro = plan === 'pro' || plan === 'max';
  const paid = pro ? { ok: true } : { ok: false, reason: 'needs_pro' };
  const max = plan === 'max' ? { ok: true } : { ok: false, reason: 'needs_pro' };
  return { ai_interview: { ok: true }, interview_history: paid, ai_roadmap: paid, share_links: paid, design_partner: { ok: true }, deep_mode: max, interview_report: max, design_diff: paid, interview_plan: max, data_export: paid, certificate: max, pro_exports: paid, saved_whatifs: paid, job_prep: paid, fix_plan: paid };
}

/** GET /api/credits/estimates as the server answers it with the default prices. */
export const ESTIMATES = {
  mock_interview: { min: 45, max: 60, worst: 1100 },
  partner_review: { min: 5, max: 15, worst: 50 },
  partner_build: { min: 20, max: 40, worst: 72 },
  partner_turn: { min: 1, max: 5, worst: 30 },
  verdict: { min: 15, max: 55, worst: 53 },
  deepMultiplier: 2,
};

type Credits = { balance: number; monthly: { allowance: number; left: number; resetsAt: number } | null; signup: number; topup: number };

/** GET /api/me/plan for `plan` with billing on: Free with its 100 sign-up credits, or a paid plan with its month untouched. */
export function planAnswer(plan: 'free' | 'pro' | 'max', credits?: Credits): Record<string, unknown> {
  const allowance = { pro: 800, max: 2200 }[plan as 'pro' | 'max'];
  const resetsAt = Date.parse('2026-12-01T00:00:00Z');
  return {
    plan,
    billing: true,
    subscription: plan === 'free' ? null : { status: 'active', product: `${plan}_yearly`, currentPeriodEnd: Date.parse('2027-11-06T00:00:00Z'), cancelAtPeriodEnd: false },
    customer: plan !== 'free',
    limits: plan === 'free' ? { documents: 5, versionsPerDocument: 20, documentBytes: 65536 } : { documents: null, versionsPerDocument: null, documentBytes: 524288 },
    credits: credits ?? (allowance ? { balance: allowance, monthly: { allowance, left: allowance, resetsAt }, signup: 0, topup: 0 } : { balance: 100, monthly: null, signup: 100, topup: 0 }),
    features: featuresFor(plan),
  };
}

export async function mockSignedIn(page: Page, me: Me = SIGNED_IN): Promise<void> {
  const answers: [RegExp, unknown][] = [
    [/^\/api\/me$/, me],
    [/^\/auth\/providers$/, { providers: ['github', 'google'] }],
    [/^\/api\/me\/email$/, { email: null }],
    // Admin campaigns: no announcement, product news on without an address (campaigns.accounts.e2e.ts mocks real ones).
    [/^\/api\/me\/announcement$/, { announcement: null }],
    [/^\/api\/me\/news$/, { on: true, email: null, source: null }],
    // Settings › Connected accounts: no app or CLI sign-ins (settings.accounts.e2e.ts mocks one).
    [/^\/api\/me\/apps$/, { apps: [] }],
    [/^\/api\/me\/activity$/, { day: '', goal: { reviews: me.user.dailyGoal ?? 10, solves: 1 }, days: [] }],
    [/^\/api\/me\/achievements$/, { achievements: [], skills: { readiness: 0, topics: [], weakest: [] }, stats: { reviews: 0, mastered: 0, longestStreak: 0, estimateStreak: 0, solved: 0 } }],
    // No job being prepared for (job.accounts.e2e.ts mocks one).
    [/^\/api\/roadmap\/job$/, { prep: null }],
    [/^\/api\/cards\/state$/, { states: {}, today: { reviews: 0, new: 0 } }],
    [/^\/api\/stats$/, { problems: {}, solvers: 0 }],
    [/^\/api\/stats\/[^/]+$/, { attempted: 0, solved: 0, medianRunsToSolve: null, costUsd: null, p99Ms: null, you: null }],
    [/^\/api\/leaderboard$/, { problems: 0, entries: [] }],
    [/^\/api\/problems\/[^/]+\/leaderboard$/, { problem: '', metric: 'cost', players: 0, entries: [], you: null }],
    [/^\/api\/game\/me$/, GAME_ME],
    // Today's challenge, not played yet (the practice hub's Today panel reads it; challenge.accounts.e2e.ts mocks a real one).
    [/^\/api\/challenge\/today$/, { day: new Date().toISOString().slice(0, 10), cardIds: [], endsAt: 0, maxScore: 600, attempt: null }],
    [/^\/api\/game\/leaderboard$/, { board: 'daily', title: 'Daily run', players: 0, entries: [] }],
    // Cloud sync of the editor's diagrams: an empty account (editor.accounts.e2e.ts mocks a real one).
    [/^\/api\/me\/documents$/, { documents: [], cursor: 0, limit: 5, used: 0 }],
    // Plan & billing on the account page (VITE_BILLING): the free plan (billing.accounts.e2e.ts mocks Pro).
    [/^\/api\/me\/plan$/, planAnswer(me.user.plan === 'pro' || me.user.plan === 'max' ? me.user.plan : 'free')],
    // Metered credits: the typical estimates and nothing spent yet (billing.accounts.e2e.ts mocks real use).
    [/^\/api\/credits\/estimates$/, ESTIMATES],
    [/^\/api\/credits\/usage$/, { items: [] }],
    // The AI interviewer on interview mode's start screen: none yet (aiInterview.accounts.e2e.ts mocks a session).
    [/^\/api\/interviews$/, { interviews: [] }],
    // The progress page's interview history and the roadmap's AI picks: none yet (history.accounts.e2e.ts mocks real ones).
    [/^\/api\/interviews\/history$/, { full: false, total: 0, sessions: [] }],
    // The account's interviews on your own (Pro): none yet (history.accounts.e2e.ts mocks real ones).
    [/^\/api\/me\/interviews\/solo$/, { sessions: [] }],
    // Known mistakes kept with the account: none yet (mistakes.accounts.e2e.ts syncs real ones).
    [/^\/api\/me\/mistakes$/, { mistakes: [] }],
    [/^\/api\/roadmap\/next$/, { next: null }],
    // Settings › Exports & certificate on Pro and Max: branding on, no certificate yet (exports.accounts.e2e.ts mocks real ones).
    [/^\/api\/me\/embeds$/, { branding: true }],
    [/^\/api\/me\/certificate$/, { certificate: null }],
  ];
  await page.route(
    (url) => /^\/(api|auth)\//.test(url.pathname),
    (route) => {
      const { pathname } = new URL(route.request().url());
      if (route.request().method() === 'PUT' && pathname.startsWith('/api/me/documents/')) {
        // Every save is taken, as a first version.
        const body = route.request().postDataJSON() as { name: string; source: string; imports: Record<string, string> | null; baseVersion: number };
        const id = decodeURIComponent(pathname.split('/')[4]);
        return route.fulfill({ json: { document: { id, name: body.name, source: body.source, imports: body.imports, version: body.baseVersion + 1, updatedAt: Date.now(), deletedAt: null } } });
      }
      const answer = route.request().method() === 'GET' ? answers.find(([path]) => path.test(pathname)) : undefined;
      return answer ? route.fulfill({ json: answer[1] }) : route.fulfill({ status: 404, json: { error: `not mocked: ${pathname}` } });
    },
  );
}
