import type { Trends, TrendPoint } from './api';
import { periods, sum } from './chartScale';

/** One step from a visit to a subscription. */
export interface Step {
  id: string;
  label: string;
  /** What one counts: a browser tab session, an account, a click. */
  unit: string;
  now: number;
  before: number;
}

type Day = TrendPoint & { counts: Record<string, number> };

const STEPS: { id: string; label: string; unit: string; of: (d: Day) => number }[] = [
  { id: 'landing', label: 'Home page opened', unit: 'sessions', of: (d) => d.counts.landing_view ?? 0 },
  { id: 'editor', label: 'Editor opened', unit: 'sessions', of: (d) => d.counts.editor_open ?? 0 },
  { id: 'edit', label: 'Diagram edited', unit: 'sessions', of: (d) => (d.counts.editor_edit_guest ?? 0) + (d.counts.editor_edit_member ?? 0) },
  { id: 'signup', label: 'Signed up', unit: 'accounts', of: (d) => d.signups },
  { id: 'pricing', label: 'Pricing opened', unit: 'sessions', of: (d) => d.counts.pricing_view ?? 0 },
  { id: 'checkout', label: 'Checkout started', unit: 'clicks', of: (d) => d.counts.checkout_start ?? 0 },
  { id: 'subscribed', label: 'Subscribed', unit: 'subscriptions', of: (d) => d.subscriptionsStarted },
];

const daysOf = (t: Trends): Day[] => t.points.map((p, i) => ({ ...p, counts: t.usage.days[i]?.counts ?? {} }));

/** Every step's total over the range and over the one before. */
export function usageSteps(trends: Trends): Step[] {
  const { current, previous } = periods(daysOf(trends), trends.days);
  return STEPS.map(({ of, ...step }) => ({ ...step, now: sum(current.map(of)), before: sum(previous.map(of)) }));
}

/** Every counted event's total over the range and over the one before, the most frequent first. */
export function eventTotals(trends: Trends): { event: string; now: number; before: number }[] {
  const { current, previous } = periods(daysOf(trends), trends.days);
  const total = (days: Day[], event: string) => sum(days.map((d) => d.counts[event] ?? 0));
  return trends.usage.events.map((event) => ({ event, now: total(current, event), before: total(previous, event) })).sort((a, b) => b.now - a.now);
}
