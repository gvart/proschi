import type { OutlineItem, OutlineStep, StepKind } from '../../dsl/edit';
import type { Diagram } from '../../dsl/types';

/**
 * What the Flows builder (FlowsPanel.tsx) suggests, as plain functions: the
 * use case and scenario names the problem asks for and the kind of the next
 * step. The labels come from the components' types (dsl/typesys/vocabulary.ts).
 */

/** What each kind of step is called in the Flows view's toolbars and a phone's sheet. */
export const KIND_LABEL: Record<StepKind, string> = { request: 'Request', response: 'Response', async: 'Message', failed: 'Fails' };

/** Every step of an outline, the main flow's, each scenario's and each parallel block's, in text order. */
export function outlineSteps(items: OutlineItem[]): OutlineStep[] {
  return items.flatMap((item) =>
    item.kind === 'step' ? [item.step] : item.kind === 'scenarios' ? item.branches.flatMap((b) => b.steps) : item.kind === 'parallel' ? item.block.steps : [],
  );
}

/**
 * A response when `from` was sent a request by `to` that is not answered yet
 * (the next thing after a call is usually its answer), else a request.
 */
export function defaultStepKind(steps: OutlineStep[], from: string, to: string): StepKind {
  let open = 0;
  for (const s of steps) {
    if ((s.kind === 'request' || s.kind === 'async') && s.from === to && s.to === from) open++;
    else if (s.kind === 'response' && s.from === from && s.to === to) open = Math.max(0, open - 1);
  }
  return open > 0 ? 'response' : 'request';
}

/**
 * The latest request not answered yet, `from` waiting on `to`: what Reply
 * answers. Messages and failed calls wait for nothing.
 */
export function openRequest(steps: OutlineStep[]): { from: string; to: string; index: number } | undefined {
  // As the parser pairs them: a response answers the latest unanswered call between its ends, a one-way message
  // too (one is offered a reply only when it is a request).
  const open: { from: string; to: string; request: boolean; index: number }[] = [];
  for (const [index, s] of steps.entries()) {
    if (s.kind === 'request' || s.kind === 'async') open.push({ from: s.from, to: s.to, request: s.kind === 'request', index });
    else if (s.kind === 'response') {
      for (let i = open.length - 1; i >= 0; i--) {
        if (open[i].from !== s.to || open[i].to !== s.from) continue;
        open.splice(i, 1);
        break;
      }
    }
  }
  // (Not one a later open message between the same two would take the reply from.)
  const last = open.filter((o, i) => o.request && !open.slice(i + 1).some((p) => p.from === o.from && p.to === o.to)).at(-1);
  return last && { from: last.from, to: last.to, index: last.index };
}

/** A step's ends picked on the canvas: the first click sets where it starts, the next where it goes; a click after both starts over. */
export function nextPick(pick: { from?: string; to?: string }, id: string): { from?: string; to?: string } {
  if (!pick.from || (pick.to && pick.from !== id)) return { from: id };
  return id !== pick.from ? { ...pick, to: id } : pick;
}

/** The use cases the problem's traffic names, which the design does not define yet. */
export function missingUseCases(diagram: Diagram, defined: string[]): string[] {
  return (diagram.traffic ?? []).map((t) => t.useCase).filter((name, i, all) => !defined.includes(name) && all.indexOf(name) === i);
}

/** The scenarios the problem's traffic mix names for a use case, which it does not have yet. */
export function missingScenarios(diagram: Diagram, useCase: string, defined: string[]): string[] {
  const entry = diagram.traffic?.find((t) => t.useCase === useCase);
  return (entry?.mix ?? []).map((m) => m.scenario).filter((name) => !defined.includes(name));
}

/**
 * The connection a step travels on the canvas: the one from its start to its
 * end, or, for an answer (or a call against the arrow), the one the other way.
 */
export function stepEdge(step: { from: string; to: string }, edges: readonly { id: string; source: string; target: string }[]): string | undefined {
  return (edges.find((e) => e.source === step.from && e.target === step.to) ?? edges.find((e) => e.source === step.to && e.target === step.from))?.id;
}

/** The names of a scenario's path (DiagramScenario.name joins them with ' › '). */
const pathOf = (name: string) => name.split(' › ');

/**
 * The scenario Play plays for the branches the Flows view shows, one per set
 * of scenarios in order: the first whose path takes them all, in that order
 * (a nested set's names come between). Undefined when none does.
 */
export function scenarioOfChoice(scenarios: readonly { id: string; name: string }[], names: readonly string[]): string | undefined {
  return scenarios.find((s) => {
    const path = pathOf(s.name);
    let at = 0;
    for (const name of names) {
      at = path.indexOf(name, at) + 1;
      if (at === 0) return false;
    }
    return true;
  })?.id;
}

/** The branch each set of scenarios shows for a scenario Play plays: its path's names matched to the sets (each its branches' names) in order. */
export function choiceOfScenario(name: string, sets: readonly (readonly string[])[]): Record<number, string> {
  const path = pathOf(name);
  const choice: Record<number, string> = {};
  let at = 0;
  sets.forEach((branches, set) => {
    const i = path.findIndex((p, j) => j >= at && branches.includes(p));
    if (i < 0) return;
    choice[set] = path[i];
    at = i + 1;
  });
  return choice;
}
