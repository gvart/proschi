import { getTrends, type Range } from './api';
import Chart from './Chart';
import { change } from './chartScale';
import { formatNumber, formatPercent, humanize } from './format';
import { useLoad } from './hooks';
import RangePicker from './RangePicker';
import { parseRange } from './range';
import { ErrorNote, PageHeader, Section, Skeleton } from './ui';
import { eventTotals, usageSteps } from './usageSteps';

/** The charts under the steps: two lines each, per day. */
const CHARTS = [
  { title: 'Editor opened', a: ['editor_open_guest', 'Guests'], b: ['editor_open_member', 'Signed in'] },
  { title: 'Diagram edited', a: ['editor_edit_guest', 'Guests'], b: ['editor_edit_member', 'Signed in'] },
  { title: 'Edited in Code or Visual', a: ['editor_edit_code', 'Code'], b: ['editor_edit_visual', 'Visual'] },
  { title: 'Pricing and checkout', a: ['pricing_view', 'Pricing opened'], b: ['checkout_start', 'Checkout started'] },
] as const;

/** "+25%" against the period before; "new" when nothing was counted then. */
function versus(now: number, before: number): string {
  if (now === before) return 'No change';
  const ratio = change(now, before);
  return ratio === null ? 'New' : `${ratio > 0 ? '+' : '−'}${Math.round(Math.abs(ratio) * 100)}%`;
}

/** A step's share of the visits: a few out of thousands is not "0%". */
const share = (ratio: number): string => (ratio > 0 && ratio < 0.001 ? '<0.1%' : formatPercent(ratio));

/**
 * What visitors do, signed in or not (docs/PRIVACY.md "Usage counts"): the
 * steps from a visit to a subscription, the editor by who and by mode, and
 * every count. Daily totals only, so a step is not the same people as the
 * one above it.
 */
export default function UsageTab({ range: param, onRange, onSignedOut }: { range?: string; onRange: (days: string) => void; onSignedOut: () => void }) {
  const range = parseRange(param);
  const { data, error, loading } = useLoad(() => getTrends(range), [range], onSignedOut);
  const refetching = loading && !!data;
  const days = data?.days ?? range;
  const steps = data ? usageSteps(data) : [];
  const visits = steps[0]?.now ?? 0;
  const most = Math.max(1, ...steps.map((s) => s.now));

  return (
    <>
      <PageHeader page="usage" actions={<RangePicker value={range} onChange={(r: Range) => onRange(String(r))} />} />
      <ErrorNote>{error}</ErrorNote>

      <Section title="From visit to subscription">
        {data ? (
          <ol className={`adm-steps${refetching ? ' adm-refetching' : ''}`}>
            {steps.map((s, i) => (
              <li key={s.id} className="adm-steps__row">
                <span className="adm-steps__label">{s.label}</span>
                <span className="adm-steps__track" aria-hidden="true">
                  <span style={{ width: `${(100 * s.now) / most}%` }} />
                </span>
                <span className="adm-steps__value">
                  <strong>{formatNumber(s.now)}</strong> <span className="adm-muted">{s.unit}</span>
                </span>
                <span className="adm-steps__note adm-muted">
                  {i > 0 && visits > 0 ? `${share(s.now / visits)} of home page visits · ` : ''}
                  {versus(s.now, s.before)} vs previous {days} days
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <Skeleton rows={7} what="the steps" />
        )}
        <p className="adm-footnote">
          Daily totals, not people followed from step to step: someone can open the editor without the home page. Edits, guests, pricing and checkout are counted
          since December 24, 2026. Browsers that ask not to be tracked are never counted, so the real numbers are higher.
        </p>
      </Section>

      <div className="adm-grid">
        {CHARTS.map(({ title, a, b }) => (
          <Section key={title} label={title}>
            {data ? (
              <Chart
                kind="line"
                summary="total"
                title={title}
                series={[a, b].map(([id, label]) => ({ id, label }))}
                points={data.usage.days.slice(-days).map((d) => ({ day: d.day, values: { [a[0]]: d.counts[a[0]] ?? 0, [b[0]]: d.counts[b[0]] ?? 0 } }))}
                empty="None counted in this range."
                refetching={refetching}
              />
            ) : (
              <Skeleton rows={6} what={title} />
            )}
          </Section>
        ))}
      </div>

      {data && (
        <Section title="Every count">
          <div className="adm-scroll">
            <table className="adm-table adm-table--compact adm-usage-counts">
              <thead>
                <tr>
                  <th scope="col">Event</th>
                  <th scope="col" className="adm-num">Last {days} days</th>
                  <th scope="col" className="adm-num">Previous {days} days</th>
                </tr>
              </thead>
              <tbody>
                {eventTotals(data).map((e) => (
                  <tr key={e.event}>
                    <td>{humanize(e.event)}</td>
                    <td className="adm-num">{formatNumber(e.now)}</td>
                    <td className="adm-num">{formatNumber(e.before)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}
    </>
  );
}
