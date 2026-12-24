import { useDeferredValue, useId, useMemo, useState } from 'react';
import { Check, Copy, Crosshair, Lock, Sparkles, Wrench } from 'lucide-react';
import type { ParseResult } from '../dsl/types';
import { Feature } from '../components/Feature';
import { useFeature, showsUpgrade } from '../components/featureState';
import UpgradeHint from '../components/UpgradeHint';
import { eyebrow, iconButton, outlineButton, primaryButton } from '../components/Playground/ui';
import { shortRps } from '../breaker/breaker';
import { track } from '../services/metrics';
import { formatAvailability, formatUsd } from '../sim/format';
import { costText, GROWTHS, holdsText, planFixes, planMarkdown, RISK_LABEL, URGENCY_LABEL, type Fix, type FixPlan, type Growth, type Risk } from './plan';

interface FixPlanPanelProps {
  source: string;
  /** Reads the design with its imports. */
  read: (source: string) => ParseResult;
  /** Writes a fix into the document (one undo takes it back). */
  onApply: (source: string) => void;
  /** Selects a component on the canvas. */
  onFocusNode?: (id: string) => void;
  onCopy: (text: string) => void;
}

/**
 * The fix plan in Results (fix_plan, Pro; docs/design/paid-plans.md P61):
 * what to change so that the design holds a growth in traffic, every change
 * simulated, ranked by urgency, risk and cost, and applied with a click.
 * Other plans see what the whole plan does and its first fix. All of it is
 * computed on the page, only once it is asked for.
 */
export default function FixPlanPanel(props: FixPlanPanelProps) {
  const [growth, setGrowth] = useState<Growth>();
  const heading = useId();
  const state = useFeature('fix_plan');
  // Nothing to offer: no plan to buy here, or the account is still loading.
  if (!state.ok && !showsUpgrade(state)) return null;
  const pick = (g: Growth) => {
    track('fixplan_open', { once: 'session' });
    setGrowth(g);
  };
  return (
    <section aria-labelledby={heading} data-testid="fix-plan" className="space-y-3 rounded-sm border-bw-1 border-ink bg-surface p-3 shadow-brutal-sm">
      <div>
        <h2 id={heading} className="flex items-center gap-1.5 font-semibold text-ink">
          <Wrench size={15} aria-hidden="true" />
          Fix plan
        </h2>
        <p className="mt-0.5 text-ink/80">What to change so that this design holds more traffic, in order, with what each change costs and risks.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Traffic to plan for">
        <span className="text-ink/80">Plan for</span>
        {GROWTHS.map((g) => (
          <button key={g} type="button" onClick={() => pick(g)} aria-pressed={growth === g} className={`${outlineButton} tabular-nums aria-pressed:bg-pop-yellow aria-pressed:text-on-accent`}>
            {g === 1 ? 'today’s traffic' : `×${g}`}
          </button>
        ))}
      </div>
      {growth !== undefined && <Plan {...props} growth={growth} />}
    </section>
  );
}

function Plan({ source, read, growth, ...rest }: FixPlanPanelProps & { growth: Growth }) {
  // Typing in the code stays smooth: the plan catches up after it.
  const settled = useDeferredValue(source);
  const plan = useMemo(() => planFixes(settled, growth, read), [settled, growth, read]);
  if (!plan) return <p className="text-ink/80">Fix the errors in the code first: the plan comes from the simulation.</p>;
  if (plan.fixes.length === 0 && plan.exposures.length === 0) {
    return (
      <p role="status" className="font-medium text-pass-ink">
        Nothing to fix: it holds {shortRps(plan.rps * plan.growth)} requests a second with room to spare, and nothing is far larger than it needs to be.
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <Totals plan={plan} />
      <Feature name="fix_plan" pro={<Whole plan={plan} title={read(settled).diagram.title ?? 'this design'} {...rest} />} free={<First plan={plan} />} hint={false} />
      <p className="text-xs text-muted">Estimated by the simulation, from what each kind of component typically handles. Measure before you spend.</p>
    </div>
  );
}

function Totals({ plan }: { plan: FixPlan }) {
  const { before, after, requirements } = plan;
  const cells: [string, string, string][] = [
    [`Holds (needs ${shortRps(plan.rps * plan.growth)}/s)`, holdsText(before), holdsText(after)],
    ['Availability', formatAvailability(before.availability), formatAvailability(after.availability)],
    ['Cost', formatUsd(before.costUsd), formatUsd(after.costUsd)],
    ...(requirements ? ([['Requirements met', `${before.passing} of ${requirements}`, `${after.passing} of ${requirements}`]] as [string, string, string][]) : []),
  ];
  return (
    <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4" data-testid="fix-plan-totals">
      {cells.map(([label, was, will]) => (
        <div key={label} className="min-w-0 rounded-sm border-bw-1 border-ink bg-paper px-2 py-1.5">
          <dt className="text-[11px] font-semibold text-muted">{label}</dt>
          <dd className="font-bold tabular-nums text-ink">{will}</dd>
          <dd className="text-xs text-muted tabular-nums">{was === will ? 'same as now' : `now ${was}`}</dd>
        </div>
      ))}
    </dl>
  );
}

const RISK_CLASS: Record<Risk, string> = {
  low: 'border-pass text-pass-ink',
  medium: 'border-amber-500 text-amber-800 dark:text-amber-200',
  high: 'border-fail text-fail-ink',
};

function FixRow({ fix, onApply, onFocusNode }: { fix: Fix; onApply?: (source: string) => void; onFocusNode?: (id: string) => void }) {
  return (
    <li className="rounded-sm border-bw-1 border-ink/30 bg-paper px-3 py-2" data-testid="fix-plan-fix">
      <div className="flex items-start gap-2">
        <h4 className="min-w-0 flex-1 font-semibold text-ink">{fix.title}</h4>
        {onFocusNode && (
          <button type="button" onClick={() => onFocusNode(fix.id)} aria-label={`Show ${fix.name} on the canvas`} title="Show on the canvas" className={`${iconButton} !h-8 !w-8 shrink-0`}>
            <Crosshair size={14} />
          </button>
        )}
        {onApply && fix.source !== undefined && (
          <button type="button" onClick={() => onApply(fix.source!)} aria-label={`Apply: ${fix.title}`} className={`${outlineButton} shrink-0 !px-2 !py-1`}>
            Apply
          </button>
        )}
      </div>
      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <span className={`rounded-full border-bw-1 px-2 py-0.5 font-bold ${RISK_CLASS[fix.risk]}`}>{RISK_LABEL[fix.risk]}</span>
        <span className="font-semibold tabular-nums text-ink">{costText(fix.costUsd)}</span>
      </p>
      <p className="mt-1 text-ink/80">{fix.why}</p>
      <p className="mt-1 text-ink/80">{fix.care}</p>
      {onApply && fix.source === undefined && <p className="mt-1 text-xs text-muted">Declared in an imported file: change it there.</p>}
    </li>
  );
}

function Whole({ plan, title, onApply, onFocusNode, onCopy }: { plan: FixPlan; title: string } & Pick<FixPlanPanelProps, 'onApply' | 'onFocusNode' | 'onCopy'>) {
  const [copied, setCopied] = useState(false);
  const apply = (source: string) => {
    track('fixplan_apply');
    onApply(source);
  };
  return (
    <div className="space-y-3">
      {(['now', 'growth', 'save'] as const).map((urgency) => {
        const fixes = plan.fixes.filter((f) => f.urgency === urgency);
        return (
          fixes.length > 0 && (
            <div key={urgency}>
              <h3 className={eyebrow}>{URGENCY_LABEL[urgency]}</h3>
              <ul className="mt-1 space-y-1.5">
                {fixes.map((f) => (
                  <FixRow key={f.id} fix={f} onApply={apply} onFocusNode={onFocusNode} />
                ))}
              </ul>
            </div>
          )
        );
      })}
      {plan.exposures.length > 0 && (
        <div>
          <h3 className={eyebrow}>Decide</h3>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-ink/80">
            {plan.exposures.map((e) => (
              <li key={e.id}>
                If <span className="font-semibold text-ink">{e.name}</span> is down, {e.useCases.join(', ')} {e.useCases.length === 1 ? 'fails' : 'fail'}. Choose a fallback, a queue, or accept it.
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {plan.fixes.some((f) => f.source !== undefined) && (
          <button type="button" onClick={() => apply(plan.source)} className={primaryButton}>
            <Check size={14} aria-hidden="true" />
            Apply every fix
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            onCopy(planMarkdown(plan, title));
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          }}
          className={outlineButton}
        >
          <Copy size={14} aria-hidden="true" />
          {copied ? 'Copied' : 'Copy as Markdown'}
        </button>
      </div>
    </div>
  );
}

/** Off Pro: the first fix in full, and how much more there is. */
function First({ plan }: { plan: FixPlan }) {
  const [first, ...more] = plan.fixes;
  const rest = more.length + plan.exposures.length;
  return (
    <div className="space-y-2" data-testid="fix-plan-teaser">
      {first && (
        <ul>
          <FixRow fix={first} />
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-sm border-bw-1 border-dashed border-ink/50 px-3 py-2">
        <p className="flex min-w-0 flex-1 basis-56 items-start gap-2 text-ink">
          <Lock size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
          {rest > 0 ? `${rest} more ${rest === 1 ? 'finding' : 'findings'}, with a button to apply each fix, on Pro.` : 'Apply it with one click, on Pro.'}
        </p>
        <UpgradeHint className={primaryButton} icon={false} testId="fix-plan-upgrade">
          <Sparkles size={16} aria-hidden="true" />
          <span>See Pro</span>
        </UpgradeHint>
      </div>
    </div>
  );
}
