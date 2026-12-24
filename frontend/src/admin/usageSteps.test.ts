import { describe, expect, it } from 'vitest';
import type { Trends } from './api';
import { eventTotals, usageSteps } from './usageSteps';

/** 2 × 7 days: `now` on each of the last 7, `before` on each of the first 7. */
function trends(before: Record<string, number>, now: Record<string, number>, signups = 0): Trends {
  const points = Array.from({ length: 14 }, (_, i) => ({
    day: `2026-12-${String(i + 1).padStart(2, '0')}`,
    signups: i < 7 ? 0 : signups,
    active: 0,
    interviewsStarted: 0,
    interviewsFinished: 0,
    aiCostUsd: 0,
    topupOrders: 0,
    webhookFailures: 0,
    subscriptionsStarted: i === 13 ? 1 : 0,
    proSubscribers: 0,
  }));
  return { days: 7, from: points[0].day, to: points[13].day, points, usage: { events: ['export', 'editor_open'], days: points.map((p, i) => ({ day: p.day, counts: i < 7 ? before : now })) } };
}

describe('site usage', () => {
  it('sums each step over the range and the one before, edits as guests plus members', () => {
    const steps = usageSteps(trends({ editor_open: 1 }, { landing_view: 10, editor_open: 4, editor_edit_guest: 2, editor_edit_member: 1, pricing_view: 1 }, 2));
    expect(Object.fromEntries(steps.map((s) => [s.id, [s.now, s.before]]))).toEqual({
      landing: [70, 0],
      editor: [28, 7],
      edit: [21, 0],
      signup: [14, 0],
      pricing: [7, 0],
      checkout: [0, 0],
      subscribed: [1, 0],
    });
  });

  it('lists every event, the most frequent first', () => {
    expect(eventTotals(trends({ export: 5 }, { editor_open: 3, export: 1 }))).toEqual([
      { event: 'editor_open', now: 21, before: 0 },
      { event: 'export', now: 7, before: 35 },
    ]);
  });
});
