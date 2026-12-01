import { describe, expect, it } from 'vitest';
import {
  addConnection,
  addNode,
  clearPosition,
  clearPositions,
  copyNodes,
  duplicateNodes,
  pasteNodes,
  removeConnections,
  removeNode,
  renameNode,
  retargetConnection,
  setCapacity,
  setDescription,
  setEdgeLabel,
  setNodePosition,
  setOwner,
  setReplicas,
  setSize,
  setTech,
  uniqueId,
} from './edit';
import { builtinTypes } from './index';
import { parse } from './parser';

describe('setNodePosition', () => {
  it('adds pos to a node, keeping a trailing comment', () => {
    expect(setNodePosition('api "API" [REST API] # entry\ndb', 'api', { x: 10.4, y: -20.6 })).toBe(
      'api "API" [REST API] pos 10,-21 # entry\ndb'
    );
  });

  it('replaces an existing pos', () => {
    expect(setNodePosition('api pos 1,2 @team', 'api', { x: 30, y: 40 })).toBe('api pos 30,40 @team');
  });

  it('puts group positions before the brace', () => {
    const src = 'group vpc "VPC" {\n  a\n}';
    const moved = setNodePosition(src, 'vpc', { x: 5, y: 6 });
    expect(moved).toBe('group vpc "VPC" pos 5,6 {\n  a\n}');
    expect(setNodePosition(moved, 'vpc', { x: 7, y: 8 })).toBe('group vpc "VPC" pos 7,8 {\n  a\n}');
    expect(parse(moved).diagram.nodes[0].position).toEqual({ x: 5, y: 6 });
  });

  it('puts system positions before the brace', () => {
    const src = 'system orders "Orders" @Orders {\n  expose api\n}';
    const moved = setNodePosition(src, 'orders', { x: 5, y: 6 });
    expect(moved).toBe('system orders "Orders" @Orders pos 5,6 {\n  expose api\n}');
    expect(parse(moved).diagram.nodes[0].position).toEqual({ x: 5, y: 6 });
  });

  it('edits indented nodes inside groups', () => {
    expect(setNodePosition('group g {\n  svc [Redis]\n}', 'svc', { x: 1, y: 2 })).toBe('group g {\n  svc [Redis] pos 1,2\n}');
  });

  it('declares implicit nodes before the first use case', () => {
    const src = 'a -> b\n\nusecase U {\n  a -> b\n}\n';
    const result = setNodePosition(src, 'b', { x: 3, y: 4 });
    expect(result).toBe('a -> b\nb pos 3,4\n\nusecase U {\n  a -> b\n}\n');
    expect(parse(result).diagnostics).toEqual([]);
  });

  it('appends implicit nodes when there is no use case', () => {
    expect(setNodePosition('a -> b', 'b', { x: 0, y: 0 })).toBe('a -> b\nb pos 0,0\n');
  });
});

describe('renameNode', () => {
  it('replaces the display name', () => {
    expect(renameNode('api "Old" [REST API]', 'api', 'New name')).toBe('api "New name" [REST API]');
  });

  it('adds a name when there is none', () => {
    expect(renameNode('api [REST API]', 'api', 'Gateway')).toBe('api "Gateway" [REST API]');
    expect(renameNode('group g {\n}', 'g', 'Zone')).toBe('group g "Zone" {\n}');
  });

  it('escapes quotes and ignores empty names', () => {
    const renamed = renameNode('api', 'api', 'Say "hi"');
    expect(renamed).toBe('api "Say \\"hi\\""');
    expect(parse(renamed).diagram.nodes[0].name).toBe('Say "hi"');
    expect(renameNode('api', 'api', '   ')).toBe('api');
  });

  it('declares implicit nodes', () => {
    expect(renameNode('a -> b', 'b', 'Bee')).toBe('a -> b\nb "Bee"\n');
  });
});

describe('addConnection', () => {
  it('adds a connection once', () => {
    const once = addConnection('a\nb\n', 'a', 'b');
    expect(once).toBe('a\nb\na -> b\n');
    expect(addConnection(once, 'a', 'b')).toBe(once);
    expect(addConnection(once, 'a', 'a')).toBe(once);
  });

  it('keeps use cases last', () => {
    expect(addConnection('a\nusecase U {\n}', 'a', 'b')).toBe('a\na -> b\nusecase U {\n}');
  });

  it('writes a label after the target', () => {
    expect(addConnection('a\nb\n', 'a', 'b', 'SQL')).toBe('a\nb\na -> b : SQL\n');
    expect(addConnection('a\nb\n', 'a', 'b', '  ')).toBe('a\nb\na -> b\n');
    // A label cannot open a block or a payload.
    expect(addConnection('a\nb\n', 'a', 'b', 'x {')).toBe('a\nb\na -> b : x\n');
  });

  it('writes every stdlib protocol as a label the parser reads back without a problem', () => {
    const protocols = new Set([...builtinTypes().values()].flatMap((t) => (t.protocol ? [t.protocol] : [])));
    expect(protocols).toContain('SQL');
    for (const protocol of protocols) {
      const { diagram, diagnostics } = parse(addConnection('a [REST API]\nb [PostgreSQL]\n', 'a', 'b', protocol));
      expect(diagram.edges[0].label, protocol).toBe(protocol);
      expect(diagnostics, protocol).toEqual([]);
    }
  });
});

describe('clearPositions', () => {
  it('removes every pos and nothing else', () => {
    const src = 'group g "G" pos 1,2 {\n  a [Redis] pos 3,4 @t # c\n}\nb pos 5,6\nb -> a : pos 9,9';
    const cleared = clearPositions(src);
    expect(cleared).toBe('group g "G" {\n  a [Redis] @t # c\n}\nb\nb -> a : pos 9,9');
    expect(parse(cleared).diagram.nodes.every((n) => !n.position)).toBe(true);
  });
});

describe('removeConnections', () => {
  it('removes the chosen connections, including duplicates by id', () => {
    const src = 'a\nb\na -> b : one\na -> b : two\nb -> a';
    expect(removeConnections(src, ['a->b#2', 'b->a'])).toBe('a\nb\na -> b : one');
  });

  it('removes a connection whose payload spans lines', () => {
    expect(removeConnections('a -> b : {\n  "x": 1\n}\nc', ['a->b'])).toBe('c');
  });
});

describe('removeNode', () => {
  it('leaves a system block to the text', () => {
    expect(removeNode('system orders "Orders" {\n  expose api\n}', 'orders')).toEqual({ error: '"Orders" is a system; delete its block in the text.' });
  });

  it('removes the declaration and its connections', () => {
    const result = removeNode('a [Redis] # cache\nb\na -> b\nb -> c', 'a');
    expect(result).toEqual({ source: 'b\nb -> c' });
  });

  it('removes an implicit node by removing its connections', () => {
    expect(removeNode('a\na -> ghost', 'ghost')).toEqual({ source: 'a' });
  });

  it('refuses groups and nodes used in use cases', () => {
    expect(removeNode('group g {\n  a\n}', 'g').error).toMatch(/group/);
    expect(removeNode('a\nb\nusecase "Flow" {\n  a -> b\n}', 'b').error).toMatch(/“Flow”/);
  });
});

describe('addNode', () => {
  it('declares a node with a name, tech and position before the use cases', () => {
    const src = 'api [REST API]\n\nusecase U {\n  api -> api\n}\n';
    const { source, id } = addNode(src, { name: 'Session cache', tech: 'Redis', position: { x: 10.2, y: 20.7 } });
    expect(id).toBe('session_cache');
    expect(source).toBe('api [REST API]\nsession_cache "Session cache" [Redis] pos 10,21\n\nusecase U {\n  api -> api\n}\n');
    expect(parse(source).diagnostics).toEqual([]);
  });

  it('picks free ids that are not keywords', () => {
    expect(uniqueId('redis\nredis2', 'Redis')).toBe('redis3');
    expect(uniqueId('', 'Capacity')).toBe('capacity2');
    expect(uniqueId('', '3 Nodes!')).toBe('n3_nodes');
    expect(uniqueId('', '')).toBe('node');
    expect(addNode('', { name: 'db', tech: 'PostgreSQL' }).source).toBe('db [PostgreSQL]\n');
  });

  it('avoids ids taken outside the text, such as imported nodes', () => {
    expect(uniqueId('import "problem.proschi"\n', 'Cache', ['cache', 'api'])).toBe('cache2');
    const { source, id } = addNode('import "problem.proschi"\n\napi -> db\n', { name: 'Cache', tech: 'Redis' }, ['cache']);
    expect(id).toBe('cache2');
    expect(source).toBe('import "problem.proschi"\n\napi -> db\ncache2 "Cache" [Redis]\n');
  });
});

describe('node properties', () => {
  it('sets, replaces and clears the tech', () => {
    expect(setTech('api "API" x2 # c', 'api', 'Node.js')).toBe('api "API" [Node.js] x2 # c');
    expect(setTech('api [Go] x2', 'api', 'Rust')).toBe('api [Rust] x2');
    expect(setTech('api [Go] x2', 'api', null)).toBe('api x2');
  });

  it('sets replicas, and removes them at 1', () => {
    expect(setReplicas('api "API" [Go] pos 1,2', 'api', 3)).toBe('api "API" [Go] x3 pos 1,2');
    expect(setReplicas('api [Go] x3 @core', 'api', 5)).toBe('api [Go] x5 @core');
    expect(setReplicas('api [Go] x3 @core', 'api', 1)).toBe('api [Go] @core');
    expect(parse(setReplicas('a -> b', 'b', 2)).diagram.nodes.find((n) => n.id === 'b')?.replicas).toBe(2);
    expect(setReplicas('a -> b', 'b', 1)).toBe('a -> b');
  });

  it('sets and clears the owner', () => {
    expect(setOwner('api [Go]', 'api', '@Core Team')).toBe('api [Go] @Core-Team');
    expect(setOwner('api [Go] @old', 'api', null)).toBe('api [Go]');
  });

  it('sets and clears the description', () => {
    expect(setDescription('api "API" [Go]', 'api', 'Handles requests')).toBe('api "API" "Handles requests" [Go]');
    expect(setDescription('api "API" "Old" [Go]', 'api', null)).toBe('api "API" [Go]');
    const added = setDescription('api [Go]', 'api', 'Edge');
    expect(added).toBe('api "api" "Edge" [Go]');
    expect(parse(added).diagram.nodes[0]).toMatchObject({ name: 'api', description: 'Edge' });
  });
});

describe('setCapacity', () => {
  it('adds a capacity block when there is none', () => {
    const result = setCapacity('db [PostgreSQL]', 'db', 'latency', 4);
    expect(result).toBe('db [PostgreSQL]\ncapacity {\n  db latency 4ms\n}\n');
    expect(parse(result).diagram.capacity?.[0]).toMatchObject({ node: 'db', latencyMs: 4 });
  });

  it('adds a line to the existing block, keeping its indentation', () => {
    const src = 'db\ncache [Redis]\ncapacity {\n    db 20k rps\n}\n';
    expect(setCapacity(src, 'cache', 'rate', 50000)).toBe('db\ncache [Redis]\ncapacity {\n    db 20k rps\n    cache 50000 rps\n}\n');
  });

  it('replaces, adds and removes parts of a line', () => {
    const src = 'db\ncapacity {\n  db 20k rps latency 4ms # tuned\n}';
    expect(setCapacity(src, 'db', 'latency', 9)).toBe('db\ncapacity {\n  db 20k rps latency 9ms # tuned\n}');
    expect(setCapacity(src, 'db', 'shards', 4)).toBe('db\ncapacity {\n  db 20k rps latency 4ms shards 4 # tuned\n}');
    expect(setCapacity(src, 'db', 'rate', null)).toBe('db\ncapacity {\n  db latency 4ms # tuned\n}');
  });

  it('swaps a rate for reads and removes an emptied line', () => {
    const src = 'db\ncapacity {\n  db 20k rps\n}';
    const reads = setCapacity(src, 'db', 'reads', 30000);
    expect(reads).toBe('db\ncapacity {\n  db reads 30000 rps\n}');
    expect(parse(reads).diagnostics).toEqual([]);
    expect(setCapacity(reads, 'db', 'reads', null)).toBe('db\ncapacity {\n}');
  });
});

describe('setEdgeLabel', () => {
  it('sets, replaces and clears a label', () => {
    expect(setEdgeLabel('a -> b', 'a->b', 'reads')).toBe('a -> b : reads');
    expect(setEdgeLabel('a -> b : old # c', 'a->b', 'new')).toBe('a -> b : new');
    expect(setEdgeLabel('a -> b : old', 'a->b', null)).toBe('a -> b');
  });

  it('leaves multi-line payloads alone', () => {
    const src = 'a -> b : {\n  "x": 1\n}';
    expect(setEdgeLabel(src, 'a->b', 'y')).toBe(src);
  });
});

describe('every edit', () => {
  const base = [
    '# Shop',
    'title "Shop"',
    'lb "LB" [Load Balancer] # entry',
    'group vpc "VPC" {',
    '  api "API" [REST API] x2 @core',
    '  db [PostgreSQL]',
    '}',
    'lb -> api : https',
    'api -> db',
    'capacity {',
    '  db 20k rps',
    '}',
    '',
    'usecase "Buy" {',
    '  lb -> api : POST /buy',
    '  api -> db : insert',
    '}',
    '',
  ].join('\n');

  const edits: [string, (s: string) => string, number[]][] = [
    ['tech', (s) => setTech(s, 'db', 'MySQL'), [6]],
    ['replicas', (s) => setReplicas(s, 'api', 4), [5]],
    ['owner', (s) => setOwner(s, 'db', 'data'), [6]],
    ['description', (s) => setDescription(s, 'lb', 'Public entry'), [3]],
    ['capacity', (s) => setCapacity(s, 'db', 'latency', 3), [11]],
    ['edge label', (s) => setEdgeLabel(s, 'api->db', 'SQL'), [9]],
  ];

  it.each(edits)('%s keeps the document valid and touches one line', (_, edit, changed) => {
    const result = edit(base);
    expect(parse(result).diagnostics).toEqual([]);
    const before = base.split('\n');
    const after = result.split('\n');
    expect(after).toHaveLength(before.length);
    const diff = before.flatMap((line, i) => (line === after[i] ? [] : [i + 1]));
    expect(diff).toEqual(changed);
  });

  it('adding a node keeps every existing line', () => {
    const { source } = addNode(base, { name: 'Cache', tech: 'Redis' });
    expect(parse(source).diagnostics).toEqual([]);
    expect(source.split('\n').filter((l) => l !== 'cache "Cache" [Redis]')).toEqual(base.split('\n'));
  });
});

describe('setSize', () => {
  it('sets, replaces and clears the instance size', () => {
    const big = setSize('db [PostgreSQL]', 'db', 'L');
    expect(big).toBe('db [PostgreSQL]\ncapacity {\n  db size L\n}\n');
    expect(parse(big).diagram.capacity?.[0].size).toBe('L');
    expect(setSize(big, 'db', 'M')).toContain('  db size M\n');
    expect(setSize(big, 'db', null)).toBe('db [PostgreSQL]\ncapacity {\n}\n');
  });
});

describe('clearPosition', () => {
  it('removes one node’s pos and leaves the others', () => {
    expect(clearPosition('a [Redis] pos 1,2 @t\nb pos 3,4', 'a')).toBe('a [Redis] @t\nb pos 3,4');
  });

  it('leaves a node without pos as it is', () => {
    expect(clearPosition('a [Redis]', 'a')).toBe('a [Redis]');
  });
});

describe('retargetConnection', () => {
  const src = 'api\ndb\ncache\napi -> db .planned : reads';

  it('moves the target, keeping the tag and the label', () => {
    expect(retargetConnection(src, 'api->db', 'api', 'cache')).toEqual({ source: 'api\ndb\ncache\napi -> cache .planned : reads' });
  });

  it('moves the source', () => {
    expect(retargetConnection(src, 'api->db', 'cache', 'db')).toEqual({ source: 'api\ndb\ncache\ncache -> db .planned : reads' });
  });

  it('keeps the arrow and a multi-line payload', () => {
    expect(retargetConnection('a\nb\nc\na ->> b : {\n  "x": 1\n}', 'a->b', 'a', 'c').source).toBe('a\nb\nc\na ->> c : {\n  "x": 1\n}');
  });

  it('refuses a loop or a connection that is already there', () => {
    expect(retargetConnection(src, 'api->db', 'api', 'api').error).toMatch(/one component to another/);
    expect(retargetConnection(`${src}\napi -> cache`, 'api->db', 'api', 'cache').error).toMatch(/already connected/);
  });

  it('leaves an unknown connection alone', () => {
    expect(retargetConnection(src, 'x->y', 'api', 'cache')).toEqual({ source: src });
  });
});

describe('copy, paste and duplicate', () => {
  const src = 'api "API" [REST API] @web\ndb [PostgreSQL] pos 100,200\ncache [Redis]\napi -> db : reads\napi -> cache\n\nusecase "Read" {\n  api -> db\n}\n';

  it('copies the nodes and only the connections between them', () => {
    expect(copyNodes(src, ['api', 'db'])).toBe('api "API" [REST API] @web\ndb [PostgreSQL] pos 100,200\napi -> db : reads\n');
  });

  it('copies a node that only connections declare as its bare id', () => {
    expect(copyNodes('a -> b', ['a', 'b'])).toBe('a\nb\na -> b\n');
  });

  it('pastes with fresh ids, renamed connections and pinned nodes moved, before the use cases', () => {
    const { source, ids } = pasteNodes(src, copyNodes(src, ['api', 'db']));
    expect(ids).toEqual(['api2', 'db2']);
    expect(source).toBe(
      'api "API" [REST API] @web\ndb [PostgreSQL] pos 100,200\ncache [Redis]\napi -> db : reads\napi -> cache\n' +
        'api2 "API 2" [REST API] @web\ndb2 [PostgreSQL] pos 140,240\napi2 -> db2 : reads\n\nusecase "Read" {\n  api -> db\n}\n',
    );
    expect(parse(source).diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  });

  it('numbers a copy whose name the diagram already shows, past the numbers taken', () => {
    const { source } = duplicateNodes('q "Queue"\nq2 "Queue 2"', ['q']);
    expect(parse(source).diagram.nodes.map((n) => n.name)).toEqual(['Queue', 'Queue 2', 'Queue 3']);
  });

  it('numbers a copy of a copy from the stem, but keeps a number that is part of the name', () => {
    expect(parse(duplicateNodes('q "Queue"\nq2 "Queue 2"', ['q2']).source).diagram.nodes.map((n) => n.name)).toEqual(['Queue', 'Queue 2', 'Queue 3']);
    expect(parse(duplicateNodes('y "Year 2024"', ['y']).source).diagram.nodes.map((n) => n.name)).toEqual(['Year 2024', 'Year 2024 2']);
  });

  it('copies a pinned member of a group without its pos, which only meant something inside the group', () => {
    expect(copyNodes('group g pos 1000,1000 {\n  a [REST API] pos 500,500\n}', ['a'])).toBe('a [REST API]\n');
  });

  it('keeps the ids when pasting into a diagram that does not use them', () => {
    expect(pasteNodes('x', 'api\ndb\napi -> db\n', { offset: { x: 0, y: 0 } })).toEqual({ source: 'x\napi\ndb\napi -> db\n', ids: ['api', 'db'] });
  });

  it('counts on from a numbered id and avoids taken ids', () => {
    expect(pasteNodes('api\napi2', 'api2\n', { taken: ['api3'] }).ids).toEqual(['api4']);
  });

  it('duplicates in one edit, payloads included', () => {
    const { source, ids } = duplicateNodes('a\nb\na -> b : {\n  "x": 1\n}', ['a', 'b']);
    expect(ids).toEqual(['a2', 'b2']);
    expect(source).toBe('a\nb\na -> b : {\n  "x": 1\n}\na2\nb2\na2 -> b2 : {\n  "x": 1\n}\n');
  });

  it('leaves groups and systems out', () => {
    expect(copyNodes('group g {\n  a\n}', ['g', 'a'])).toBe('a\n');
    expect(duplicateNodes('group g {\n}', ['g'])).toEqual({ source: 'group g {\n}', ids: [] });
  });
});
