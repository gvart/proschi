import { describe, expect, it } from 'vitest';
import { SYSTEMS } from '../breaker/systems';
import { parse } from '../dsl';
import { analyze } from '../sim';
import { costText, planFixes, planMarkdown, type Fix } from './plan';

const DOC = `user "User" [Actor]
lb "Entry" [AWS Load Balancer]
api "Notes API" [REST API] x2
db "Notes DB" [PostgreSQL]
mail "Mail" [Stripe]
user -> lb : HTTPS
lb -> api : HTTP
api -> db : SQL
api -> mail : send
usecase "Read a note" {
  user -> lb : GET /notes/1
  lb -> api : GET /notes/1
  api -> db : SELECT note
}
usecase "Share a note" {
  user -> lb : POST /share
  lb -> api : POST /share
  api -> mail : POST /send
}
traffic {
  "Read a note" 1000 rps
  "Share a note" 10 rps
}
capacity {
  api 1000 rps
  db 10000 rps
}
requirements {
  availability >= 99%
  survive failure of db
}
`;
const by = (fixes: Fix[], id: string) => fixes.find((f) => f.id === id);

describe('the fix plan', () => {
  it('doubles what is alone today, sizes the rest for the growth, and says what each costs', () => {
    const plan = planFixes(DOC, 5)!;
    expect(plan.rps).toBe(1010);
    const db = by(plan.fixes, 'db')!;
    expect(db).toMatchObject({ title: 'Run 2 of Notes DB, not 1', urgency: 'now', risk: 'medium' });
    expect(db.costUsd).toBeGreaterThan(0);
    const api = by(plan.fixes, 'api')!;
    // 5,050 rps at 70% of 1,000 each.
    expect(api).toMatchObject({ title: 'Run 8 of Notes API, not 2', urgency: 'growth', risk: 'low' });
    expect(plan.fixes[0].id).toBe('db');
    // A managed load balancer already runs in several zones.
    expect(by(plan.fixes, 'lb')).toBeUndefined();
  });

  it('adds up: every fix together holds the growth, and the cost is the sum', () => {
    const plan = planFixes(DOC, 5)!;
    expect(plan.before.holdsRps!).toBeLessThan(plan.rps * 5);
    expect(plan.after.holdsRps!).toBeGreaterThan(plan.rps * 5);
    expect(plan.after.passing).toBe(plan.requirements);
    expect(plan.before.passing).toBeLessThan(plan.requirements);
    const sum = plan.fixes.reduce((n, f) => n + (f.costUsd ?? 0), 0);
    expect(plan.after.costUsd - plan.before.costUsd).toBeCloseTo(sum, 0);
    expect(planFixes(plan.source, 5)!.fixes).toEqual([]);
  });

  it('splits a store whose writes fill its primary, as the risky change it is', () => {
    const doc = `user "User" [Actor]\napi "API" [REST API] x40\ndb "DB" [PostgreSQL] x2\nuser -> api\napi -> db\nusecase "Save" {\n user -> api : POST /x\n api -> db : INSERT x\n}\ntraffic {\n "Save" 1000 rps\n}\ncapacity {\n db reads 10000 rps writes 1000 rps\n api 1000 rps\n}\n`;
    const plan = planFixes(doc, 2)!;
    expect(by(plan.fixes, 'db')).toMatchObject({ title: 'Split DB into 3 shards', risk: 'high', urgency: 'now' });
    // And saves on what is far too large, keeping what the growth needs.
    expect(by(plan.fixes, 'api')).toMatchObject({ title: 'Run 4 of API, not 40', urgency: 'save' });
    expect(by(plan.fixes, 'api')!.costUsd).toBeLessThan(0);
    expect(plan.fixes.map((f) => f.urgency)).toEqual(['now', 'save']);
  });

  it('names what fails with someone else’s service', () => {
    expect(planFixes(DOC, 1)!.exposures).toEqual([{ id: 'mail', name: 'Mail', useCases: ['Share a note'] }]);
  });

  it('has nothing to say about a design with errors or without traffic', () => {
    expect(planFixes('user "User" [Actor]', 2)).toBeUndefined();
    expect(planFixes(`${DOC}\ntraffic {{`, 2)).toBeUndefined();
  });

  it.each(SYSTEMS.map((s) => [s.name, s.source] as const))('%s: every fix applies cleanly and the plan holds ×10', (_, source) => {
    const plan = planFixes(source, 10)!;
    for (const f of plan.fixes) {
      expect(f.source, f.title).toBeDefined();
      expect(parse(f.source!).diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    }
    expect(plan.after.holdsRps ?? Infinity).toBeGreaterThan(plan.rps * 10);
    expect(analyze(parse(plan.source).diagram).nodes.some((n) => n.saturated)).toBe(false);
  });
});

it('writes the plan as Markdown to paste into a ticket', () => {
  const text = planMarkdown(planFixes(DOC, 5)!, 'Notes');
  expect(text).toContain('# Fix plan: Notes');
  expect(text).toContain('- [ ] **Run 2 of Notes DB, not 1** (medium risk, +$');
  expect(text).toContain('If Mail is down, Share a note fails.');
  expect(costText(-80)).toBe('−$80/month');
  expect(costText(0)).toBe('no extra cost');
});
