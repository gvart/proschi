import { parse } from '../dsl';
import { rateText, setCapacity, setReplicas } from '../dsl/edit';
import type { Diagram, ParseResult } from '../dsl/types';
import { baseRps, limits, optionsAt, shortRps } from '../breaker/breaker';
import { analyze, HOT, singlePointsOfFailure, writeBound, type NodeAnalysis } from '../sim/analyze';
import { formatAvailability, formatPercent, formatRps, formatUsd } from '../sim/format';
import { runTests } from '../sim/tests';
import { headlineOf } from '../sim/whatif';

/**
 * The fix plan (feature fix_plan, docs/design/paid-plans.md P61): what to
 * change in a design so that it holds a given growth in traffic, each change
 * simulated on its own, ranked by urgency, then risk, then cost. Pure, from
 * the same simulation as the Results tab; no model call.
 */

/** Times today's traffic to plan for. */
export const GROWTHS = [1, 2, 5, 10] as const;
export type Growth = (typeof GROWTHS)[number];

/** `now`: needed for today's traffic, or one failure away from an outage. `growth`: needed for the planned traffic. `save`: more than either needs. */
export type Urgency = 'now' | 'growth' | 'save';
export type Risk = 'low' | 'medium' | 'high';

export interface Fix {
  /** The component's id; one fix each. */
  id: string;
  name: string;
  /** `Run 4 of Notes API, not 2`. */
  title: string;
  /** Why, from the simulation's numbers. */
  why: string;
  urgency: Urgency;
  risk: Risk;
  /** What makes it risky, and how to go about it. */
  care: string;
  /** Per month at today's traffic, negative when it saves; undefined when the simulation can't price it (someone else's service). */
  costUsd?: number;
  /** The design with this change; undefined when the component is declared in an imported file. */
  source?: string;
}

/** A dependency on someone else's service that no change of size removes. */
export interface Exposure {
  id: string;
  name: string;
  /** The use cases that fail while it is down. */
  useCases: string[];
}

export interface PlanTotals {
  /** Requests a second, over all use cases, at which the first component is full; undefined when none is. */
  holdsRps?: number;
  costUsd: number;
  /** The lowest of the use cases. */
  availability: number;
  /** Requirements that hold at the planned traffic. */
  passing: number;
}

export interface FixPlan {
  /** Today's traffic, over all use cases. */
  rps: number;
  growth: Growth;
  fixes: Fix[];
  exposures: Exposure[];
  /** Requirements in all. */
  requirements: number;
  before: PlanTotals;
  /** With every fix that has a source. */
  after: PlanTotals;
  /** The design with all of them. */
  source: string;
}

const URGENCY: Record<Urgency, number> = { now: 0, growth: 1, save: 2 };
const RISK: Record<Risk, number> = { low: 0, medium: 1, high: 2 };

/** Kinds that keep nothing between requests: replicas come and go freely. */
const STATELESS: ReadonlySet<string> = new Set(['service', 'gateway', 'loadbalancer', 'function', 'edge']);
/** Kinds whose size is not yours to set. */
const NOT_SIZED: ReadonlySet<string> = new Set(['client', 'other', 'dns']);

/**
 * A cloud provider's managed service of a kind it already runs in several
 * zones (a load balancer, a queue, object storage): one of it is not one
 * machine, so a second is no fix. A managed database is not here: its standby
 * is a choice you make and pay for.
 */
const MANAGED_KINDS: ReadonlySet<string> = new Set(['loadbalancer', 'gateway', 'edge', 'cdn', 'function', 'storage', 'queue', 'broker']);
const MANAGED = /\b(aws|amazon|s3|sqs|sns|kinesis|lambda|cloudfront|cloudflare|fastly|akamai|google|gcp|gcs|azure|vercel)\b/i;
const managed = (kind: string, tech: string | undefined): boolean => kind === 'cdn' || (MANAGED_KINDS.has(kind) && MANAGED.test(tech ?? ''));

/** Replicas or shards that keep `now` of them, at `utilization`, under HOT. */
const needed = (utilization: number, now: number): number => Math.max(1, Math.ceil((utilization * now) / HOT - 1e-9));

/** Reads the design; the editor's also finds its imports. */
type Parse = (source: string) => ParseResult;

function totals(diagram: Diagram, rps: number, growth: number): { totals: PlanTotals; requirements: number } {
  const today = headlineOf(analyze(diagram));
  const options = optionsAt(diagram, rps * growth);
  const results = runTests(diagram, analyze(diagram, options), options).filter((r) => !r.id.startsWith('test:'));
  return {
    totals: { holdsRps: limits(diagram)[0]?.rps, costUsd: today.costUsd, availability: today.availability, passing: results.filter((r) => r.passed).length },
    requirements: results.length,
  };
}

/** The change of size `node` needs, or undefined when it is right as it is. */
function resize(node: NodeAnalysis, today: NodeAnalysis, spof: boolean): { part: 'replicas' | 'shards'; to: number } | undefined {
  if (writeBound(node) && node.utilization > HOT) return { part: 'shards', to: needed(node.utilization, node.shards) };
  const to = Math.max(needed(node.utilization, node.replicas), spof ? 2 : 1);
  if (to > node.replicas) return { part: 'replicas', to };
  // Two stay, so that one can fail; stores keep theirs, which may be there for the data.
  // The rest must carry it all without the one that fails.
  const spare = Math.floor(Math.max(node.utilization, today.utilization) * node.replicas) + 2;
  const least = Math.max(spare, to, needed(today.utilization, today.replicas));
  return STATELESS.has(node.kind) && least < node.replicas ? { part: 'replicas', to: least } : undefined;
}

function careOf(node: NodeAnalysis, change: { part: 'replicas' | 'shards'; to: number }): { risk: Risk; care: string } {
  if (change.part === 'shards') {
    return { risk: 'high', care: 'Splitting data is hard to undo. Pick the key first, move the data while both copies are written, and check queries that span shards.' };
  }
  if (change.to < node.replicas) return { risk: 'medium', care: 'Remove one at a time over a normal peak, and stop if latency moves.' };
  if (STATELESS.has(node.kind)) return { risk: 'low', care: 'Add them behind the load balancer. Check that no session or file lives on one instance.' };
  if (node.kind === 'cache') return { risk: 'medium', care: 'New cache nodes start empty. Add them off-peak, so the store behind takes the misses.' };
  return { risk: 'medium', care: 'A replica trails the primary. Reads that must see their own write stay on the primary, and rehearse one failover.' };
}

/** The plan for `growth` times today's traffic; undefined when the design has errors or no traffic to simulate. */
export function planFixes(source: string, growth: Growth, read: Parse = parse): FixPlan | undefined {
  const { diagram, diagnostics } = read(source);
  const rps = baseRps(diagram);
  if (!(rps > 0) || diagnostics.some((d) => d.severity === 'error')) return undefined;
  const named = new Map(diagram.nodes.map((n) => [n.id, n]));
  const today = analyze(diagram);
  const later = analyze(diagram, optionsAt(diagram, rps * growth));
  const spofs = new Set(singlePointsOfFailure(diagram));
  const full = new Map(limits(diagram).map((l) => [l.id, l.rps]));
  const before = totals(diagram, rps, growth);

  /** `edit` applied, when it did what it should: a component of an imported file can't be changed from here. */
  const applied = (edit: (s: string) => string, holds: (n: NodeAnalysis) => boolean) => {
    const next = edit(source);
    if (next === source) return undefined;
    const parsed = read(next);
    if (parsed.diagnostics.some((d) => d.severity === 'error')) return undefined;
    const after = analyze(parsed.diagram);
    return after.nodes.length === today.nodes.length && after.nodes.some(holds) ? { source: next, costUsd: after.totalCostUsd - today.totalCostUsd } : undefined;
  };

  const fixes: Fix[] = [];
  const edits = new Map<string, (s: string) => string>();
  for (const node of later.nodes) {
    const now = today.nodes.find((n) => n.id === node.id);
    const declared = named.get(node.id);
    if (!now || !declared || NOT_SIZED.has(node.kind)) continue;
    const name = declared.name;
    const at = full.get(node.id);
    const fullAt = at === undefined ? '' : ` It is full at ${shortRps(at)} requests a second.`;
    const load = `${formatPercent(now.utilization)} busy today${growth > 1 ? `, ${formatPercent(node.utilization)} at ×${growth}` : ''}.${fullAt}`;

    if (node.kind === 'external') {
      if (node.utilization <= HOT) continue;
      const to = Math.ceil(node.loadRps / HOT);
      const edit = (s: string) => setCapacity(s, node.id, 'rate', to);
      edits.set(node.id, edit);
      const done = applied(edit, (n) => n.id === node.id && n.utilization < node.utilization);
      fixes.push({
        id: node.id,
        name,
        title: `Ask ${name} to allow ${rateText(to)}`,
        why: load,
        urgency: now.utilization > HOT ? 'now' : 'growth',
        risk: 'medium',
        care: 'Someone else decides, so ask early. Until then, limit your own calls and queue what can wait.',
        ...(done ? { source: done.source } : {}),
      });
      continue;
    }

    const spof = spofs.has(node.id) && !managed(node.kind, declared.techStack ?? declared.type);
    const change = resize(node, now, spof);
    if (!change) continue;
    const edit = (s: string) => (change.part === 'shards' ? setCapacity(s, node.id, 'shards', change.to) : setReplicas(s, node.id, change.to));
    edits.set(node.id, edit);
    const done = applied(edit, (n) => n.id === node.id && n[change.part] === change.to);
    const saves = change.part === 'replicas' && change.to < node.replicas;
    fixes.push({
      id: node.id,
      name,
      title: change.part === 'shards' ? `Split ${name} into ${change.to} shards` : `Run ${change.to} of ${name}, not ${node.replicas}`,
      why: saves
        ? `Only ${formatPercent(now.utilization)} busy today${growth > 1 ? ` and ${formatPercent(node.utilization)} at ×${growth}` : ''}. ${change.to} are enough, even with one of them down.`
        : `${spof ? 'There is only one, and requests fail without it. ' : ''}${change.part === 'shards' ? 'Its writes fill the primary, and replicas only add reads. ' : ''}${load[0].toUpperCase()}${load.slice(1)}`,
      urgency: saves ? 'save' : spof || now.utilization > HOT ? 'now' : 'growth',
      ...careOf(node, change),
      ...(done ?? {}),
    });
  }

  fixes.sort((a, b) => URGENCY[a.urgency] - URGENCY[b.urgency] || RISK[a.risk] - RISK[b.risk] || (a.costUsd ?? 0) - (b.costUsd ?? 0) || a.name.localeCompare(b.name));
  let all = source;
  for (const f of fixes) if (f.source !== undefined) all = edits.get(f.id)?.(all) ?? all;
  const after = totals(read(all).diagram, rps, growth);

  const exposures: Exposure[] = [];
  for (const node of today.nodes) {
    if (node.kind !== 'external') continue;
    const broken = analyze(diagram, { failed: new Set([node.id]), percentiles: [] }).useCases.filter((u) => u.rps > 0 && u.availability === 0);
    if (broken.length) exposures.push({ id: node.id, name: named.get(node.id)?.name ?? node.id, useCases: broken.map((u) => u.name) });
  }

  return { rps, growth, fixes, exposures, requirements: before.requirements, before: before.totals, after: after.totals, source: all };
}

export const URGENCY_LABEL: Record<Urgency, string> = { now: 'Do now', growth: 'Before you grow', save: 'Save money' };
export const RISK_LABEL: Record<Risk, string> = { low: 'Low risk', medium: 'Medium risk', high: 'High risk' };

/** `+$120/month`, `−$80/month`, `no extra cost`. */
export function costText(usd: number | undefined): string {
  if (usd === undefined) return 'cost not known';
  if (Math.abs(usd) < 0.5) return 'no extra cost';
  return `${usd > 0 ? '+' : '−'}${formatUsd(Math.abs(usd))}`;
}

export const holdsText = (t: PlanTotals): string => (t.holdsRps === undefined ? 'no limit found' : `${shortRps(t.holdsRps)}/s`);

/** The plan to paste into a ticket or a design document. */
export function planMarkdown(plan: FixPlan, title: string): string {
  const row = (label: string, a: string, b: string) => `| ${label} | ${a} | ${b} |`;
  const lines = [
    `# Fix plan: ${title}`,
    '',
    `For ×${plan.growth} today's traffic of ${formatRps(plan.rps)}. Estimated by simulation, not measured.`,
    '',
    '| | Now | With every fix |',
    '| --- | --- | --- |',
    row('Holds', holdsText(plan.before), holdsText(plan.after)),
    row('Availability', formatAvailability(plan.before.availability), formatAvailability(plan.after.availability)),
    row('Cost', formatUsd(plan.before.costUsd), formatUsd(plan.after.costUsd)),
    ...(plan.requirements ? [row('Requirements met', `${plan.before.passing} of ${plan.requirements}`, `${plan.after.passing} of ${plan.requirements}`)] : []),
  ];
  for (const urgency of ['now', 'growth', 'save'] as const) {
    const fixes = plan.fixes.filter((f) => f.urgency === urgency);
    if (fixes.length) lines.push('', `## ${URGENCY_LABEL[urgency]}`, '', ...fixes.map((f) => `- [ ] **${f.title}** (${RISK_LABEL[f.risk].toLowerCase()}, ${costText(f.costUsd)}). ${f.why} ${f.care}`));
  }
  if (plan.exposures.length) lines.push('', '## Decide', '', ...plan.exposures.map((e) => `- If ${e.name} is down, ${e.useCases.join(', ')} ${e.useCases.length === 1 ? 'fails' : 'fail'}. Choose a fallback, a queue, or accept it.`));
  return `${lines.join('\n')}\n`;
}
