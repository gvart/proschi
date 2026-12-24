import { describe, expect, it } from 'vitest';
import { parse } from '../dsl';
import { analyze } from '../sim/analyze';
import { baseRps, fixFor, fromSlider, limits, load, MAX_TEXT, optionsAt, shareText, shortRps, toSlider, type Loaded } from './breaker';
import { SYSTEMS } from './systems';

function loaded(text: string): Extract<Loaded, { ok: true }> {
  const result = load(text);
  if (!result.ok) throw new Error(result.message);
  return result;
}

describe('the built-in systems', () => {
  it.each(SYSTEMS)('$name parses cleanly, holds at the start and has a limit to lift', ({ source }) => {
    expect(parse(source).diagnostics).toEqual([]);
    const { diagram, source: read } = loaded(source);
    expect(read).toBe(source);
    const [first] = limits(diagram);
    expect(first.rps).toBeGreaterThan(1000);
    expect(fixFor(source, first)).toBeDefined();
  });

  it('each breaks somewhere else first', () => {
    const first = SYSTEMS.map(({ source }) => limits(loaded(source).diagram)[0].name);
    expect(first).toEqual(['Payments', 'Messages', 'Posts DB', 'Links API']);
  });
});

describe('load', () => {
  it('sends one request through a Mermaid flowchart that shows none', () => {
    const { source, diagram } = loaded('flowchart LR\n  u[User] --> api[REST API]\n  api --> db[(PostgreSQL)]\n  api --> cache[Redis]');
    expect(source).toContain('usecase "One request"');
    expect(baseRps(diagram)).toBe(1000);
    expect(parse(source).diagnostics).toEqual([]);
    expect(limits(diagram).map((l) => l.name)).toContain('PostgreSQL');
  });

  it('reads a sequence diagram, and a flowchart that goes round', () => {
    expect(limits(loaded('sequenceDiagram\n  participant A as REST API\n  participant D as PostgreSQL\n  A->>D: SELECT').diagram)).not.toEqual([]);
    expect(load('flowchart LR\n  a[REST API] --> b[Worker]\n  b --> a').ok).toBe(true);
  });

  it('keeps the traffic a design states', () => {
    expect(baseRps(loaded(SYSTEMS[0].source).diagram)).toBe(1000);
  });

  it('says what is wrong with text it cannot use', () => {
    expect(load('  ')).toMatchObject({ ok: false, message: expect.stringContaining('first') });
    expect(load('hello')).toMatchObject({ ok: false, message: expect.stringContaining('No connections') });
    expect(load('x'.repeat(MAX_TEXT + 1))).toMatchObject({ ok: false, message: expect.stringContaining('too long') });
  });
});

describe('limits', () => {
  it('are where a component starts to saturate, the lowest first', () => {
    const { diagram } = loaded(SYSTEMS[3].source);
    const all = limits(diagram);
    expect(all.map((l) => l.rps)).toEqual(all.map((l) => l.rps).sort((a, b) => a - b));
    const at = (rps: number) => analyze(diagram, optionsAt(diagram, rps)).nodes.filter((n) => n.saturated).map((n) => n.id);
    expect(at(all[0].rps * 0.99)).toEqual([]);
    expect(at(all[0].rps * 1.01)).toEqual([all[0].id]);
  });
});

describe('fixFor', () => {
  const fixOf = (i: number) => {
    const { source, diagram } = loaded(SYSTEMS[i].source);
    const [first] = limits(diagram);
    const fix = fixFor(source, first)!;
    return { first, fix, after: limits(loaded(fix.source).diagram).find((l) => l.id === first.id)! };
  };

  it('doubles the replicas of a service, and its limit', () => {
    const { first, fix, after } = fixOf(3);
    expect(fix.label).toBe('Run 4 of Links API, not 2');
    expect(after.rps / first.rps).toBeCloseTo(2, 1);
  });

  it('splits a store that is full of writes', () => {
    expect(fixOf(1).fix.label).toBe('Split Messages into 2 shards');
  });

  it('asks a third party for a higher limit, as its replicas are not ours to add', () => {
    expect(fixOf(0).fix.label).toMatch(/^Ask Payments to allow /);
  });
});

it('the slider is a log scale that goes there and back', () => {
  expect(fromSlider(0)).toBe(10);
  expect(fromSlider(1)).toBeCloseTo(10_000_000);
  expect(fromSlider(toSlider(3400))).toBeCloseTo(3400);
});

it('says rates the way people do', () => {
  expect([850, 3421, 12_600, 999_600, 1_240_000].map(shortRps)).toEqual(['850', '3.4k', '13k', '1m', '1.2m']);
  expect(shareText('My shop', { id: 'db', name: 'Orders DB', rps: 3421 })).toBe('“My shop” breaks at 3.4k requests a second, and Orders DB goes first. Can you make it hold longer?');
});
