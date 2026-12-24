import { SIM_VERSION } from '../../frontend/src/sim/version';
import type { Problem } from '../../frontend/src/practice/types';
import { isGoalChoice, GOAL_CHOICES } from '../../frontend/src/learn/streak';
import { cleanName, requireUser, sessionCookie } from './auth';
import type { Ctx } from './context';
import { now, type Env } from './env';
import { HttpError, json, rateLimit, readJson } from './http';
import { countServerEvent } from './metrics';
import { rejectName } from './moderation';
import { findProblem, problemIds, verify, type Verdict } from './verify';
import { exportGame } from './game';
import { exportDocuments } from './documents';
import { exportDocumentShares } from './documentShares';
import { exportVersions } from './versions';
import { clientDay as runDay, utcDay } from './activity';
import { exportShares } from './shares';
import { exportEmailPrefs } from './reminders';
import { exportNews } from './campaigns';
import { exportEmailSignIn } from './emailAuth';
import { BOARD_METRICS, cacheKey } from './stats';
import { exportBilling, exportBillingWebhooks, revokeOnDelete } from './billing';
import { exportCredits, tombstoneStatements } from './credits';
import { exportCharges } from './meter';
import { exportJobPrep } from './jobPrep';
import { exportRoadmapRecs } from './roadmap';
import { exportInterviews } from './interviews';
import { exportSoloInterviews } from './soloInterviews';
import { exportMistakes } from './mistakes';
import { exportInterviewPlan } from './interviewPlan';
import { getProgressExport } from './progressExport';
import { exportCertificate } from './certificates';
import { exportPartnerSessions } from './partner';
import { deleteFeedbackFiles, exportFeedback } from './feedback';
import { parseScopes } from './scopes';

/** The signed-in user's account and practice progress. */

export const MAX_SOURCE = 64 * 1024;
/** POST /api/me/import: every problem's design fits. */
const MAX_IMPORT_BODY = 512 * 1024;

export interface ProgressEntry {
  status: 'attempted' | 'solved';
  runs: number;
  source?: string;
  solvedAt?: number;
  /** The user's local date of the first verified solve, YYYY-MM-DD. */
  solvedDay?: string;
  runsToSolve?: number;
  bestCostUsd?: number;
  bestP99Ms?: number;
}

interface ProgressRow {
  problem_id: string;
  runs: number;
  source: string | null;
  solved_at: number | null;
  solved_day: string | null;
  runs_to_solve: number | null;
  best_cost_usd: number | null;
  best_p99_ms: number | null;
}

function entryOf(row: Omit<ProgressRow, 'problem_id'>): ProgressEntry {
  return {
    status: row.solved_at !== null ? 'solved' : 'attempted',
    runs: row.runs,
    ...(row.source !== null ? { source: row.source } : {}),
    ...(row.solved_at !== null ? { solvedAt: row.solved_at } : {}),
    ...(row.solved_at !== null && row.solved_day !== null ? { solvedDay: row.solved_day } : {}),
    ...(row.runs_to_solve !== null ? { runsToSolve: row.runs_to_solve } : {}),
    ...(row.best_cost_usd !== null ? { bestCostUsd: row.best_cost_usd } : {}),
    ...(row.best_p99_ms !== null ? { bestP99Ms: row.best_p99_ms } : {}),
  };
}

const NO_STORE = { 'Cache-Control': 'no-store' };

/** The practice page's learning goals (frontend/src/practice/hub/goal.ts GOALS), in its order. */
export const PRACTICE_GOALS = ['solve', 'interview', 'habit'] as const;

/** What the practice page is for, kept with the account (users.practice_goal, docs/design/paid-plans.md P43). */
export interface PracticeGoal {
  goals: (typeof PRACTICE_GOALS)[number][];
  asked: boolean;
  streak?: boolean;
}

/** `value` as a PracticeGoal, or undefined when it is not one: known goals only, each once. */
function practiceGoalOf(value: unknown): PracticeGoal | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { goals, asked, streak, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length || !Array.isArray(goals) || typeof asked !== 'boolean') return undefined;
  if (streak !== undefined && typeof streak !== 'boolean') return undefined;
  if (goals.length > PRACTICE_GOALS.length || new Set(goals).size !== goals.length) return undefined;
  if (!goals.every((g) => (PRACTICE_GOALS as readonly unknown[]).includes(g))) return undefined;
  return { goals: PRACTICE_GOALS.filter((g) => goals.includes(g)), asked, ...(streak !== undefined ? { streak } : {}) };
}

/** The stored goal (JSON), or null without one. */
const storedGoal = (text: unknown): PracticeGoal | null => (typeof text === 'string' ? (practiceGoalOf(JSON.parse(text)) ?? null) : null);

/** GET /api/me */
export async function getMe(request: Request, ctx: Ctx): Promise<Response> {
  const { DB } = ctx.env;
  const user = await requireUser(request, ctx);
  const [rows, identities, account, lessons] = await DB.batch([
    DB.prepare(
      'SELECT problem_id, runs, source, solved_at, solved_day, runs_to_solve, best_cost_usd, best_p99_ms FROM progress WHERE user_id = ? ORDER BY problem_id',
    ).bind(user.id),
    DB.prepare('SELECT provider FROM identities WHERE user_id = ? ORDER BY provider').bind(user.id),
    // When the account was made: "member since" on the account page; and the practice page's goal.
    DB.prepare('SELECT created_at, practice_goal FROM users WHERE id = ?').bind(user.id),
    // Lessons and guides read on any device (src/lessons.ts).
    DB.prepare('SELECT lesson_id FROM lesson_reads WHERE user_id = ? ORDER BY lesson_id').bind(user.id),
  ]);
  const progress: Record<string, ProgressEntry> = {};
  for (const row of rows.results as unknown as ProgressRow[]) progress[row.problem_id] = entryOf(row);
  const row = account.results[0] as { created_at: number; practice_goal: string | null } | undefined;
  const createdAt = row?.created_at;
  return json(
    {
      user: {
        ...user,
        providers: (identities.results as { provider: string }[]).map((r) => r.provider),
        ...(createdAt !== undefined ? { createdAt } : {}),
        practiceGoal: storedGoal(row?.practice_goal),
      },
      progress,
      lessons: (lessons.results as { lesson_id: string }[]).map((r) => r.lesson_id),
    },
    200,
    NO_STORE,
  );
}

/** PATCH /api/me {displayName?, publicProfile?, dailyGoal?, practiceGoal?: {goals, asked, streak?}} */
export async function updateMe(request: Request, ctx: Ctx): Promise<Response> {
  const user = await requireUser(request, ctx);
  await rateLimit(ctx.env.PROFILE_LIMITER, user.id, 'Too many account changes; wait a minute');
  const body = await readJson(request);
  let displayName = user.displayName;
  let publicProfile = user.publicProfile;
  let dailyGoal = user.dailyGoal;
  if (body.displayName !== undefined) {
    const name = typeof body.displayName === 'string' ? cleanName(body.displayName) : undefined;
    if (!name) throw new HttpError(400, 'displayName must be a non-empty string');
    // The current name stays allowed, e.g. the "Proschi user" given to an account whose provider name was refused.
    const refused = name !== user.displayName ? rejectName(name) : undefined;
    if (refused) throw new HttpError(400, refused);
    displayName = name;
  }
  if (body.publicProfile !== undefined) {
    if (typeof body.publicProfile !== 'boolean') throw new HttpError(400, 'publicProfile must be true or false');
    publicProfile = body.publicProfile;
  }
  if (body.dailyGoal !== undefined) {
    if (!isGoalChoice(body.dailyGoal)) throw new HttpError(400, `dailyGoal must be one of ${GOAL_CHOICES.join(', ')}`);
    dailyGoal = body.dailyGoal;
  }
  let practiceGoal: PracticeGoal | undefined;
  if (body.practiceGoal !== undefined) {
    practiceGoal = practiceGoalOf(body.practiceGoal);
    if (!practiceGoal) throw new HttpError(400, `practiceGoal must be {goals, asked, streak?}, goals out of ${PRACTICE_GOALS.join(', ')}`);
  }
  await ctx.env.DB.prepare('UPDATE users SET display_name = ?, public_profile = ?, daily_goal = ?, practice_goal = COALESCE(?, practice_goal) WHERE id = ?')
    .bind(displayName, publicProfile ? 1 : 0, dailyGoal, practiceGoal ? JSON.stringify(practiceGoal) : null, user.id)
    .run();
  return json({ user: { id: user.id, displayName, publicProfile, dailyGoal, ...(practiceGoal ? { practiceGoal } : {}) } }, 200, NO_STORE);
}

/** DELETE /api/me: the account, its identities, sessions (apps' tokens and sign-in codes too), progress, lessons read, interviews on your own, practice mistakes, card reviews, achievements, daily challenge attempts, game progress, short links, synced diagrams with their versions and share links, and the email reminders' address (ON DELETE CASCADE). */
export async function deleteMe(request: Request, ctx: Ctx): Promise<Response> {
  const user = await requireUser(request, ctx);
  // A subscription still billing is revoked at Polar first; billing and credits go with the account (ON DELETE CASCADE).
  await revokeOnDelete(ctx.env, user.id);
  // Feedback screenshots are in R2, which the cascade below cannot reach.
  await deleteFeedbackFiles(ctx.env, user.id);
  // Only an HMAC of each identity and whether the trial was used stay, so signing up again doesn't give a new trial (src/credits.ts).
  await ctx.env.DB.batch([...(await tombstoneStatements(ctx.env, user.id)), ctx.env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id)]);
  ctx.setCookies = [sessionCookie('', 0)];
  return new Response(null, { status: 204 });
}

/**
 * GET /api/me/export: everything stored about the user, as a JSON download.
 * Session tokens are stored only as hashes, and those stay out of it too.
 *
 * It is complete on purpose, data a paid feature gates included (every
 * verdict off interview_history, for one): it is the user's right of access
 * to their own data, not a feature (docs/design/paid-plans.md P23).
 * `?view=progress` answers the learning data alone, shaped for a
 * spreadsheet (Pro, src/progressExport.ts).
 */
export async function exportMe(request: Request, ctx: Ctx): Promise<Response> {
  if (new URL(request.url).searchParams.get('view') === 'progress') return getProgressExport(request, ctx);
  const { DB } = ctx.env;
  const user = await requireUser(request, ctx);
  await rateLimit(ctx.env.PROFILE_LIMITER, user.id, 'Too many account changes; wait a minute');
  const [account, identities, sessions, progress, cardReviews, cardStates, achievements, challenges] = await DB.batch([
    DB.prepare('SELECT created_at, daily_goal, practice_goal, last_seen_day, plan, comp_until, comp_plan FROM users WHERE id = ?').bind(user.id),
    DB.prepare('SELECT provider, subject FROM identities WHERE user_id = ? ORDER BY provider').bind(user.id),
    DB.prepare('SELECT kind, created_at, expires_at, used_at, scopes FROM sessions WHERE user_id = ? ORDER BY created_at, rowid').bind(user.id),
    DB.prepare(
      `SELECT problem_id, runs, source, first_run_at, updated_at, solved_at, solved_day, runs_to_solve, best_cost_usd, best_p99_ms, best_cost_at, best_p99_at, sim_version, problem_version
       FROM progress WHERE user_id = ? ORDER BY problem_id`,
    ).bind(user.id),
    DB.prepare('SELECT id, card_id, card_version, rating, reviewed_at, duration_ms, day FROM card_reviews WHERE user_id = ? ORDER BY reviewed_at, id').bind(user.id),
    DB.prepare(
      'SELECT card_id, card_version, due_at, stability, difficulty, reps, lapses, last_review_at FROM card_state WHERE user_id = ? ORDER BY card_id',
    ).bind(user.id),
    DB.prepare('SELECT achievement_id, earned_at, seen_at FROM achievements WHERE user_id = ? ORDER BY earned_at, achievement_id').bind(user.id),
    DB.prepare('SELECT day, started_at, score, correct, perfect, total_ms, results, submitted_at, local_day FROM challenge_attempts WHERE user_id = ? ORDER BY day').bind(user.id),
  ]);
  type Row = Record<string, string | number | null>;
  const body = {
    exportedAt: now(),
    user: {
      id: user.id,
      displayName: user.displayName,
      publicProfile: user.publicProfile,
      dailyGoal: (account.results[0] as Row).daily_goal,
      // What the practice page is for (null until the account has one).
      practiceGoal: storedGoal((account.results[0] as Row).practice_goal),
      createdAt: (account.results[0] as Row).created_at,
      lastSeenDay: (account.results[0] as Row).last_seen_day,
      plan: (account.results[0] as Row).plan,
      // Pro given by the admin until then (Unix seconds); null without.
      compUntil: (account.results[0] as Row).comp_until,
      // The plan that comp gives: 'pro' or 'max'; null for Pro (as before Max comps) or without a comp.
      compPlan: (account.results[0] as Row).comp_plan,
    },
    identities: (identities.results as Row[]).map((r) => ({ provider: r.provider, subject: r.subject })),
    // kind: web (the site's cookie), app_access or app_refresh (an app's tokens, with their scopes; rotatedAt once a refresh token was used).
    sessions: (sessions.results as Row[]).map((r) => ({
      kind: r.kind,
      createdAt: r.created_at,
      expiresAt: r.expires_at,
      ...(r.kind === 'web' ? {} : { scopes: parseScopes(r.scopes as string | null) }),
      ...(r.kind === 'app_refresh' ? { rotatedAt: r.used_at } : {}),
    })),
    progress: (progress.results as Row[]).map((r) => ({
      problemId: r.problem_id,
      runs: r.runs,
      source: r.source,
      firstRunAt: r.first_run_at,
      updatedAt: r.updated_at,
      solvedAt: r.solved_at,
      solvedDay: r.solved_day,
      runsToSolve: r.runs_to_solve,
      bestCostUsd: r.best_cost_usd,
      bestP99Ms: r.best_p99_ms,
      bestCostAt: r.best_cost_at,
      bestP99At: r.best_p99_at,
      simVersion: r.sim_version,
      problemVersion: r.problem_version,
    })),
    cardReviews: (cardReviews.results as Row[]).map((r) => ({
      id: r.id,
      cardId: r.card_id,
      cardVersion: r.card_version,
      rating: r.rating,
      reviewedAt: r.reviewed_at,
      durationMs: r.duration_ms,
      day: r.day,
    })),
    cardStates: (cardStates.results as Row[]).map((r) => ({
      cardId: r.card_id,
      cardVersion: r.card_version,
      dueAt: r.due_at,
      stability: r.stability,
      difficulty: r.difficulty,
      reps: r.reps,
      lapses: r.lapses,
      lastReviewAt: r.last_review_at,
    })),
    achievements: (achievements.results as Row[]).map((r) => ({ achievementId: r.achievement_id, earnedAt: r.earned_at, seenAt: r.seen_at })),
    challengeAttempts: (challenges.results as Row[]).map((r) => ({
      // A challenge started but not sent has only startedAt.
      day: r.day,
      startedAt: r.started_at,
      score: r.score,
      correct: r.correct,
      perfect: r.perfect === null ? null : r.perfect === 1,
      totalMs: r.total_ms,
      results: r.results === null ? null : (JSON.parse(String(r.results)) as unknown),
      submittedAt: r.submitted_at,
      localDay: r.local_day,
    })),
    game: await exportGame(DB, user.id),
    // Lessons and roadmap guides read, with when.
    lessonReads: (await DB.prepare('SELECT lesson_id, read_at FROM lesson_reads WHERE user_id = ? ORDER BY read_at, lesson_id').bind(user.id).all<Row>()).results.map((r) => ({
      lessonId: r.lesson_id,
      readAt: r.read_at,
    })),
    // Mock interviews finished on your own, as the browser sent them.
    soloInterviews: await exportSoloInterviews(DB, user.id),
    // Known mistakes failed practice runs matched, the newest per problem and mistake.
    practiceMistakes: await exportMistakes(DB, user.id),
    interviewPlan: await exportInterviewPlan(DB, user.id),
    // The mastery certificate (Max) and whether embeds show Proschi's branding (Pro).
    ...(await exportCertificate(ctx.env, user.id)),
    // Short links: the diagram of each; the preview image is at imageUrl.
    shares: await exportShares(DB, user.id, new URL(request.url).origin),
    // The editor's diagrams kept by cloud sync, with tombstones of deleted ones (kept 30 days).
    documents: await exportDocuments(DB, user.id),
    // Their tagged versions, with content; deleted ones as tombstones (tag and seq kept, content cleared).
    documentVersions: await exportVersions(DB, user.id),
    // Live share links of those diagrams (Pro), revoked ones too.
    documentShares: await exportDocumentShares(DB, user.id, new URL(request.url).origin),
    // Email reminders: the address and its settings; null without one.
    emailReminders: await exportEmailPrefs(DB, user.id),
    emailSignIn: await exportEmailSignIn(DB, user.id),
    // Product news (on or off), the GitHub or Google contact address, and the admin campaigns that reached the account.
    news: await exportNews(DB, user.id),
    // The Polar customer and subscription (no card data is ever stored); null before a purchase.
    billing: await exportBilling(DB, user.id),
    // Polar's webhook deliveries about this account in the last 90 days: when, the event type and what was done (no payload).
    billingWebhooks: await exportBillingWebhooks(DB, user.id),
    // The credit ledger: each grant, top-up, charge and revoke, and the admin's grants and revokes.
    credits: await exportCredits(DB, user.id),
    // What each paid action was charged, in credits.
    creditCharges: await exportCharges(DB, user.id),
    // AI interviews: each session with its verdict and, for 90 days, its transcript.
    aiInterviews: await exportInterviews(DB, user.id),
    // Design partner chats, each with its turns and proposed changes, for 90 days after its last turn.
    partnerSessions: await exportPartnerSessions(ctx.env, user.id),
    // The AI roadmap's picks (Pro): the next steps picked after an interview or a review, each with its reason.
    roadmapRecs: await exportRoadmapRecs(DB, user.id),
    // The job being prepared for (Pro): what was read out of its posting, which is not kept.
    jobPrep: await exportJobPrep(DB, user.id),
    // Messages sent with Send feedback, with their context and, if attached, the diagram (the screenshots' type and size; the operator's notes stay out).
    feedback: await exportFeedback(DB, user.id),
  };
  return json(body, 200, { ...NO_STORE, 'Content-Disposition': 'attachment; filename="proschi-data.json"' });
}

/**
 * The upsert of one run of `source` on `problem`. Progress carries the
 * simulation's and the problem's version: a (not imported) run after either
 * changed starts the problem's runs, solve and best designs over, since they
 * were measured against what no longer exists. `day` (the user's local date)
 * is kept as the day of the first verified solve, for the streak; it is
 * history, so a version change does not reset it, and imported solves have
 * none. The best designs' cost and p99 only ever come from `verdict`, the
 * server's own run of the tests, and keep when each was first reached (the
 * per-problem boards' tie-break): a later design only replaces one it beats.
 */
function upsertProgress(
  env: Env,
  userId: string,
  problem: Problem,
  source: string,
  verdict: Verdict | undefined,
  imported: boolean,
  day?: string,
): D1PreparedStatement {
  const solved = verdict?.solved === true;
  const t = now();
  const stale = '(NOT ?10 AND (sim_version <> excluded.sim_version OR problem_version <> excluded.problem_version))';
  return env.DB.prepare(
    `INSERT INTO progress (user_id, problem_id, runs, source, first_run_at, updated_at, solved_at, runs_to_solve, best_cost_usd, best_p99_ms, sim_version, problem_version, solved_day, best_cost_at, best_p99_at)
     VALUES (?1, ?2, 1, ?3, ?4, ?4, ?5, ?6, ?7, ?8, ?11, ?12, ?13, CASE WHEN ?7 IS NULL THEN NULL ELSE ?4 END, CASE WHEN ?8 IS NULL THEN NULL ELSE ?4 END)
     ON CONFLICT (user_id, problem_id) DO UPDATE SET
       runs = CASE WHEN ${stale} THEN 1 ELSE runs + ?9 END,
       source = CASE WHEN ?10 THEN COALESCE(source, excluded.source) ELSE excluded.source END,
       first_run_at = CASE WHEN ${stale} THEN excluded.first_run_at ELSE first_run_at END,
       updated_at = excluded.updated_at,
       runs_to_solve = CASE WHEN ${stale} THEN excluded.runs_to_solve
         WHEN solved_at IS NULL AND excluded.solved_at IS NOT NULL AND NOT ?10 THEN runs + 1 ELSE runs_to_solve END,
       solved_at = CASE WHEN ${stale} THEN excluded.solved_at ELSE COALESCE(solved_at, excluded.solved_at) END,
       solved_day = CASE WHEN solved_at IS NULL THEN COALESCE(solved_day, excluded.solved_day) ELSE solved_day END,
       best_cost_at = CASE WHEN ${stale} THEN excluded.best_cost_at
         WHEN excluded.best_cost_usd IS NOT NULL AND (best_cost_usd IS NULL OR excluded.best_cost_usd < best_cost_usd) THEN excluded.updated_at ELSE best_cost_at END,
       best_p99_at = CASE WHEN ${stale} THEN excluded.best_p99_at
         WHEN excluded.best_p99_ms IS NOT NULL AND (best_p99_ms IS NULL OR excluded.best_p99_ms < best_p99_ms) THEN excluded.updated_at ELSE best_p99_at END,
       best_cost_usd = CASE WHEN ${stale} THEN excluded.best_cost_usd
         ELSE MIN(COALESCE(best_cost_usd, excluded.best_cost_usd), COALESCE(excluded.best_cost_usd, best_cost_usd)) END,
       best_p99_ms = CASE WHEN ${stale} THEN excluded.best_p99_ms
         ELSE MIN(COALESCE(best_p99_ms, excluded.best_p99_ms), COALESCE(excluded.best_p99_ms, best_p99_ms)) END,
       sim_version = CASE WHEN ${stale} THEN excluded.sim_version ELSE sim_version END,
       problem_version = CASE WHEN ${stale} THEN excluded.problem_version ELSE problem_version END
     RETURNING runs, source, solved_at, solved_day, runs_to_solve, best_cost_usd, best_p99_ms`,
  ).bind(
    userId,
    problem.id,
    source,
    t,
    solved ? t : null,
    solved && !imported ? 1 : null,
    solved ? (verdict.costUsd ?? null) : null,
    solved ? (verdict.p99Ms ?? null) : null,
    imported ? 0 : 1,
    imported ? 1 : 0,
    SIM_VERSION,
    problem.version ?? 1,
    solved && !imported ? (day ?? utcDay(t)) : null,
  );
}


/**
 * POST /api/problems/<id>/runs {source, solved, imported?, day?}: records a
 * test run of `source`. When the page says it solved the problem, the server
 * runs the tests itself and records the solve only if they all pass.
 * `imported` marks progress uploaded from the browser on first sign-in: it
 * does not count as a run, does not replace a design already stored, and its
 * solve is left out of the attempts-to-solve statistic and the streak. `day`
 * is the client's local date, kept as the day of the first solve.
 */
export async function recordRun(request: Request, ctx: Ctx, problemId: string): Promise<Response> {
  const user = await requireUser(request, ctx);
  const problem = findProblem(problemId);
  if (!problem) throw new HttpError(404, `No problem called ${problemId}`);
  const body = await readJson(request);
  if (typeof body.source !== 'string') throw new HttpError(400, 'source must be a string');
  if (body.source.length > MAX_SOURCE) throw new HttpError(413, 'source is too long');
  if (typeof body.solved !== 'boolean') throw new HttpError(400, 'solved must be true or false');
  const imported = body.imported === true;
  const day = runDay(body.day, now());

  await rateLimit(ctx.env.RUN_LIMITER, user.id, 'Too many test runs; wait a minute');

  const verdict: Verdict | undefined = body.solved ? verify(problem, body.source) : undefined;
  const row = await upsertProgress(ctx.env, user.id, problem, body.source, verdict, imported, day).first<Omit<ProgressRow, 'problem_id'>>();
  if (!row) throw new Error('progress upsert returned no row');
  // A first verified solve counts as a usage metric: this run set
  // runs_to_solve, so it equals the runs. Imported solves have none (the page
  // counted them when they happened, signed out).
  if (verdict?.solved && !imported && row.runs_to_solve !== null && row.runs_to_solve === row.runs) await countServerEvent(ctx, 'problem_solve');
  // A first run or a solve changes the problem's stats and boards: drop their
  // cached answers, so the page's refetch right after this run includes it.
  if (verdict?.solved || row.runs === 1) {
    const keys = [`problem/${problemId}`, ...BOARD_METRICS.map((m) => `problem-board/${problemId}/${m}`)];
    await Promise.all(keys.map((key) => caches.default.delete(cacheKey(key))));
  }
  return json({ progress: entryOf(row), ...(verdict ? { verdict } : {}) }, 200, NO_STORE);
}

/**
 * DELETE /api/problems/<id>/source: forgets the design stored for the
 * problem, when the learner resets it to start over. Everything else stays:
 * runs, the solve and its day, the best designs and the stats.
 */
export async function clearSource(request: Request, ctx: Ctx, problemId: string): Promise<Response> {
  const user = await requireUser(request, ctx);
  if (!findProblem(problemId)) throw new HttpError(404, `No problem called ${problemId}`);
  await ctx.env.DB.prepare('UPDATE progress SET source = NULL WHERE user_id = ? AND problem_id = ?').bind(user.id, problemId).run();
  return new Response(null, { status: 204 });
}

/**
 * POST /api/me/import {items: [{problemId, source, solved}]}: the browser's
 * progress on first sign-in, in one request, imported as recordRun does with
 * `imported`. Unknown problems are skipped and listed in `skipped`.
 */
export async function importProgress(request: Request, ctx: Ctx): Promise<Response> {
  const user = await requireUser(request, ctx);
  const body = await readJson(request, MAX_IMPORT_BODY);
  const items = body.items;
  if (!Array.isArray(items)) throw new HttpError(400, 'items must be a list');
  if (items.length > problemIds().length) throw new HttpError(413, `At most ${problemIds().length} items`);
  const valid: { problemId: string; source: string; solved: boolean }[] = [];
  for (const item of items as Record<string, unknown>[]) {
    if (!item || typeof item.problemId !== 'string' || typeof item.source !== 'string' || typeof item.solved !== 'boolean') {
      throw new HttpError(400, 'Each item must be {problemId, source, solved}');
    }
    if (item.source.length > MAX_SOURCE) throw new HttpError(413, `The source for ${item.problemId} is too long`);
    valid.push({ problemId: item.problemId, source: item.source, solved: item.solved });
  }

  await rateLimit(ctx.env.IMPORT_LIMITER, user.id, 'Too many uploads; wait a minute');

  const statements: D1PreparedStatement[] = [];
  const skipped: string[] = [];
  const seen = new Set<string>();
  for (const { problemId, source, solved } of valid) {
    const problem = findProblem(problemId);
    if (!problem || seen.has(problemId)) {
      skipped.push(problemId);
      continue;
    }
    seen.add(problemId);
    statements.push(upsertProgress(ctx.env, user.id, problem, source, solved ? verify(problem, source) : undefined, true));
  }
  if (statements.length) await ctx.env.DB.batch(statements);
  return json({ imported: statements.length, skipped }, 200, NO_STORE);
}
