import { SIM_VERSION } from '../../frontend/src/sim/version';
import { getActivity } from './activity';
import {
  adjustCredits,
  adminRevokeDocumentShare,
  blockUser,
  compUser,
  deleteAdminShare,
  deleteUser,
  deleteUserEmail,
  endComp,
  getAi,
  getBilling,
  getHealth,
  getOverview,
  getTrends,
  getUser,
  listAdminShares,
  listAudit,
  listDocumentShares,
  listEvents,
  listUserCredits,
  listUsers,
  listWebhooks,
  patchUser,
  signOutUser,
  unblockUser,
} from './admin';
import { addPasskey, addPasskeyOptions, adminLogout, adminStatus, deletePasskey, listPasskeys, login as adminLogin, loginOptions, revokeAdminSessions, setup as adminSetup, setupOptions } from './adminAuth';
import { getAchievements, markAchievementsSeen } from './achievements';
import { listAppSignIns, revoke, token } from './apptokens';
import { insufficientScope, tokenRoute } from './scopes';
import { getCardState, postCardReviews } from './cards';
import { getGameLeaderboard, getGameMe, postGameBuy, postGameEquip, postGameRun, postGameSubmit, postGameSync } from './game';
import { getChallengeLeaderboard, getChallengeToday, postChallengeAttempt, postChallengeStart } from './challenge';
import { configuredProviders, finishLogin, isProvider, logout, revokeAllSessions, startLogin, unlinkIdentity } from './auth';
import { confirm as confirmEmailLogin, emailSignInAvailable, emailStatus, login as emailLogin, resend as resendConfirmation, reset as resetPassword, resetRequest, signup as emailSignup, startEmailLogin } from './emailAuth';
import { turnstileSiteKey } from './turnstile';
import { getSignups, getUserSignIn } from './adminSignups';
import { getCfUsage } from './cfUsage';
import { createContext, type Ctx } from './context';
import { hourlyCron } from './cron';
import {
  campaignAudience,
  cancelCampaign,
  createCampaign,
  getAnnouncement,
  getCampaign,
  getNews,
  listCampaigns,
  markAnnouncement,
  newsUnsubscribe,
  newsUnsubscribePage,
  previewCampaign,
  putNews,
  resumeCampaign,
  sendCampaign,
  testCampaign,
  updateCampaign,
} from './campaigns';
import { deleteAllDocuments, deleteDocument, getLimits, listDocuments, putDocument } from './documents';
import { createDocumentShare, getDocumentShare, getSharedDocument, revokeDocumentShare, shareViewPage } from './documentShares';
import { recordThrottled, routeOf } from './events';
import type { FeatureRoute, OpenRoute } from './features';
import { getMetricsSummary, postMetrics } from './metrics';
import type { Env } from './env';
import { assertSameOrigin, bearerToken, errorResponse, HttpError, json, withSecurityHeaders } from './http';
import { errorText, log } from './log';
import { clearSource, deleteMe, exportMe, getMe, importProgress, recordRun, updateMe } from './progress';
import { postLessonsRead } from './lessons';
import { postSoloInterviews, soloInterviewHistory } from './soloInterviews';
import { getMistakes, postMistakes } from './mistakes';
import { deleteInterviewPlan, getInterviewPlan, putInterviewPlan } from './interviewPlan';
import { confirmEmail, confirmPage, deleteEmail, getEmailPrefs, patchEmail, putEmail, unsubscribe, unsubscribePage } from './reminders';
import { impressum } from './legal';
import { getPublicProfile } from './profile';
import { servePublicProfile } from './profilePage';
import { getCertificate, getEmbeds, getMyCertificate, putEmbeds, putMyCertificate, serveCertificate } from './certificates';
import { createShare, deleteShare, getShare, listShares, oembed, shareImage, sharePage } from './shares';
import { getLeaderboard, getProblemLeaderboard, getProblemStats, getStats } from './stats';
import { createVersion, deleteVersion, getVersion, listVersions, resolveVersion } from './versions';
import { changePlan, createCheckout, createPortal, getPlan, webhook as billingWebhook } from './billing';
import { getEstimates, getUsage } from './meter';
import { finishInterview, getInterview, interviewHistory, interviewReport, interviewTurn, listInterviews, startInterview } from './interviews';
import { createPartnerSession, decidePartnerChange, getPartnerSession, postPartnerTurn } from './partner';
import { createJobPrep, deleteJobPrep, getJobPrep } from './jobPrep';
import { getRoadmapNext } from './roadmap';
import { transcribe } from './voice';
import { deleteFeedback, getFeedback, getFeedbackFile, listFeedback, patchFeedback, postFeedback } from './feedback';

/**
 * proschi.app: the site (frontend/dist, served as static assets without
 * running this code) and, under /api and /auth, the API (backend/README.md):
 *
 *   GET    /auth/providers                  sign-in providers on offer
 *   GET    /auth/<provider>/start?return=   → the provider's sign-in page (&link=1: add it to the signed-in account)
 *   GET    /auth/<provider>/callback        → the return path, signed in (session cookie)
 *   GET    /auth/<provider>/start?client=app&redirect_uri=&code_challenge=&code_challenge_method=S256[&state=]
 *                                           a native app's sign-in: the callback → redirect_uri?code=
 *   POST   /auth/token {grant_type, code, code_verifier | refresh_token}   an app's bearer tokens
 *   POST   /auth/revoke {token}             ends an app's sign-in
 *   POST   /auth/logout
 *   GET    /auth/email/start?return=[&link=1]  → /signin/, the email sign-in page (src/emailAuth.ts)
 *   POST   /auth/email/signup | confirm | login | resend | reset-request | reset;  GET /auth/email/status
 *   GET    /api/health                      the Worker and D1 answer
 *   GET    /api/me                          account and progress
 *   PATCH  /api/me {displayName?, publicProfile?, dailyGoal?}
 *   DELETE /api/me
 *   GET    /api/me/export                   everything stored about the user, as a download
 *   GET    /api/me/export?view=progress     the learning data alone, for a spreadsheet: Pro (402 plan_required; src/progressExport.ts)
 *   GET    /api/me/certificate, PUT {public}   the mastery certificate: on is Max (402), off any plan (src/certificates.ts)
 *   GET    /api/certificates/<id>           a certificate, public (404 when off)
 *   GET    /api/me/embeds, PUT {branding}   Proschi's branding on the account's embeds: hiding it is Pro (402)
 *   GET    /api/me/activity?day=YYYY-MM-DD  daily goal, streak, weekly recap and each day's activity
 *   GET    /api/me/email                    email reminders: the address and settings ({email: null} without one)
 *   PUT    /api/me/email {email, timeZone, streak?, cards?, recap?}   sets the address (a new one gets a confirmation email)
 *   PATCH  /api/me/email {streak?, cards?, recap?, timeZone?, resume?}   which reminders; resume: true after a pause
 *   DELETE /api/me/email                    removes the address
 *   GET    /api/email/confirm?token=        the confirmation link's page; POST confirms
 *   GET    /api/email/unsubscribe?token=    the unsubscribe link's page; POST unsubscribes (one-click, RFC 8058, no session)
 *   GET    /api/me/news, PUT {on}           product news on or off (src/campaigns.ts)
 *   GET    /api/me/announcement             the admin's newest announcement to show; POST …/<id>/dismiss | click
 *   GET    /api/news/unsubscribe?token=     the "Stop product news" link's page; POST stops it (one-click, no session)
 *   POST   /api/me/import {items}           the browser's progress, on first sign-in
 *   POST   /api/me/lessons {ids}            lessons and roadmap guides read
 *   POST   /api/me/interviews/solo {sessions}   mock interviews finished on your own (src/soloInterviews.ts)
 *   GET    /api/me/interviews/solo          those kept, newest first, with what each did: Pro (402 plan_required)
 *   GET    /api/me/mistakes, POST {mistakes}   known mistakes failed practice runs matched, for the retry step (src/mistakes.ts)
 *   GET    /api/me/interview-plan           the interview-date plan's date and minutes: Max (402 plan_required; src/interviewPlan.ts)
 *   PUT    /api/me/interview-plan {date, minutes, start, today?}   sets it, with today's list for the reminder: Max
 *   DELETE /api/me/interview-plan           removes it
 *   GET    /api/me/achievements?day=        every badge with its progress, and the skill map (stores newly earned badges)
 *   POST   /api/me/achievements/seen {ids?} marks earned badges as celebrated
 *   GET    /api/me/documents?since=<ms>     the editor's synced diagrams changed since (tombstones too), {documents, cursor}
 *   PUT    /api/me/documents/<id> {name, source, imports?, baseVersion}   saves one (409 {document} when it changed since)
 *   DELETE /api/me/documents/<id>?baseVersion=   leaves a tombstone (409 {document} when it changed since)
 *   DELETE /api/me/documents                 every synced diagram of the account
 *   POST   /api/me/documents/<id>/versions {tag, note?, documentVersion}   tags an immutable version (409 stale|tag_taken|version_limit)
 *   GET    /api/me/documents/<id>/versions   its versions, newest first
 *   GET    /api/me/documents/<id>/versions/<tag|latest>   one, with its content
 *   DELETE /api/me/documents/<id>/versions/<tag>   deletes one (its tag stays taken)
 *   GET    /api/me/versions/resolve?name=&tag=   a cloud reference by diagram name and tag (409 ambiguous_name)
 *   GET    /api/me/documents/<id>/share     its live share link, or null (src/documentShares.ts)
 *   POST   /api/me/documents/<id>/share     makes one, Pro only (402 plan_required)
 *   DELETE /api/me/documents/<id>/share     revokes it
 *   GET    /api/share/<token>               a live share link's diagram (no sign-in, no owner named)
 *   GET    /api/me/limits                   the account's plan, its limits and what it uses
 *   GET    /api/me/plan                     plan, subscription (status, renewal), limits, credits and features
 *   POST   /api/billing/checkout {product: pro_monthly|pro_yearly|max_monthly|max_yearly|credits_1000}   a Polar checkout: {url} (409 has_subscription; 501 without Polar set up)
 *   POST   /api/billing/change-plan {product}   switches the active subscription's product (Pro↔Max, monthly↔yearly): {ok, plan, effective}
 *   GET    /api/credits/estimates           what each paid action usually costs, in credits
 *   GET    /api/credits/usage?limit=50      the account's charges, newest first
 *   POST   /api/billing/portal              Polar's customer portal for the user: {url}
 *   POST   /api/billing/webhook             Polar's signed events (Standard Webhooks; no session, no Origin)
 *   GET    /api/me/apps                     the app and CLI sign-ins, with their scopes (src/scopes.ts)
 *   POST   /api/me/sessions/revoke-all      sign out everywhere
 *   DELETE /api/me/identities/<provider>    unlink a sign-in
 *   POST   /api/problems/<id>/runs {source, solved, imported?, day?}
 *   DELETE /api/problems/<id>/source        forget the stored design (a reset); the solve and runs stay
 *   GET    /api/problems/<id>/leaderboard?metric=cost|p99   the problem's top 10 who opted in, by cheapest or fastest passing design (+ your rank, signed in)
 *   GET    /api/stats                       every problem's summary
 *   GET    /api/stats/<id>                  one problem's distributions (+ yours, signed in)
 *   GET    /api/leaderboard                 users who opted in, by problems solved (with their public ids)
 *   GET    /api/users/<id>/profile          a public profile (404 unless the user opted in)
 *   GET    /api/cards/state?day=YYYY-MM-DD   card review states (+ that day's counts)
 *   POST   /api/cards/reviews {reviews}     up to 200 card reviews; answers the cards' new states
 *   GET    /api/challenge/today             the daily challenge's cards (+ your attempt and challenge streak, signed in)
 *   POST   /api/challenge/today/start {day?}            records when the first card was shown (once per user and day)
 *   POST   /api/challenge/today/attempt {answers, day?, localDay?}   grades, scores and keeps your first attempt of the day
 *   GET    /api/challenge/leaderboard?day=  the day's top 20 who opted in, with their public ids (+ your rank, signed in)
 *   GET    /api/game/me                     Scale or Fail: your progress, best scores and today's daily run
 *   POST   /api/game/runs {mode, scenario?, ascension?}   starts a ranked run: {runId, setup} (the server picks the seed)
 *   POST   /api/game/runs/<id>/submit {actions, day?}   replays the run and keeps its score (once)
 *   POST   /api/game/buy {id}               spends Blueprints on an unlock or a perk level
 *   POST   /api/game/equip {perks}          the perks to take into runs
 *   POST   /api/game/sync {events}          runs, purchases and perks from signed out, replayed in order
 *   GET    /api/game/leaderboard?scenario=&ascension= | ?day=   top 20 who opted in (+ your rank, signed in)
 *   POST   /api/shares {source, imports?, image?}   a short link to a diagram, with a preview PNG: {id, url, …}
 *   GET    /api/shares/<id>                 a short link's diagram (no sign-in needed)
 *   DELETE /api/shares/<id>                 the owner deletes one
 *   GET    /api/me/shares                   the user's short links
 *   GET    /api/oembed?url=                 oEmbed for a short link
 *   POST   /api/interviews {problem, minutes, replace?, deep?}   starts an AI interview, holding its verdict's credits (402 no_credits, or plan_required for deep off Max; 409 active_session; 501 without the AI key)
 *   POST   /api/interviews/<id>/turn {message, design?, advance?}   the interviewer's reply as Server-Sent Events, then the hint and grade
 *   POST   /api/interviews/<id>/finish     the verdict: pass or fail, scores per skill, what went well and wrong, next steps
 *   GET    /api/interviews/<id>            one session with its transcript, to resume
 *   GET    /api/interviews                 the user's sessions and the credits left
 *   GET    /api/interviews/history         verdict summaries with skill scores, newest first: all on Pro, the latest only on free
 *   GET    /api/interviews/<id>/report     a finished session's printable report, Max (402 plan_required)
 *   POST   /api/partner/sessions {context, deep?}   a Design partner chat: {id} (409 interview_active; 501 without the AI key)
 *   GET    /api/partner/sessions/<id>      the chat with its turns
 *   POST   /api/partner/sessions/<id>/turns {intent, message, source, files?, changeId?}   one turn: {turn, credits} (402 no_credits, 409 turn_in_progress)
 *   POST   /api/partner/sessions/<id>/changes/<changeId> {decision}   accepted or rejected: 204
 *   GET    /api/roadmap/next[?interview=]  the AI roadmap's next 3 picks, Pro (402 plan_required, 501 without the AI key)
 *   GET    /api/roadmap/job                preparing for a job, Pro: what its posting asks for and what to do (POST {posting} reads one, charged in credits; DELETE removes it, any plan)
 *   GET    /s/<id>                          a short link: preview meta tags, then the editor
 *   GET    /s/<id>.png                      its preview image (→ /og.png without one)
 *   POST   /api/metrics {event} | {events}  anonymous daily usage counts (allow-listed event names, no identifiers)
 *   GET    /api/metrics/summary?days=30     the daily counts; only with X-Metrics-Token (404 without METRICS_TOKEN set)
 *   POST   /api/feedback                    a message to the operator (multipart, screenshots too; src/feedback.ts)
 *   POST   /api/voice/transcribe?seconds=   a chunk of recorded audio as text, Workers AI Whisper, metered in credits (src/voice.ts)
 *   …      /api/admin/*                     the admin panel: passkey sign-in (src/adminAuth.ts) and its data (src/admin.ts)
 *
 * and, outside the API, public profiles at addresses of their own (src/profilePage.ts):
 *
 *   GET    /u/<id>                          the practice page showing the profile, with its title and image in the meta tags
 *   GET    /u/<id>.png                      the profile's Open Graph card (1200×630)
 *
 * and the read-only page of a live share link (src/documentShares.ts):
 *
 *   GET    /share/<token>                   frontend/share/, noindex
 */

/**
 * Every route under the paid paths (isPaidPath): each a requireFeature route
 * (src/features.ts), which names its feature, or an openRoute, which says
 * why it is open. Matched in order; `*` parts are passed to the handler.
 * test/paidRoutes.test.ts fails on a route here that is neither, and runs
 * each one with a free and a Pro account under every kind of credential.
 */
export const PAID_ROUTES: readonly (readonly [method: string, path: string, route: FeatureRoute<string[]> | OpenRoute<string[]>])[] = [
  ['POST', 'api/interviews', startInterview],
  ['GET', 'api/interviews', listInterviews],
  ['GET', 'api/interviews/history', interviewHistory],
  ['GET', 'api/interviews/*', getInterview],
  ['POST', 'api/interviews/*/turn', interviewTurn],
  ['POST', 'api/interviews/*/finish', finishInterview],
  ['GET', 'api/interviews/*/report', interviewReport],
  ['GET', 'api/roadmap/next', getRoadmapNext],
  ['GET', 'api/roadmap/job', getJobPrep],
  ['POST', 'api/roadmap/job', createJobPrep],
  ['DELETE', 'api/roadmap/job', deleteJobPrep],
  ['GET', 'api/me/documents/*/share', getDocumentShare],
  ['POST', 'api/me/documents/*/share', createDocumentShare],
  ['DELETE', 'api/me/documents/*/share', revokeDocumentShare],
  ['POST', 'api/partner/sessions', createPartnerSession],
  ['GET', 'api/partner/sessions/*', getPartnerSession],
  ['POST', 'api/partner/sessions/*/turns', postPartnerTurn],
  ['POST', 'api/partner/sessions/*/changes/*', decidePartnerChange],
] as const;

/** /api/interviews*, /api/review* (retired, so 404), /api/roadmap*, /api/partner* and /api/me/documents/<id>/share: dispatched only through PAID_ROUTES. */
export function isPaidPath(parts: string[]): boolean {
  if (parts[0] !== 'api') return false;
  if (parts[1] === 'interviews' || parts[1] === 'review' || parts[1] === 'roadmap' || parts[1] === 'partner') return true;
  return parts[1] === 'me' && parts[2] === 'documents' && parts[4] === 'share';
}

const wildcards = (path: string, parts: string[]): string[] => path.split('/').flatMap((p, i) => (p === '*' ? [parts[i]] : []));

async function route(request: Request, ctx: Ctx, pathname: string): Promise<Response> {
  const { env } = ctx;
  const method = request.method;
  const parts = pathname.split('/').filter(Boolean);
  const is = (m: string, ...path: string[]) => method === m && parts.length === path.length && path.every((p, i) => p === '*' || p === parts[i]);
  // The email links' POSTs carry their only credential in the token and never read the session, so they skip the
  // same-origin check: mail clients send one-click unsubscribes (RFC 8058) from their own servers, and the confirm
  // page's form arrives with `Origin: null` (its Referrer-Policy is no-referrer).
  if (is('POST', 'api', 'email', 'unsubscribe')) return unsubscribe(request, ctx);
  if (is('POST', 'api', 'news', 'unsubscribe')) return newsUnsubscribe(request, ctx);
  if (is('POST', 'api', 'email', 'confirm')) return confirmEmail(request, ctx);
  assertSameOrigin(request);
  // An app's or the CLI's bearer token reaches only the routes its scopes name (src/scopes.ts), checked here before any route.
  if (bearerToken(request) !== undefined) {
    const scope = tokenRoute(method, parts);
    if (scope === undefined) throw insufficientScope();
    ctx.tokenScope = scope;
  }

  // The paid paths go only to PAID_ROUTES: each route there says the feature it needs, or why it is open.
  if (isPaidPath(parts)) {
    const paid = PAID_ROUTES.find(([m, path]) => is(m, ...path.split('/')));
    if (!paid) return errorResponse(404, 'Not found');
    return paid[2](request, ctx, ...wildcards(paid[1], parts));
  }
  if (is('GET', 'auth', 'providers')) {
    const providers = [...configuredProviders(env), ...(emailSignInAvailable(env) ? ['email'] : [])];
    const siteKey = turnstileSiteKey(env);
    return json({ providers, ...(siteKey ? { turnstileSiteKey: siteKey } : {}) }, 200, { 'Cache-Control': 'public, max-age=300' });
  }
  if (is('GET', 'auth', 'email', 'start')) return startEmailLogin(request);
  if (is('POST', 'auth', 'email', 'signup')) return emailSignup(request, ctx);
  if (is('POST', 'auth', 'email', 'confirm')) return confirmEmailLogin(request, ctx);
  if (is('POST', 'auth', 'email', 'login')) return emailLogin(request, ctx);
  if (is('POST', 'auth', 'email', 'resend')) return resendConfirmation(request, ctx);
  if (is('POST', 'auth', 'email', 'reset-request')) return resetRequest(request, ctx);
  if (is('POST', 'auth', 'email', 'reset')) return resetPassword(request, ctx);
  if (is('GET', 'auth', 'email', 'status')) return emailStatus(request, ctx);
  if ((is('GET', 'auth', '*', 'start') || is('GET', 'auth', '*', 'callback')) && isProvider(parts[1])) {
    return parts[2] === 'start' ? startLogin(request, ctx, parts[1]) : finishLogin(request, ctx, parts[1]);
  }
  if (is('POST', 'auth', 'logout')) return logout(request, ctx);
  if (is('POST', 'auth', 'token')) return token(request, ctx);
  if (is('POST', 'auth', 'revoke')) return revoke(request, ctx);
  if (is('GET', 'api', 'health')) return health(ctx);
  if (is('GET', 'api', 'me')) return getMe(request, ctx);
  if (is('PATCH', 'api', 'me')) return updateMe(request, ctx);
  if (is('DELETE', 'api', 'me')) return deleteMe(request, ctx);
  if (is('GET', 'api', 'me', 'export')) return exportMe(request, ctx);
  if (is('GET', 'api', 'me', 'certificate')) return getMyCertificate(request, ctx);
  if (is('PUT', 'api', 'me', 'certificate')) return putMyCertificate(request, ctx);
  if (is('GET', 'api', 'certificates', '*')) return getCertificate(ctx, parts[2]);
  if (is('GET', 'api', 'me', 'embeds')) return getEmbeds(request, ctx);
  if (is('PUT', 'api', 'me', 'embeds')) return putEmbeds(request, ctx);
  if (is('GET', 'api', 'me', 'activity')) return getActivity(request, ctx);
  if (is('GET', 'api', 'me', 'email')) return getEmailPrefs(request, ctx);
  if (is('PUT', 'api', 'me', 'email')) return putEmail(request, ctx);
  if (is('PATCH', 'api', 'me', 'email')) return patchEmail(request, ctx);
  if (is('DELETE', 'api', 'me', 'email')) return deleteEmail(request, ctx);
  if (is('GET', 'api', 'email', 'confirm')) return confirmPage(request, ctx);
  if (is('GET', 'api', 'email', 'unsubscribe')) return unsubscribePage(request, ctx);
  if (is('GET', 'api', 'news', 'unsubscribe')) return newsUnsubscribePage(request, ctx);
  if (is('GET', 'api', 'me', 'news')) return getNews(request, ctx);
  if (is('PUT', 'api', 'me', 'news')) return putNews(request, ctx);
  if (is('GET', 'api', 'me', 'announcement')) return getAnnouncement(request, ctx);
  if (is('POST', 'api', 'me', 'announcement', '*', 'dismiss')) return markAnnouncement(request, ctx, parts[3], 'dismiss');
  if (is('POST', 'api', 'me', 'announcement', '*', 'click')) return markAnnouncement(request, ctx, parts[3], 'click');
  if (is('POST', 'api', 'me', 'import')) return importProgress(request, ctx);
  if (is('POST', 'api', 'me', 'lessons')) return postLessonsRead(request, ctx);
  if (is('POST', 'api', 'me', 'interviews', 'solo')) return postSoloInterviews(request, ctx);
  if (is('GET', 'api', 'me', 'interviews', 'solo')) return soloInterviewHistory(request, ctx);
  if (is('GET', 'api', 'me', 'mistakes')) return getMistakes(request, ctx);
  if (is('POST', 'api', 'me', 'mistakes')) return postMistakes(request, ctx);
  if (is('GET', 'api', 'me', 'interview-plan')) return getInterviewPlan(request, ctx);
  if (is('PUT', 'api', 'me', 'interview-plan')) return putInterviewPlan(request, ctx);
  if (is('DELETE', 'api', 'me', 'interview-plan')) return deleteInterviewPlan(request, ctx);
  if (is('GET', 'api', 'me', 'achievements')) return getAchievements(request, ctx);
  if (is('POST', 'api', 'me', 'achievements', 'seen')) return markAchievementsSeen(request, ctx);
  if (is('GET', 'api', 'me', 'documents')) return listDocuments(request, ctx);
  if (is('DELETE', 'api', 'me', 'documents')) return deleteAllDocuments(request, ctx);
  if (is('GET', 'api', 'me', 'limits')) return getLimits(request, ctx);
  if (is('GET', 'api', 'me', 'plan')) return getPlan(request, ctx);
  if (is('POST', 'api', 'billing', 'checkout')) return createCheckout(request, ctx);
  if (is('POST', 'api', 'billing', 'change-plan')) return changePlan(request, ctx);
  if (is('POST', 'api', 'billing', 'portal')) return createPortal(request, ctx);
  if (is('GET', 'api', 'credits', 'estimates')) return getEstimates(request, ctx);
  if (is('GET', 'api', 'credits', 'usage')) return getUsage(request, ctx);
  if (is('POST', 'api', 'billing', 'webhook')) return billingWebhook(request, ctx);
  if (is('POST', 'api', 'me', 'documents', '*', 'versions')) return createVersion(request, ctx, parts[3]);
  if (is('GET', 'api', 'me', 'documents', '*', 'versions')) return listVersions(request, ctx, parts[3]);
  if (is('GET', 'api', 'me', 'documents', '*', 'versions', '*')) return getVersion(request, ctx, parts[3], parts[5]);
  if (is('DELETE', 'api', 'me', 'documents', '*', 'versions', '*')) return deleteVersion(request, ctx, parts[3], parts[5]);
  if (is('GET', 'api', 'me', 'versions', 'resolve')) return resolveVersion(request, ctx);
  if (is('GET', 'api', 'share', '*')) return getSharedDocument(ctx, parts[2]);
  if (is('PUT', 'api', 'me', 'documents', '*')) return putDocument(request, ctx, parts[3]);
  if (is('DELETE', 'api', 'me', 'documents', '*')) return deleteDocument(request, ctx, parts[3]);
  if (is('GET', 'api', 'me', 'apps')) return listAppSignIns(request, ctx);
  if (is('POST', 'api', 'me', 'sessions', 'revoke-all')) return revokeAllSessions(request, ctx);
  if (is('DELETE', 'api', 'me', 'identities', '*')) return unlinkIdentity(request, ctx, parts[3]);
  if (is('POST', 'api', 'problems', '*', 'runs')) return recordRun(request, ctx, parts[2]);
  if (is('DELETE', 'api', 'problems', '*', 'source')) return clearSource(request, ctx, parts[2]);
  if (is('GET', 'api', 'problems', '*', 'leaderboard')) return getProblemLeaderboard(request, ctx, parts[2]);
  if (is('GET', 'api', 'stats')) return getStats(ctx);
  if (is('GET', 'api', 'stats', '*')) return getProblemStats(request, ctx, parts[2]);
  if (is('GET', 'api', 'leaderboard')) return getLeaderboard(ctx);
  if (is('GET', 'api', 'users', '*', 'profile')) return getPublicProfile(ctx, parts[2]);
  if (is('GET', 'api', 'cards', 'state')) return getCardState(request, ctx);
  if (is('POST', 'api', 'cards', 'reviews')) return postCardReviews(request, ctx);
  if (is('GET', 'api', 'challenge', 'today')) return getChallengeToday(request, ctx);
  if (is('POST', 'api', 'challenge', 'today', 'start')) return postChallengeStart(request, ctx);
  if (is('POST', 'api', 'challenge', 'today', 'attempt')) return postChallengeAttempt(request, ctx);
  if (is('GET', 'api', 'challenge', 'leaderboard')) return getChallengeLeaderboard(request, ctx);
  if (is('GET', 'api', 'game', 'me')) return getGameMe(request, ctx);
  if (is('POST', 'api', 'game', 'runs')) return postGameRun(request, ctx);
  if (is('POST', 'api', 'game', 'runs', '*', 'submit')) return postGameSubmit(request, ctx, parts[3]);
  if (is('POST', 'api', 'game', 'buy')) return postGameBuy(request, ctx);
  if (is('POST', 'api', 'game', 'equip')) return postGameEquip(request, ctx);
  if (is('POST', 'api', 'game', 'sync')) return postGameSync(request, ctx);
  if (is('GET', 'api', 'game', 'leaderboard')) return getGameLeaderboard(request, ctx);
  if (is('POST', 'api', 'shares')) return createShare(request, ctx);
  if (is('GET', 'api', 'shares', '*')) return getShare(ctx, parts[2]);
  if (is('DELETE', 'api', 'shares', '*')) return deleteShare(request, ctx, parts[2]);
  if (is('GET', 'api', 'me', 'shares')) return listShares(request, ctx);
  if (is('GET', 'api', 'oembed')) return oembed(request, ctx);
  if ((method === 'GET' || method === 'HEAD') && parts.length === 2 && parts[0] === 's') {
    return parts[1].endsWith('.png') ? shareImage(request, ctx, parts[1].slice(0, -'.png'.length)) : sharePage(request, ctx, parts[1]);
  }
  if (is('POST', 'api', 'metrics')) return postMetrics(request, ctx);
  if (is('GET', 'api', 'metrics', 'summary')) return getMetricsSummary(request, ctx);
  if (is('POST', 'api', 'feedback')) return postFeedback(request, ctx);
  if (is('POST', 'api', 'voice', 'transcribe')) return transcribe(request, ctx);
  if (parts[0] === 'api' && parts[1] === 'admin') return adminRoute(request, ctx, is, parts);
  return errorResponse(404, 'Not found');
}

/** /api/admin/*: the admin panel (backend/README.md "Admin panel"). */
function adminRoute(request: Request, ctx: Ctx, is: (m: string, ...path: string[]) => boolean, parts: string[]): Promise<Response> | Response {
  const id = parts[3];
  if (is('GET', 'api', 'admin', 'status')) return adminStatus(request, ctx);
  if (is('POST', 'api', 'admin', 'setup', 'options')) return setupOptions(request, ctx);
  if (is('POST', 'api', 'admin', 'setup')) return adminSetup(request, ctx);
  if (is('POST', 'api', 'admin', 'login', 'options')) return loginOptions(request, ctx);
  if (is('POST', 'api', 'admin', 'login')) return adminLogin(request, ctx);
  if (is('POST', 'api', 'admin', 'logout')) return adminLogout(request, ctx);
  if (is('GET', 'api', 'admin', 'passkeys')) return listPasskeys(request, ctx);
  if (is('POST', 'api', 'admin', 'passkeys', 'options')) return addPasskeyOptions(request, ctx);
  if (is('POST', 'api', 'admin', 'passkeys')) return addPasskey(request, ctx);
  if (is('DELETE', 'api', 'admin', 'passkeys', '*')) return deletePasskey(request, ctx, id);
  if (is('POST', 'api', 'admin', 'sessions', 'revoke-all')) return revokeAdminSessions(request, ctx);
  if (is('GET', 'api', 'admin', 'overview')) return getOverview(request, ctx);
  if (is('GET', 'api', 'admin', 'trends')) return getTrends(request, ctx);
  if (is('GET', 'api', 'admin', 'health')) return getHealth(request, ctx);
  if (is('GET', 'api', 'admin', 'cf-usage')) return getCfUsage(request, ctx);
  if (is('GET', 'api', 'admin', 'users')) return listUsers(request, ctx);
  if (is('GET', 'api', 'admin', 'users', '*')) return getUser(request, ctx, id);
  if (is('GET', 'api', 'admin', 'users', '*', 'sign-in')) return getUserSignIn(request, ctx, id);
  if (is('GET', 'api', 'admin', 'signups')) return getSignups(request, ctx);
  if (is('PATCH', 'api', 'admin', 'users', '*')) return patchUser(request, ctx, id);
  if (is('DELETE', 'api', 'admin', 'users', '*')) return deleteUser(request, ctx, id);
  if (is('POST', 'api', 'admin', 'users', '*', 'block')) return blockUser(request, ctx, id);
  if (is('POST', 'api', 'admin', 'users', '*', 'unblock')) return unblockUser(request, ctx, id);
  if (is('POST', 'api', 'admin', 'users', '*', 'sign-out')) return signOutUser(request, ctx, id);
  if (is('DELETE', 'api', 'admin', 'users', '*', 'email')) return deleteUserEmail(request, ctx, id);
  if (is('GET', 'api', 'admin', 'shares')) return listAdminShares(request, ctx);
  if (is('DELETE', 'api', 'admin', 'shares', '*')) return deleteAdminShare(request, ctx, id);
  if (is('GET', 'api', 'admin', 'events')) return listEvents(request, ctx);
  if (is('GET', 'api', 'admin', 'audit')) return listAudit(request, ctx);
  if (is('GET', 'api', 'admin', 'users', '*', 'credits')) return listUserCredits(request, ctx, id);
  if (is('POST', 'api', 'admin', 'users', '*', 'credits')) return adjustCredits(request, ctx, id);
  if (is('POST', 'api', 'admin', 'users', '*', 'comp')) return compUser(request, ctx, id);
  if (is('POST', 'api', 'admin', 'users', '*', 'comp', 'end')) return endComp(request, ctx, id);
  if (is('GET', 'api', 'admin', 'billing')) return getBilling(request, ctx);
  if (is('GET', 'api', 'admin', 'ai')) return getAi(request, ctx);
  if (is('GET', 'api', 'admin', 'webhooks')) return listWebhooks(request, ctx);
  if (is('GET', 'api', 'admin', 'document-shares')) return listDocumentShares(request, ctx);
  if (is('DELETE', 'api', 'admin', 'document-shares', '*')) return adminRevokeDocumentShare(request, ctx, id);
  if (is('GET', 'api', 'admin', 'feedback')) return listFeedback(request, ctx);
  if (is('GET', 'api', 'admin', 'feedback', '*')) return getFeedback(request, ctx, id);
  if (is('PATCH', 'api', 'admin', 'feedback', '*')) return patchFeedback(request, ctx, id);
  if (is('DELETE', 'api', 'admin', 'feedback', '*')) return deleteFeedback(request, ctx, id);
  if (is('GET', 'api', 'admin', 'feedback', '*', 'files', '*')) return getFeedbackFile(request, ctx, id, parts[5]);
  if (is('GET', 'api', 'admin', 'campaigns')) return listCampaigns(request, ctx);
  if (is('POST', 'api', 'admin', 'campaigns')) return createCampaign(request, ctx);
  if (is('POST', 'api', 'admin', 'campaigns', 'audience')) return campaignAudience(request, ctx);
  if (is('POST', 'api', 'admin', 'campaigns', 'preview')) return previewCampaign(request, ctx);
  if (is('POST', 'api', 'admin', 'campaigns', 'test')) return testCampaign(request, ctx);
  if (is('GET', 'api', 'admin', 'campaigns', '*')) return getCampaign(request, ctx, id);
  if (is('PUT', 'api', 'admin', 'campaigns', '*')) return updateCampaign(request, ctx, id);
  if (is('POST', 'api', 'admin', 'campaigns', '*', 'send')) return sendCampaign(request, ctx, id);
  if (is('POST', 'api', 'admin', 'campaigns', '*', 'cancel')) return cancelCampaign(request, ctx, id);
  if (is('POST', 'api', 'admin', 'campaigns', '*', 'resume')) return resumeCampaign(request, ctx, id);
  return errorResponse(404, 'Not found');
}

/** GET /api/health: for the deploy's smoke test and uptime checks. */
async function health(ctx: Ctx): Promise<Response> {
  try {
    await ctx.env.DB.prepare('SELECT 1').first();
  } catch (e) {
    log('error', 'Health check: D1 failed', { requestId: ctx.requestId, error: errorText(e) });
    return errorResponse(503, 'Database unavailable');
  }
  return json({ ok: true, env: ctx.env.ENVIRONMENT ?? 'development', simVersion: SIM_VERSION }, 200, { 'Cache-Control': 'no-store' });
}

export default {
  async fetch(request, env, exec): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (/^\/impressum\/?$/.test(pathname)) return impressum(request, createContext(request, env, exec));
    // A live share link: the share page, which loads the diagram with GET /api/share/<token>.
    if ((request.method === 'GET' || request.method === 'HEAD') && /^\/share\/[A-Za-z0-9_-]{22}$/.test(pathname)) return shareViewPage(request, env.ASSETS);
    const page = pathname.startsWith('/u/') || pathname.startsWith('/c/');
    if (!page && !/^\/(api|auth|s)(\/|$)/.test(pathname)) return env.ASSETS.fetch(request);
    const started = Date.now();
    const ctx = createContext(request, env, exec);
    let response: Response;
    let error: string | undefined;
    /** A page or image of the site's (src/profilePage.ts), with the headers of one, not an API answer. */
    let pageResponse = false;
    try {
      if (page) {
        response = await (pathname.startsWith('/c/') ? serveCertificate(request, ctx) : servePublicProfile(request, ctx));
        pageResponse = true;
      } else response = await route(request, ctx, pathname);
    } catch (e) {
      if (e instanceof HttpError) response = errorResponse(e.status, e.message, e.headers);
      else {
        error = errorText(e);
        response = errorResponse(500, 'Internal error');
      }
    }
    // For the admin's health page (src/events.ts): the path only, no user id or IP, at most once a minute per path.
    if (error) {
      const route = routeOf(pathname);
      recordThrottled(env, exec, `500 ${route}`, 'error', 'server_error', error.split('\n')[0], { method: request.method, path: route, requestId: ctx.requestId, stack: error });
    } else if (response.status === 429) {
      const route = routeOf(pathname);
      recordThrottled(env, exec, `429 ${route}`, 'warn', 'rate_limited', `Rate limit hit on ${route}`, { method: request.method, path: route });
    }
    // The path only: the query of an OAuth callback holds the authorization code.
    log(error ? 'error' : 'info', 'request', {
      requestId: ctx.requestId,
      method: request.method,
      path: pathname,
      status: response.status,
      ms: Date.now() - started,
      ...(ctx.userId ? { userId: ctx.userId } : {}),
      ...(error ? { error } : {}),
    });
    if (pageResponse) {
      const out = new Response(response.body, response);
      out.headers.set('X-Request-Id', ctx.requestId);
      return out;
    }
    return withSecurityHeaders(response, ctx);
  },

  async scheduled(controller, env): Promise<void> {
    await hourlyCron(env, controller.scheduledTime);
  },
} satisfies ExportedHandler<Env>;
