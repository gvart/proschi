import { parse } from '../dsl';
import { rateText, setCapacity, setReplicas } from '../dsl/edit';
import { fromMermaid } from '../dsl/importMermaid';
import type { Diagram } from '../dsl/types';
import { analyze, resolveTraffic, writeBound, type AnalyzeOptions, type NodeAnalysis } from '../sim/analyze';

/**
 * "What breaks first?" (/break/): the traffic at which each component of a
 * design reaches its limit, and the change that lifts the first one. Pure:
 * the page (BreakerApp.tsx) draws what this says, from the same simulation
 * as the editor's.
 */

/** The page's traffic range, in requests a second over all use cases. */
export const MIN_RPS = 10;
export const MAX_RPS = 10_000_000;

/** What a design without `traffic` gets, over all its use cases. */
const DEFAULT_RPS = 1000;

/** Past this a pasted text is refused: a diagram by hand is far smaller. */
export const MAX_TEXT = 100_000;

export type Loaded = { ok: true; source: string; diagram: Diagram } | { ok: false; message: string };

const MERMAID = /^\s*(```\s*mermaid|---\s*$|%%|(graph|flowchart)\b|sequenceDiagram\b)/m;

const quoted = (name: string) => name.replace(/["\\\n]/g, ' ').trim();

/**
 * A step for each connection, in the order a request reaches them from the
 * components nothing calls: what a diagram that shows no request is taken to
 * mean. A connection back to where the request already was is left out.
 */
function requestThrough(diagram: Diagram): string[] {
  const parts = new Set(diagram.nodes.filter((n) => n.kind === 'component' || n.kind === 'system').map((n) => n.id));
  const edges = diagram.edges.filter((e) => parts.has(e.source) && parts.has(e.target) && e.source !== e.target);
  const called = new Set(edges.map((e) => e.target));
  const starts = [...parts].filter((id) => !called.has(id) && edges.some((e) => e.source === id));
  const steps: string[] = [];
  const seen = new Set<string>();
  const walk = (from: string, path: ReadonlySet<string>) => {
    for (const e of edges) {
      const key = `${e.source}>${e.target}`;
      if (e.source !== from || seen.has(key) || path.has(e.target)) continue;
      seen.add(key);
      steps.push(`  ${e.source} -> ${e.target}`);
      walk(e.target, new Set([...path, e.target]));
    }
  };
  // All in a circle: nothing starts it, so the first component does.
  for (const id of starts.length ? starts : edges.slice(0, 1).map((e) => e.source)) walk(id, new Set([id]));
  return steps;
}

/** The design with a use case and traffic, which the simulation needs; as it is when it has both. */
function simulable(source: string): string {
  let text = source;
  let { diagram } = parse(text);
  if (!diagram.useCases.some((u) => u.scenarios.some((s) => s.steps.length > 0))) {
    const steps = requestThrough(diagram);
    if (!steps.length) return text;
    text = `${text.trimEnd()}\n\nusecase "One request" {\n${steps.join('\n')}\n}\n`;
    ({ diagram } = parse(text));
  }
  if (![...resolveTraffic(diagram).values()].some((t) => t.rps > 0)) {
    const live = diagram.useCases.filter((u) => u.scenarios.some((s) => s.steps.length > 0));
    text = `${text.trimEnd()}\n\ntraffic {\n${live.map((u) => `  "${quoted(u.name)}" ${rateText(Math.max(1, Math.round(DEFAULT_RPS / live.length)))}`).join('\n')}\n}\n`;
  }
  return text;
}

/** Reads a pasted Mermaid or Proschi diagram, or says what is missing. */
export function load(text: string): Loaded {
  if (!text.trim()) return { ok: false, message: 'Paste a Mermaid or Proschi diagram first.' };
  if (text.length > MAX_TEXT) return { ok: false, message: 'That is too long for this page. Paste one diagram.' };
  const source = simulable(MERMAID.test(text) ? fromMermaid(text).source : text);
  const { diagram, diagnostics } = parse(source);
  const wrong = diagnostics.find((d) => d.severity === 'error');
  if (wrong) return { ok: false, message: `Line ${wrong.line}: ${wrong.message}` };
  if (!(baseRps(diagram) > 0)) return { ok: false, message: 'No connections found. Paste a Mermaid flowchart or sequence diagram, or a Proschi diagram.' };
  return { ok: true, source, diagram };
}

/** The `traffic` block's requests a second, over all use cases. */
export function baseRps(diagram: Diagram): number {
  let sum = 0;
  for (const t of resolveTraffic(diagram).values()) sum += t.rps;
  return sum;
}

/** The analysis options for `rps` requests a second in all, split over the use cases as `traffic` splits them. */
export function optionsAt(diagram: Diagram, rps: number): AnalyzeOptions {
  const factor = rps / baseRps(diagram);
  return { trafficRps: new Map([...resolveTraffic(diagram)].map(([id, t]) => [id, t.rps * factor])) };
}

export interface Limit {
  id: string;
  name: string;
  /** Requests a second, over all use cases, at which it reaches 100%. */
  rps: number;
}

/** The components that reach their limit up to MAX_RPS, the first one first. */
export function limits(diagram: Diagram): Limit[] {
  const at = (rps: number) => analyze(diagram, { ...optionsAt(diagram, rps), percentiles: [] }).nodes;
  const names = new Map(diagram.nodes.map((n) => [n.id, n.name]));
  return at(MAX_RPS)
    .filter((n) => n.saturated)
    .map(({ id }) => {
      // Bisected on a log scale: load need not grow in step with traffic (caches, retries).
      let lo = 1e-3;
      let hi = MAX_RPS;
      while (hi / lo > 1.002) {
        const mid = Math.sqrt(lo * hi);
        if (at(mid).find((n) => n.id === id)?.saturated) hi = mid;
        else lo = mid;
      }
      return { id, name: names.get(id) ?? id, rps: hi };
    })
    .sort((a, b) => a.rps - b.rps || a.name.localeCompare(b.name));
}

export interface Fix {
  /** What the button says: `Run 12 of Ticket API, not 6`. */
  label: string;
  source: string;
}

/**
 * Twice as much of the component: shards for a store whose writes fill its one
 * primary (replicas only add reads there), else replicas; for a third party, a
 * higher limit. Undefined when nothing lifts its limit.
 */
export function fixFor(source: string, limit: Limit): Fix | undefined {
  const before = parse(source).diagram;
  const node = analyze(before, optionsAt(before, limit.rps)).nodes.find((n) => n.id === limit.id);
  if (!node) return undefined;
  // Someone else's service: no replicas to add, only a higher limit to ask for.
  if (node.kind === 'external') {
    const to = Math.round(node.capacityRps * 2);
    return { label: `Ask ${limit.name} to allow ${rateText(to)}`, source: setCapacity(source, node.id, 'rate', to) };
  }
  const replicas = (n: NodeAnalysis): Fix => ({ label: `Run ${n.replicas * 2} of ${limit.name}, not ${n.replicas}`, source: setReplicas(source, n.id, n.replicas * 2) });
  const shards = (n: NodeAnalysis): Fix => ({ label: `Split ${limit.name} into ${n.shards * 2} shards`, source: setCapacity(source, n.id, 'shards', n.shards * 2) });
  return (writeBound(node) ? [shards(node), replicas(node)] : [replicas(node), shards(node)]).find((fix) => {
    const { diagram, diagnostics } = parse(fix.source);
    if (diagnostics.some((d) => d.severity === 'error')) return false;
    const now = limits(diagram).find((l) => l.id === limit.id);
    return !now || now.rps > limit.rps * 1.05;
  });
}

/** 0..1 on the slider, a log scale from MIN_RPS to MAX_RPS, and back. */
export const toSlider = (rps: number): number => Math.min(1, Math.max(0, Math.log(rps / MIN_RPS) / Math.log(MAX_RPS / MIN_RPS)));
export const fromSlider = (x: number): number => MIN_RPS * (MAX_RPS / MIN_RPS) ** x;

/** `850`, `3.4k`, `1.2m`: a rate to say aloud. */
export function shortRps(rps: number): string {
  const n = Number(rps.toPrecision(2));
  if (n >= 1e6) return `${Number((n / 1e6).toFixed(1))}m`;
  if (n >= 1e3) return `${Number((n / 1e3).toFixed(1))}k`;
  return String(Number(n.toFixed(0)));
}

/** What the Share button sends along with the link. */
export function shareText(title: string, first: Limit): string {
  return `“${title}” breaks at ${shortRps(first.rps)} requests a second, and ${first.name} goes first. Can you make it hold longer?`;
}
