import { MAX_POSTING, MIN_POSTING, type JobPrep } from '../../frontend/src/learn/jobPrep';
import { aiEnabled, AiError, createClient } from './ai/client';
import { readPosting, type JobRole } from './ai/jobPrep';
import { requireUser, type User } from './auth';
import { cardTopics } from './cards';
import type { Ctx } from './context';
import { creditsView } from './credits';
import type { Env } from './env';
import { can, openRoute, requireFeature } from './features';
import { HttpError, json, rateLimit, readJson } from './http';
import { errorText, log } from './log';
import { CALLS, hold, noCredits, settle, settleFailed, worstMc } from './meter';
import { candidatesFor } from './roadmap';
import { findProblem } from './verify';

/**
 * Preparing for a job (feature job_prep, Pro and Max;
 * docs/design/paid-plans.md P60; migration 0039): paste a job posting, get
 * what its system design interview will likely be about and what to do for
 * it from the site's problems and cards (src/ai/jobPrep.ts). One per
 * account; a new posting replaces it. The posting itself is not stored.
 *
 *   GET    /api/roadmap/job            {prep: JobPrep | null}
 *   POST   /api/roadmap/job {posting}  reads it, charged in credits: 201 {prep, credits}
 *   DELETE /api/roadmap/job            removes it: any plan, so a downgraded account can still clear it
 *
 * 401 signed out, 402 plan_required off Pro, 402 no_credits, 422
 * not_a_posting (the model read it, so it is charged, P34), 501 without
 * ANTHROPIC_API_KEY, 502 when the model fails.
 */

const NO_STORE = { 'Cache-Control': 'no-store' };
const TIMEOUT_MS = 60_000;

const needsAi = (_request: Request, ctx: Ctx) => (aiEnabled(ctx.env) ? undefined : json({ error: 'not_implemented' }, 501, NO_STORE));

/** The account's prep, without the problems and topics that are gone; null when there is none, or nothing left of it. */
async function readPrep(DB: D1Database, userId: string): Promise<JobPrep | null> {
  const row = await DB.prepare('SELECT created_at, prep FROM job_preps WHERE user_id = ?').bind(userId).first<{ created_at: number; prep: string }>();
  if (!row) return null;
  const prep = JSON.parse(row.prep) as Omit<JobPrep, 'createdAt'>;
  const topics = new Set(cardTopics().map((t) => t.id));
  const steps = prep.steps.filter((s) => (s.kind === 'problem' ? findProblem(s.id) !== undefined : topics.has(s.id)));
  return { createdAt: row.created_at, ...prep, steps, mocks: prep.mocks.filter((id) => findProblem(id) !== undefined) };
}

/** The job an interview is set up for (src/interviews.ts), while the plan has the feature. */
export async function jobRole(env: Env, user: User): Promise<JobRole | undefined> {
  if (!can(user, 'job_prep', env).ok) return undefined;
  const prep = await readPrep(env.DB, user.id);
  if (!prep) return undefined;
  const { title, company, level, focus, questions } = prep;
  return { title, ...(company ? { company } : {}), level, focus, questions };
}

export const getJobPrep = requireFeature(
  'job_prep',
  async (_request: Request, ctx: Ctx, user: User): Promise<Response> => {
    await rateLimit(ctx.env.INTERVIEW_READ_LIMITER, user.id, 'Too many requests; wait a minute');
    return json({ prep: await readPrep(ctx.env.DB, user.id) }, 200, NO_STORE);
  },
  needsAi,
);

export const createJobPrep = requireFeature(
  'job_prep',
  async (request: Request, ctx: Ctx, user: User): Promise<Response> => {
    const { env } = ctx;
    await rateLimit(env.INTERVIEW_START_LIMITER, user.id, 'Too many postings; wait a minute');
    // JSON escapes can double a posting's length.
    const { posting: raw } = await readJson(request, MAX_POSTING * 2 + 1024);
    const posting = typeof raw === 'string' ? raw.trim() : '';
    if (posting.length < MIN_POSTING || posting.length > MAX_POSTING) throw new HttpError(400, `posting must be the job posting's text, ${MIN_POSTING} to ${MAX_POSTING} characters`);

    const held = await hold(env, user.id, worstMc(CALLS.jobPrep, env), 'job_prep');
    if (!held.ok) return noCredits(held.neededMc, held.balanceMc);
    try {
      const { candidates, weakest } = await candidatesFor(env, user);
      const { prep, charge } = await readPosting(createClient(env, { timeoutMs: TIMEOUT_MS, maxRetries: 1 }), { posting, candidates, weakest });
      const createdAt = Date.now();
      if (prep !== 'not_a_posting') {
        await env.DB.prepare('INSERT INTO job_preps (user_id, created_at, prep) VALUES (?1, ?2, ?3) ON CONFLICT (user_id) DO UPDATE SET created_at = ?2, prep = ?3')
          .bind(user.id, createdAt, JSON.stringify(prep))
          .run();
      }
      await settle(env, held.holdId, charge, 'job_prep', false);
      log('info', 'job_prep.read', { requestId: ctx.requestId, userId: user.id, posting: prep !== 'not_a_posting' });
      if (prep === 'not_a_posting') return json({ error: 'not_a_posting', credits: await creditsView(env, user.id) }, 422, NO_STORE);
      return json({ prep: { createdAt, ...prep }, credits: await creditsView(env, user.id) }, 201, NO_STORE);
    } catch (e) {
      await settleFailed(env, held.holdId, e, 'job_prep', false);
      if (!(e instanceof AiError)) throw e;
      log('error', 'job_prep.failed', { requestId: ctx.requestId, userId: user.id, kind: e.kind, error: errorText(e).split('\n')[0] });
      throw new HttpError(502, 'The posting could not be read; try again');
    }
  },
  needsAi,
);

export const deleteJobPrep = openRoute('A downgraded account can still remove its job', async (request: Request, ctx: Ctx): Promise<Response> => {
  const user = await requireUser(request, ctx);
  await ctx.env.DB.prepare('DELETE FROM job_preps WHERE user_id = ?').bind(user.id).run();
  return new Response(null, { status: 204 });
});

/** The prep in "Download my data". */
export const exportJobPrep = (DB: D1Database, userId: string): Promise<JobPrep | null> => readPrep(DB, userId);
