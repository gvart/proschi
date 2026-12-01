import { bracketDepth, tokenizeLine, type Token } from './lexer';
import { parse } from './parser';
import type { CapacityOverride, Diagram, DiagramNode, InstanceSize } from './types';

/**
 * Source-to-source edits used when the diagram is changed on the canvas. Each
 * edit touches as little text as possible so comments and formatting survive.
 */

export function setNodePosition(source: string, id: string, position: { x: number; y: number }): string {
  const pos = `pos ${Math.round(position.x)},${Math.round(position.y)}`;
  const decl = findDeclaration(source, id);
  if (!decl) return insertDeclaration(source, `${id} ${pos}`);

  const { tokens, lineText, firstProp } = decl;
  const at = tokens.findIndex((t, i) => i >= firstProp && t.kind === 'ident' && t.value === 'pos');
  if (at !== -1 && tokens[at + 3]?.kind === 'number') {
    return replaceInLine(source, decl.line, tokens[at].col - 1, end(tokens[at + 3]), pos);
  }

  const brace = tokens.findIndex((t) => t.kind === 'lbrace');
  if ((decl.node.kind === 'group' || decl.node.kind === 'system') && brace !== -1) {
    return replaceInLine(source, decl.line, tokens[brace].col - 1, tokens[brace].col - 1, `${pos} `);
  }
  const last = end(tokens[tokens.length - 1]);
  return replaceInLine(source, decl.line, last, last, ` ${pos}`, lineText);
}

export function renameNode(source: string, id: string, name: string): string {
  const clean = name.replace(/[\r\n]+/g, ' ').trim();
  if (!clean) return source;
  const quoted = `"${clean.replace(/[\\"]/g, '\\$&')}"`;
  const decl = findDeclaration(source, id);
  if (!decl) return insertDeclaration(source, `${id} ${quoted}`);

  const { tokens, firstProp } = decl;
  const current = tokens[firstProp];
  if (current?.kind === 'string') return replaceInLine(source, decl.line, current.col - 1, end(current), quoted);
  const idToken = tokens[firstProp - 1];
  return replaceInLine(source, decl.line, end(idToken), end(idToken), ` ${quoted}`);
}

/** Adds `from -> to`, with ` : label` when one is given (a new connection carries its target's protocol). */
export function addConnection(source: string, from: string, to: string, label?: string): string {
  if (from === to) return source;
  const { diagram } = parse(source);
  if (diagram.edges.some((e) => e.source === from && e.target === to)) return source;
  const clean = label ? cleanLabel(label).trim() : '';
  return insertDeclaration(source, `${from} -> ${to}${clean ? ` : ${clean}` : ''}`);
}

export type EditResult = { source: string; error?: undefined } | { source?: undefined; error: string };

/** Deletes architecture connections by their parsed ids (e.g. `a->b`, `a->b#2`). */
export function removeConnections(source: string, edgeIds: string[]): string {
  const { diagram } = parse(source);
  const lines = diagram.edges.filter((e) => edgeIds.includes(e.id)).map((e) => e.loc.line);
  return removeStatementLines(source, lines);
}

/**
 * Deletes a node's declaration and its connections. Refuses when the node is a
 * group or appears in a use case, since that would need edits the user should see.
 */
export function removeNode(source: string, id: string): EditResult {
  const { diagram } = parse(source);
  const node = diagram.nodes.find((n) => n.id === id);
  if (!node) return { source };
  if (node.kind === 'group') return { error: `"${node.name}" is a group; delete it in the text so its members are handled too.` };
  if (node.kind === 'system') return { error: `"${node.name}" is a system; delete its block in the text.` };
  const useCase = diagram.useCases.find((u) =>
    u.scenarios.some((sc) => sc.steps.some((s) => s.fromServiceId === id || s.toServiceId === id)),
  );
  if (useCase) return { error: `“${node.name}” is used in the use case “${useCase.name}”; remove those steps first.` };

  const lines = diagram.edges.filter((e) => e.source === id || e.target === id).map((e) => e.loc.line);
  if (!node.implicit) lines.push(node.loc.line);
  return { source: removeStatementLines(source, lines) };
}

/** Removes whole statements starting at the given lines, including multi-line payloads. */
function removeStatementLines(source: string, starts: number[]): string {
  const lines = source.split('\n');
  const drop = new Set<number>();
  for (const start of starts) {
    let index = start - 1;
    drop.add(index);
    const label = tokenizeLine(lines[index] ?? '', start).tokens.find((t) => t.kind === 'label')?.value ?? '';
    let depth = bracketDepth(label);
    while (depth > 0 && index + 1 < lines.length) {
      index++;
      drop.add(index);
      depth += bracketDepth(lines[index]);
    }
  }
  return lines.filter((_, i) => !drop.has(i)).join('\n');
}

/** Removes every `pos x,y` so the whole diagram is auto-laid-out again. */
export function clearPositions(source: string): string {
  const { diagram } = parse(source);
  const pinned = diagram.nodes.filter((n) => n.position && !n.implicit).sort((a, b) => b.loc.line - a.loc.line);
  return pinned.reduce((result, node) => clearPosition(result, node.id), source);
}

/** Removes a node's `pos x,y`, so the auto layout places it again. */
export function clearPosition(source: string, id: string): string {
  const decl = findDeclaration(source, id);
  if (!decl) return source;
  const { tokens, firstProp } = decl;
  const at = tokens.findIndex((t, i) => i >= firstProp && t.kind === 'ident' && t.value === 'pos');
  if (at === -1 || tokens[at + 3]?.kind !== 'number') return source;
  const prev = tokens[at - 1];
  const next = tokens[at + 4];
  // Remove the space before `pos` too, unless `pos` sits right before `{`.
  const from = next?.kind === 'lbrace' ? tokens[at].col - 1 : end(prev);
  const to = next?.kind === 'lbrace' ? next.col - 1 : end(tokens[at + 3]);
  return replaceInLine(source, decl.line, from, to, '');
}

/**
 * Moves one end of an architecture connection: `a -> b` becomes `from -> to`,
 * keeping its arrow, tag and label. Refused when it would connect a node to
 * itself or repeat a connection that is already there.
 */
export function retargetConnection(source: string, edgeId: string, from: string, to: string): EditResult {
  const { diagram } = parse(source);
  const edge = diagram.edges.find((e) => e.id === edgeId && e.loc.file === undefined);
  if (!edge || (edge.source === from && edge.target === to)) return { source };
  if (from === to) return { error: 'A connection goes from one component to another.' };
  if (diagram.edges.some((e) => e !== edge && e.source === from && e.target === to)) return { error: `'${from}' is already connected to '${to}'.` };
  const lineText = source.split('\n')[edge.loc.line - 1] ?? '';
  const { tokens } = tokenizeLine(lineText, edge.loc.line);
  const arrowAt = tokens.findIndex((t) => t.kind === 'arrow');
  if (arrowAt < 1 || tokens[arrowAt + 1]?.kind !== 'ident') return { source };
  // A port (`orders.api`) belongs to the end it is on, so a moved end loses it.
  const targetEnd = edge.targetPort ? arrowAt + 2 : arrowAt + 1;
  let result = source;
  // Right to left, so the source's columns stay valid.
  if (edge.target !== to) result = replaceInLine(result, edge.loc.line, tokens[arrowAt + 1].col - 1, end(tokens[targetEnd]), to);
  if (edge.source !== from) result = replaceInLine(result, edge.loc.line, tokens[0].col - 1, end(tokens[arrowAt - 1]), from);
  return { source: result };
}

/**
 * The text of the nodes `ids` and of the connections between them, as pasteNodes
 * takes it (and as it would be written in code). Groups, systems and what
 * imported files declare are left out. A group's member comes out of its
 * group, so its `pos` (the group's own coordinates) is left behind: the
 * layout places the copy.
 */
export function copyNodes(source: string, ids: Iterable<string>): string {
  const { diagram } = parse(source);
  const wanted = new Set(ids);
  const lines = source.split('\n');
  const out: string[] = [];
  const copied = new Set<string>();
  const unpin: string[] = [];
  for (const node of diagram.nodes) {
    if (!wanted.has(node.id) || node.kind === 'group' || node.kind === 'system' || node.loc.file !== undefined) continue;
    out.push(node.implicit ? node.id : lines[node.loc.line - 1].trim());
    copied.add(node.id);
    if (node.parent && node.position) unpin.push(node.id);
  }
  for (const edge of diagram.edges) {
    if (edge.loc.file !== undefined || edge.sourcePort || edge.targetPort || !copied.has(edge.source) || !copied.has(edge.target)) continue;
    const start = edge.loc.line - 1;
    const statement = lines.slice(start, statementEnd(lines, start) + 1);
    statement[0] = statement[0].trim();
    out.push(statement.join('\n'));
  }
  if (out.length === 0) return '';
  return unpin.reduce((text, id) => clearPosition(text, id), `${out.join('\n')}\n`);
}

/** `id` when no node has it yet, else the same with the next free number: `api` → `api2`, `api2` → `api3`. */
function freeId(id: string, used: Set<string>): string {
  const free = (candidate: string) => !used.has(candidate) && !RESERVED.has(candidate) && !/^x\d+$/.test(candidate);
  if (free(id)) return id;
  const stem = id.replace(/\d+$/, '') || id;
  for (let n = 2; ; n++) if (free(`${stem}${n}`)) return `${stem}${n}`;
}

export interface PasteOptions {
  /** Ids the text alone does not show, such as the nodes of an imported file (see uniqueId). */
  taken?: Iterable<string>;
  /** How far a pinned node lands from where it was copied, so the copy does not hide it; 40,40 by default. */
  offset?: { x: number; y: number };
}

/**
 * Adds the nodes and connections of `snippet` (see copyNodes), giving each node
 * an id no node uses yet (`api` → `api2`) and its connections the new ids. A
 * name the diagram already shows gets the next free number (`"API"` → `"API 2"`).
 * Returns the new ids in the snippet's order.
 */
export function pasteNodes(source: string, snippet: string, options: PasteOptions = {}): { source: string; ids: string[] } {
  const { diagram } = parse(snippet);
  const used = new Set([...parse(source).diagram.nodes.map((n) => n.id), ...(options.taken ?? [])]);
  const renamed = new Map<string, string>();
  for (const node of diagram.nodes) {
    if (node.kind === 'group' || node.kind === 'system') continue;
    const id = freeId(node.id, used);
    used.add(id);
    renamed.set(node.id, id);
  }
  if (renamed.size === 0) return { source, ids: [] };
  const lines = snippet.split('\n');
  const rename = (line: number, token: Token | undefined) => {
    const id = token?.kind === 'ident' ? renamed.get(token.value) : undefined;
    if (token && id) lines[line - 1] = lines[line - 1].slice(0, token.col - 1) + id + lines[line - 1].slice(end(token));
  };
  /** The snippet's lines (1-based) that are pasted: node declarations and connections, whole payloads included. */
  const keep = new Set<number>();
  // Nodes only a connection names are declared, so they are copied too.
  const implicit: string[] = [];
  for (const node of diagram.nodes) {
    const id = renamed.get(node.id);
    if (!id) continue;
    if (node.implicit) {
      implicit.push(id);
      continue;
    }
    rename(node.loc.line, tokenizeLine(lines[node.loc.line - 1], node.loc.line).tokens.find((t) => t.col === node.loc.col));
    keep.add(node.loc.line);
  }
  for (const edge of diagram.edges) {
    if (!renamed.has(edge.source) || !renamed.has(edge.target)) continue;
    const { tokens } = tokenizeLine(lines[edge.loc.line - 1], edge.loc.line);
    // Right to left, so the first id's column stays valid.
    rename(edge.loc.line, tokens[tokens.findIndex((t) => t.kind === 'arrow') + 1]);
    rename(edge.loc.line, tokens[0]);
    const last = statementEnd(lines, edge.loc.line - 1) + 1;
    for (let line = edge.loc.line; line <= last; line++) keep.add(line);
  }
  let result = insertDeclaration(source, [...implicit, ...lines.filter((_, i) => keep.has(i + 1))].join('\n'));
  const offset = options.offset ?? { x: 40, y: 40 };
  for (const node of diagram.nodes) {
    const id = renamed.get(node.id);
    if (id && node.position) result = setNodePosition(result, id, { x: node.position.x + offset.x, y: node.position.y + offset.y });
  }
  // A copy named like a component already there is told apart: "API" → "API 2" (the next number free).
  const names = new Set(parse(source).diagram.nodes.map((n) => n.name));
  for (const node of diagram.nodes) {
    const id = renamed.get(node.id);
    if (!id || node.implicit || node.name === node.id || !names.has(node.name)) continue;
    // A copy of a copy ("API 2", with "API" there) counts on from its stem; a name that only ends in a number ("Year 2024") is a stem itself.
    const numbered = / (\d+)$/.exec(node.name);
    const stem = numbered && Number(numbered[1]) >= 2 && names.has(node.name.slice(0, numbered.index)) ? node.name.slice(0, numbered.index) : node.name;
    let n = 2;
    while (names.has(`${stem} ${n}`)) n++;
    names.add(`${stem} ${n}`);
    result = renameNode(result, id, `${stem} ${n}`);
  }
  return { source: result, ids: [...renamed.values()] };
}

/** Copies the nodes `ids` and the connections between them beside the originals, in one edit (see pasteNodes). */
export function duplicateNodes(source: string, ids: Iterable<string>, options?: PasteOptions): { source: string; ids: string[] } {
  return pasteNodes(source, copyNodes(source, ids), options);
}

/** Words that start statements, so a new node never takes them as its id. */
const RESERVED = new Set(['title', 'summary', 'group', 'usecase', 'par', 'alt', 'import', 'traffic', 'requirements', 'capacity', 'entity', 'decision', 'test', 'pos', 'direction', 'layout', 'rank']);

/**
 * An id based on `base` (a name or a tech) that no node uses yet: `redis`, `redis2`, …
 * `taken` adds ids the text alone does not show, such as the nodes of an imported file.
 */
export function uniqueId(source: string, base: string, taken: Iterable<string> = []): string {
  const words = base.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  let stem = words.join('_').slice(0, 24).replace(/_+$/, '') || 'node';
  if (!/^[a-z_]/.test(stem)) stem = `n${stem}`;
  const used = new Set([...parse(source).diagram.nodes.map((n) => n.id), ...taken]);
  const free = (id: string) => !used.has(id) && !RESERVED.has(id) && !/^x\d+$/.test(id);
  if (free(stem)) return stem;
  for (let n = 2; ; n++) if (free(`${stem}${n}`)) return `${stem}${n}`;
}

export interface NewNode {
  /** Defaults to an id made from the name. */
  id?: string;
  name: string;
  /** A catalog tech stack such as `Redis`; left out for a plain shape. */
  tech?: string;
  position?: { x: number; y: number };
}

/** Declares a new node before the first use case and returns it with its id, which avoids `taken` too (see uniqueId). */
export function addNode(source: string, node: NewNode, taken?: Iterable<string>): { source: string; id: string } {
  const id = node.id ?? uniqueId(source, node.name || node.tech || 'node', taken);
  const parts = [id];
  const name = cleanText(node.name);
  if (name && name !== id) parts.push(quote(name));
  if (node.tech) parts.push(`[${cleanTech(node.tech)}]`);
  if (node.position) parts.push(`pos ${Math.round(node.position.x)},${Math.round(node.position.y)}`);
  return { source: insertDeclaration(source, parts.join(' ')), id };
}

/** Sets or clears the `[tech]` of a node. */
export function setTech(source: string, id: string, tech: string | null): string {
  const text = tech ? `[${cleanTech(tech)}]` : null;
  return setProperty(source, id, (t) => t.kind === 'tech', text);
}

/** Sets the `x3` replica count of a node; 1 removes it. */
export function setReplicas(source: string, id: string, replicas: number): string {
  const n = Math.max(1, Math.floor(replicas));
  return setProperty(source, id, (t) => (t.kind === 'ident' && /^x\d+$/.test(t.value)) || (t.kind === 'const' && t.value.startsWith('x$')), n > 1 ? `x${n}` : null);
}

/** Sets or clears the `@team` that owns a node. */
export function setOwner(source: string, id: string, team: string | null): string {
  const clean = team?.replace(/^@/, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return setProperty(source, id, (t) => t.kind === 'team', clean ? `@${clean}` : null);
}

/** Sets or clears a node's description, the second quoted string after its id. */
export function setDescription(source: string, id: string, description: string | null): string {
  const text = description ? cleanText(description) : '';
  const decl = findDeclaration(source, id);
  if (!decl) {
    if (!text) return source;
    return insertDeclaration(source, `${id} ${quote(id)} ${quote(text)}`);
  }
  const { tokens, firstProp } = decl;
  const strings = tokens.map((t, i) => ({ t, i })).filter(({ t, i }) => i >= firstProp && t.kind === 'string');
  const [name, current] = strings;
  if (current) {
    if (text) return replaceInLine(source, decl.line, current.t.col - 1, end(current.t), quote(text));
    return replaceInLine(source, decl.line, end(tokens[current.i - 1]), end(current.t), '');
  }
  if (!text) return source;
  if (name) return replaceInLine(source, decl.line, end(name.t), end(name.t), ` ${quote(text)}`);
  // A description needs a name before it.
  const idToken = tokens[firstProp - 1];
  return replaceInLine(source, decl.line, end(idToken), end(idToken), ` ${quote(decl.node.name)} ${quote(text)}`);
}

/**
 * Replaces the node property `match` finds, removes it (`text` null), or adds
 * it after the node's id, name and tech. Implicit nodes are declared first.
 */
function setProperty(source: string, id: string, match: (t: Token) => boolean, text: string | null): string {
  const decl = findDeclaration(source, id);
  if (!decl) {
    const node = parse(source).diagram.nodes.find((n) => n.id === id);
    return node && text ? insertDeclaration(source, `${id} ${text}`) : source;
  }
  const { tokens, firstProp } = decl;
  const at = tokens.findIndex((t, i) => i >= firstProp && match(t));
  if (at !== -1) {
    if (text) return replaceInLine(source, decl.line, tokens[at].col - 1, end(tokens[at]), text);
    return replaceInLine(source, decl.line, end(tokens[at - 1]), end(tokens[at]), '');
  }
  if (!text) return source;
  let head = firstProp - 1;
  while (tokens[head + 1] && (tokens[head + 1].kind === 'string' || tokens[head + 1].kind === 'tech')) head++;
  return replaceInLine(source, decl.line, end(tokens[head]), end(tokens[head]), ` ${text}`);
}

/** A capacity override the inspector can set; `rate` is the plain rps of a node. */
export type CapacityPart = 'rate' | 'reads' | 'writes' | 'latency' | 'availability' | 'cost' | 'timeout' | 'shards';

const CAPACITY_UNIT: Record<CapacityPart, (n: number) => string> = {
  rate: (n) => `${n} rps`,
  reads: (n) => `reads ${n} rps`,
  writes: (n) => `writes ${n} rps`,
  latency: (n) => `latency ${n}ms`,
  availability: (n) => `availability ${n}%`,
  cost: (n) => `cost ${n} usd/month`,
  timeout: (n) => `timeout ${n}ms`,
  shards: (n) => `shards ${Math.max(1, Math.floor(n))}`,
};

/** The parsed field of each part, so a caller can read the current value. */
export const CAPACITY_FIELD: Record<CapacityPart, keyof CapacityOverride> = {
  rate: 'rps',
  reads: 'readRps',
  writes: 'writeRps',
  latency: 'latencyMs',
  availability: 'availability',
  cost: 'costUsd',
  timeout: 'timeoutMs',
  shards: 'shards',
};

/**
 * Sets or clears one part of a node's line in the `capacity` block, adding the
 * line, or the block, when there is none. A rate replaces reads and writes and
 * the other way round, since they cannot be combined.
 */
export function setCapacity(source: string, node: string, part: CapacityPart, value: number | null): string {
  return setCapacityPart(source, node, part, value === null || !Number.isFinite(value) ? null : CAPACITY_UNIT[part](value));
}

/** Sets or clears a node's instance size (`size S|M|L`) in the `capacity` block. */
export function setSize(source: string, node: string, size: InstanceSize | null): string {
  return setCapacityPart(source, node, 'size', size ? `size ${size}` : null);
}

function setCapacityPart(source: string, node: string, part: CapacityPart | 'size', text: string | null): string {
  const parsed = parse(source);
  const existing = parsed.diagram.capacity?.find((c) => c.node === node && c.loc.file === undefined);

  if (!existing) {
    if (!text) return source;
    const block = parsed.blocks?.find((b) => b.kind === 'capacity');
    if (!block) return insertDeclaration(source, `capacity {\n  ${node} ${text}\n}`);
    const lines = source.split('\n');
    const indent = /^\s*/.exec(lines[block.start] ?? '')?.[0] || '  ';
    lines.splice(block.end - 1, 0, `${indent}${node} ${text}`);
    return lines.join('\n');
  }

  const line = existing.loc.line;
  const lineText = source.split('\n')[line - 1];
  const { tokens } = tokenizeLine(lineText, line);
  const spans = capacitySpans(tokens);
  const clashes: CapacityPart[] = part === 'rate' ? ['reads', 'writes'] : part === 'reads' || part === 'writes' ? ['rate'] : [];
  // Edit right to left so earlier columns stay valid.
  const edits: { from: number; to: number; insert: string }[] = [];
  const own = spans.find((s) => s.part === part);
  if (own) edits.push(text ? { from: own.from, to: own.to, insert: text } : { from: own.before, to: own.to, insert: '' });
  for (const s of spans) if (clashes.includes(s.part as CapacityPart) && text) edits.push({ from: s.before, to: s.to, insert: '' });
  if (!own && text) {
    const last = spans.length ? spans[spans.length - 1].to : end(tokens[0]);
    edits.push({ from: last, to: last, insert: ` ${text}` });
  }
  let updated = lineText;
  for (const e of edits.sort((a, b) => b.from - a.from)) updated = updated.slice(0, e.from) + e.insert + updated.slice(e.to);
  if (capacitySpans(tokenizeLine(updated, line).tokens).length === 0) return removeStatementLines(source, [line]);
  const lines = source.split('\n');
  lines[line - 1] = updated;
  return lines.join('\n');
}

/** The parts of a capacity line: their columns, and where the space before them starts. */
function capacitySpans(tokens: Token[]): { part: string; before: number; from: number; to: number }[] {
  const spans: { part: string; before: number; from: number; to: number }[] = [];
  const word = (t: Token | undefined, ...words: string[]) => t?.kind === 'ident' && words.includes(t.value);
  for (let i = 1; i < tokens.length; ) {
    const t = tokens[i];
    let size = 1;
    let part = t.value;
    if (t.kind === 'quantity' || t.kind === 'number') part = 'rate';
    else if (word(t, 'latency', 'availability', 'cost', 'timeout', 'reads', 'writes', 'shards', 'size', 'consistency', 'bandwidth', 'egress')) size = 2;
    else if (!word(t, 'durable', 'volatile')) break;
    const last = tokens[Math.min(i + size, tokens.length) - 1];
    spans.push({ part, before: end(tokens[i - 1]), from: t.col - 1, to: end(last) });
    i += size;
  }
  return spans;
}

/** Sets or clears the label of an architecture connection; multi-line payloads are left alone. */
export function setEdgeLabel(source: string, edgeId: string, label: string | null): string {
  const edge = parse(source).diagram.edges.find((e) => e.id === edgeId);
  if (!edge || edge.loc.file !== undefined) return source;
  const lineText = source.split('\n')[edge.loc.line - 1] ?? '';
  const { tokens } = tokenizeLine(lineText, edge.loc.line);
  const current = tokens.find((t) => t.kind === 'label');
  if (current && bracketDepth(current.value) > 0) return source;
  const clean = label ? cleanText(label) : '';
  // The label goes after the target, or after its `.tag`.
  const target = tokens[3]?.kind === 'tag' ? tokens[3] : tokens[2];
  if (!target) return source;
  const from = end(target);
  const to = current ? end(current) : from;
  return replaceInLine(source, edge.loc.line, from, to, clean ? ` : ${clean}` : '');
}

function cleanText(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').trim();
}

function cleanTech(tech: string): string {
  return cleanText(tech).replace(/[[\]]/g, '');
}

function quote(text: string): string {
  return `"${text.replace(/[\\"]/g, '\\$&')}"`;
}

interface Declaration {
  node: DiagramNode;
  line: number;
  lineText: string;
  tokens: Token[];
  /** Index of the first token after the id. */
  firstProp: number;
}

function findDeclaration(source: string, id: string): Declaration | null {
  const node = parse(source).diagram.nodes.find((n) => n.id === id && !n.implicit);
  if (!node) return null;
  const lineText = source.split('\n')[node.loc.line - 1] ?? '';
  const { tokens } = tokenizeLine(lineText, node.loc.line);
  const idIndex = tokens.findIndex((t) => t.kind === 'ident' && t.value === id && t.col === node.loc.col);
  if (idIndex === -1) return null;
  return { node, line: node.loc.line, lineText, tokens, firstProp: idIndex + 1 };
}

/** Adds a line before the first use case (they must stay last), or at the end. */
function insertDeclaration(source: string, text: string): string {
  const lines = source.split('\n');
  const useCaseLine = parse(source).diagram.useCases[0]?.loc.line;
  if (useCaseLine) {
    // Go above the blank lines that separate declarations from use cases.
    let at = useCaseLine - 1;
    while (at > 0 && lines[at - 1].trim() === '') at--;
    lines.splice(at, 0, text);
    return lines.join('\n');
  }
  if (source === '') return `${text}\n`;
  return source.endsWith('\n') ? `${source}${text}\n` : `${source}\n${text}\n`;
}

function replaceInLine(source: string, line: number, from: number, to: number, insert: string, lineText?: string): string {
  const lines = source.split('\n');
  const text = lineText ?? lines[line - 1];
  lines[line - 1] = text.slice(0, from) + insert + text.slice(to);
  return lines.join('\n');
}

function end(token: Token): number {
  return token.col - 1 + token.length;
}

// ---------------------------------------------------------------------------
// Use cases and scenarios (the canvas's Flows builder, docs/design/paid-plans.md P46).
// A use case is read as an outline of its own text: its steps, and its
// scenarios (`alt` branches that follow each other) with theirs, and its `par`
// blocks with theirs. Anything else in it (a block inside a branch) is kept and
// counted as written in code. The edits add, replace, move or remove whole
// lines, so the rest stays as it is.

/** How a step is drawn: a request `->`, its response `-->`, a message nobody waits for `->>`, or a call that fails `-x`. */
export type StepKind = 'request' | 'response' | 'async' | 'failed';

const STEP_ARROW: Record<StepKind, string> = { request: '->', response: '-->', async: '->>', failed: '-x' };

export interface OutlineStep {
  /** 1-based line of the step (its first line, for a multi-line payload). */
  line: number;
  from: string;
  to: string;
  kind: StepKind;
  label: string;
}

/** A `par { … }` block of the main flow or of a scenario: steps that run at the same time. */
export interface OutlineParallel {
  /** The line of `par {`, and of the `}` that closes it. */
  line: number;
  endLine: number;
  steps: OutlineStep[];
  /** Statements in it that are not plain steps, left to the code. */
  other: number;
}

export interface OutlineBranch {
  name: string;
  /** The line of `alt "name" … {`, and of the `}` that closes it. */
  line: number;
  endLine: number;
  /** The branch opens on the line that closes the one before (`} alt "B" {`). */
  shared: boolean;
  steps: OutlineStep[];
  /** Statements in it that are not plain steps (a nested block, a `par` block too), left to the code. */
  other: number;
  /** Its plain steps and `par` blocks in the order written (the `par` blocks are also counted in `other`). */
  items: OutlineBranchItem[];
}

export type OutlineBranchItem = { kind: 'step'; step: OutlineStep } | { kind: 'parallel'; block: OutlineParallel };

export type OutlineItem =
  | { kind: 'step'; step: OutlineStep }
  | { kind: 'scenarios'; branches: OutlineBranch[] }
  | { kind: 'parallel'; block: OutlineParallel }
  | { kind: 'other'; line: number };

export interface UseCaseOutline {
  name: string;
  /** The `usecase` line and the line of its closing `}`. */
  line: number;
  endLine: number;
  items: OutlineItem[];
}

/** The last line (0-based) of the statement starting at `index`: later than it when its label opens a payload. */
function statementEnd(lines: string[], index: number): number {
  const label = tokenizeLine(lines[index] ?? '', index + 1).tokens.find((t) => t.kind === 'label')?.value ?? '';
  let depth = bracketDepth(label);
  let at = index;
  while (depth > 0 && at + 1 < lines.length) {
    at++;
    depth += bracketDepth(lines[at]);
  }
  return at;
}

function readStep(tokens: Token[], line: number): OutlineStep | undefined {
  // `a -> b`, `a.port -> b`: the id, an optional port, the arrow, the id.
  const [a, b] = tokens;
  if (a?.kind !== 'ident') return undefined;
  const arrowAt = b?.kind === 'arrow' ? 1 : b?.kind === 'tag' && tokens[2]?.kind === 'arrow' ? 2 : -1;
  if (arrowAt === -1) return undefined;
  const to = tokens[arrowAt + 1];
  if (to?.kind !== 'ident') return undefined;
  const arrow = tokens[arrowAt].value;
  const kind = arrow === '-->' ? 'response' : arrow === '->>' ? 'async' : arrow === '-x' ? 'failed' : 'request';
  return { line, from: a.value, to: to.value, kind, label: tokens.find((t) => t.kind === 'label')?.value.trim() ?? '' };
}

/** The line (0-based) that closes the block opened at `index`. */
function blockEnd(lines: string[], index: number): number {
  let depth = 0;
  for (let i = index; i < lines.length; i++) {
    for (const t of tokenizeLine(lines[i], i + 1).tokens) {
      if (t.kind === 'lbrace') depth++;
      else if (t.kind === 'rbrace') depth--;
    }
    if (depth <= 0) return i;
  }
  return lines.length - 1;
}

/** The outline of the use case called `name` in this document's own text, or undefined when it has none. */
export function outlineOf(source: string, name: string): UseCaseOutline | undefined {
  const useCase = parse(source).diagram.useCases.find((u) => u.name === name && u.loc.file === undefined);
  if (!useCase) return undefined;
  const lines = source.split('\n');
  const items: OutlineItem[] = [];
  let group: OutlineBranch[] | undefined;
  /** The branch being read, if any. */
  let branch: OutlineBranch | undefined;
  /** The `par` block being read (of the main flow or of the branch), if any. */
  let parallel: OutlineParallel | undefined;
  const openBranch = (tokens: Token[], at: number, shared: boolean) => {
    branch = { name: tokens[1]?.value ?? '', line: at + 1, endLine: at + 1, shared, steps: [], other: 0, items: [] };
    if (!group) {
      group = [];
      items.push({ kind: 'scenarios', branches: group });
    }
    group.push(branch);
  };
  let i = useCase.loc.line;
  for (; i < lines.length; i++) {
    const { tokens } = tokenizeLine(lines[i], i + 1);
    if (tokens.length === 0) continue;
    const first = tokens[0];
    if (first.kind === 'rbrace' && parallel) {
      parallel.endLine = i + 1;
      parallel = undefined;
      continue;
    }
    if (first.kind === 'rbrace') {
      if (!branch) break;
      branch.endLine = i + 1;
      branch = undefined;
      // `} alt "B" {`: the next branch of the same scenarios.
      if (tokens[1]?.kind === 'ident' && tokens[1].value === 'alt') openBranch(tokens.slice(1), i, true);
      continue;
    }
    if (first.kind === 'ident' && first.value === 'alt' && !branch && !parallel) {
      openBranch(tokens, i, false);
      continue;
    }
    if (first.kind === 'ident' && first.value === 'par' && tokens[1]?.kind === 'lbrace' && !parallel) {
      parallel = { line: i + 1, endLine: i + 1, steps: [], other: 0 };
      if (branch) {
        branch.other++;
        branch.items.push({ kind: 'parallel', block: parallel });
      } else {
        group = undefined;
        items.push({ kind: 'parallel', block: parallel });
      }
      continue;
    }
    const step = readStep(tokens, i + 1);
    const end = step ? statementEnd(lines, i) : tokens.some((t) => t.kind === 'lbrace') ? blockEnd(lines, i) : i;
    if (parallel) {
      if (step) parallel.steps.push(step);
      else parallel.other++;
    } else if (branch) {
      if (step) {
        branch.steps.push(step);
        branch.items.push({ kind: 'step', step });
      } else branch.other++;
    } else {
      // Anything between two alt blocks ends their scenarios.
      group = undefined;
      items.push(step ? { kind: 'step', step } : { kind: 'other', line: i + 1 });
    }
    i = end;
  }
  return { name: useCase.name, line: useCase.loc.line, endLine: i + 1, items };
}

/** Adds an empty `usecase "name" { }` at the end of the document; nothing when the name is empty or taken. */
export function addUseCase(source: string, name: string): string {
  const clean = cleanText(name);
  if (!clean || parse(source).diagram.useCases.some((u) => u.name === clean)) return source;
  const block = `usecase ${quote(clean)} {\n}\n`;
  if (source.trim() === '') return block;
  return `${source.replace(/\n*$/, '')}\n\n${block}`;
}

/** Removes a use case's whole block, and the blank line before it. */
export function removeUseCase(source: string, name: string): string {
  const outline = outlineOf(source, name);
  if (!outline) return source;
  const lines = source.split('\n');
  let from = outline.line - 1;
  if (from > 0 && lines[from - 1].trim() === '') from--;
  lines.splice(from, outline.endLine - from);
  return lines.join('\n');
}

export interface NewStep {
  from: string;
  to: string;
  kind: StepKind;
  label?: string;
}

/** A label on one line whose brackets close, so it never swallows the lines after it. */
function cleanLabel(label: string): string {
  const text = cleanText(label);
  return bracketDepth(text) === 0 ? text : text.replace(/[{}[\]]/g, '');
}

function indentOf(line: string | undefined): string {
  return /^\s*/.exec(line ?? '')?.[0] ?? '';
}

/**
 * Appends a step to a use case: at the end of its main flow, or of its
 * scenario `scenario`. A request or message between two components that are
 * not connected yet connects them too, as the step needs, labelled with the
 * target's protocol.
 */
export function addStep(source: string, useCase: string, step: NewStep, scenario?: string, before?: number, design?: Diagram): EditResult {
  const outline = outlineOf(source, useCase);
  if (!outline) return { error: `There is no use case "${useCase}" in this design.` };
  if (step.from === step.to) return { error: 'A step goes from one component to another.' };
  const lines = source.split('\n');
  let at = outline.endLine - 1;
  let indent = `${indentOf(lines[outline.line - 1])}  `;
  if (before !== undefined) {
    // Before the step written at line `before`, in its block.
    if (!stepsOf(outline).some((s) => s.line === before)) return { error: 'There is no step on that line of this use case.' };
    at = before - 1;
    indent = indentOf(lines[at]);
  } else if (scenario !== undefined) {
    const branch = outline.items.flatMap((item) => (item.kind === 'scenarios' ? item.branches : [])).find((b) => b.name === scenario);
    if (!branch) return { error: `"${useCase}" has no scenario "${scenario}".` };
    at = branch.endLine - 1;
    indent = `${indentOf(lines[branch.line - 1])}  `;
  }
  lines.splice(at, 0, `${indent}${stepText(step)}`);
  return { source: withConnection(lines.join('\n'), step, design) };
}

/**
 * Adds a step right after the step written at line `after`, in its block (a
 * scenario's branch, a `par` block or the main flow): also where no step
 * follows it there, before the block that comes next.
 */
export function addStepAfter(source: string, useCase: string, step: NewStep, after: number, design?: Diagram): EditResult {
  const outline = outlineOf(source, useCase);
  if (!outline) return { error: `There is no use case "${useCase}" in this design.` };
  if (step.from === step.to) return { error: 'A step goes from one component to another.' };
  if (!stepsOf(outline).some((s) => s.line === after)) return { error: 'There is no step on that line of this use case.' };
  const lines = source.split('\n');
  lines.splice(statementEnd(lines, after - 1) + 1, 0, `${indentOf(lines[after - 1])}${stepText(step)}`);
  return { source: withConnection(lines.join('\n'), step, design) };
}

/** `a -> b : label`, the label kept on one line. */
function stepText(step: NewStep): string {
  const label = step.label ? cleanLabel(step.label) : '';
  return `${step.from} ${STEP_ARROW[step.kind]} ${step.to}${label ? ` : ${label}` : ''}`;
}

/**
 * The connection a request, message or failed call needs, labelled with its
 * target's protocol as one drawn on the canvas is. `design` is the whole
 * design with its imports (a practice problem's given): a connection or type
 * declared there counts, which the text alone can't see.
 */
function withConnection(source: string, step: NewStep, design?: Diagram): string {
  if (step.kind === 'response') return source;
  if (design?.edges.some((e) => e.source === step.from && e.target === step.to)) return source;
  const target = design?.nodes.find((n) => n.id === step.to) ?? parse(source).diagram.nodes.find((n) => n.id === step.to);
  return addConnection(source, step.from, step.to, target?.resolvedType?.protocol);
}

/** Every step of an outline: the main flow's, each scenario's and each parallel block's. */
function stepsOf(outline: UseCaseOutline): OutlineStep[] {
  return outline.items.flatMap((item) =>
    item.kind === 'step'
      ? [item.step]
      : item.kind === 'scenarios'
        ? item.branches.flatMap((b) => [...b.steps, ...parallelsIn(b.items).flatMap((p) => p.steps)])
        : item.kind === 'parallel'
          ? item.block.steps
          : [],
  );
}

function parallelsIn(items: (OutlineItem | OutlineBranchItem)[]): OutlineParallel[] {
  return items.flatMap((item) => (item.kind === 'parallel' ? [item.block] : []));
}

/** Every `par` block of an outline: the main flow's and each scenario's. */
function parallelsOf(outline: UseCaseOutline): OutlineParallel[] {
  return [...parallelsIn(outline.items), ...outline.items.flatMap((item) => (item.kind === 'scenarios' ? item.branches.flatMap((b) => parallelsIn(b.items)) : []))];
}

/** The use case (in this document's own text) with a step on `line`. */
function outlineWithStep(source: string, line: number): UseCaseOutline | undefined {
  for (const u of parse(source).diagram.useCases) {
    if (u.loc.file !== undefined) continue;
    const outline = outlineOf(source, u.name);
    if (outline && stepsOf(outline).some((s) => s.line === line)) return outline;
  }
  return undefined;
}

/** Replaces the step written at `line` (its whole payload too) with `step`, in the same place. */
export function setStep(source: string, line: number, step: NewStep, design?: Diagram): EditResult {
  if (step.from === step.to) return { error: 'A step goes from one component to another.' };
  if (!outlineWithStep(source, line)) return { error: 'There is no step on that line.' };
  const lines = source.split('\n');
  const last = statementEnd(lines, line - 1);
  lines.splice(line - 1, last - line + 2, `${indentOf(lines[line - 1])}${stepText(step)}`);
  return { source: withConnection(lines.join('\n'), step, design) };
}

/**
 * Moves the statement at `line` one place up or down among its siblings: a
 * step of the main flow past the step, scenarios or block next to it; a step
 * of a scenario or parallel block past the step next to it there.
 */
export function moveStep(source: string, line: number, direction: 'up' | 'down'): EditResult {
  const outline = outlineWithStep(source, line);
  if (!outline) return { error: 'There is no step on that line.' };
  const lines = source.split('\n');
  const range = (start: number, end: number) => ({ start, end });
  const stepRange = (s: OutlineStep) => range(s.line, statementEnd(lines, s.line - 1) + 1);
  // The sibling ranges (1-based, inclusive) of the step's own block.
  const inBlock = [...parallelsOf(outline).map((p) => p.steps), ...outline.items.flatMap((item) => (item.kind === 'scenarios' ? item.branches.map((b) => b.steps) : []))].find((steps) => steps.some((s) => s.line === line));
  const siblings = inBlock
    ? inBlock.map(stepRange)
    : outline.items.map((item) =>
        item.kind === 'step'
          ? stepRange(item.step)
          : item.kind === 'scenarios'
            ? range(item.branches[0].line, item.branches.at(-1)!.endLine)
            : item.kind === 'parallel'
              ? range(item.block.line, item.block.endLine)
              : range(item.line, blockEnd(lines, item.line - 1) + 1),
      );
  const i = siblings.findIndex((r) => r.start === line);
  const j = direction === 'up' ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= siblings.length) return { source };
  const [a, b] = i < j ? [siblings[i], siblings[j]] : [siblings[j], siblings[i]];
  const text = (r: { start: number; end: number }) => lines.slice(r.start - 1, r.end);
  // Swap the two ranges, keeping whatever lies between them (blank lines, comments).
  const swapped = [...lines.slice(0, a.start - 1), ...text(b), ...lines.slice(a.end, b.start - 1), ...text(a), ...lines.slice(b.end)];
  return { source: swapped.join('\n') };
}

/**
 * A place in a use case a step can go (the Flows view's insertion points):
 * before or right after the step on a line (in its block), at the end of a
 * scenario's branch or of a `par` block, or at the end of the main flow.
 */
export type StepPlace = { kind: 'before' | 'after'; line: number } | { kind: 'scenario'; name: string } | { kind: 'par'; line: number } | { kind: 'end' };

/**
 * Moves the step written at `line` (its whole payload too, re-indented) to
 * `place`, in one edit: into or out of a `par` block or a scenario's branch,
 * anywhere in its use case. A `par` block it leaves empty goes too. Dropped
 * where it already is, the text stays as it is.
 */
export function moveStepTo(source: string, line: number, place: StepPlace): EditResult {
  const outline = outlineWithStep(source, line);
  if (!outline) return { error: 'There is no step on that line.' };
  const lines = source.split('\n');
  const start = line - 1;
  const end = statementEnd(lines, start);
  const isStep = (l: number) => stepsOf(outline).some((s) => s.line === l);
  const inner = (opener: number) => `${indentOf(lines[opener - 1])}  `;
  // Where it goes (0-based, the line it goes before) and its indent there, in the text as it is.
  let at: number;
  let indent: string;
  if (place.kind === 'before' || place.kind === 'after') {
    if (!isStep(place.line)) return { error: 'There is no step on that line of this use case.' };
    if (place.line === line) return { source };
    at = place.kind === 'before' ? place.line - 1 : statementEnd(lines, place.line - 1) + 1;
    indent = indentOf(lines[place.line - 1]);
  } else if (place.kind === 'scenario') {
    const branch = outline.items.flatMap((item) => (item.kind === 'scenarios' ? item.branches : [])).find((b) => b.name === place.name);
    if (!branch) return { error: `"${outline.name}" has no scenario "${place.name}".` };
    at = branch.endLine - 1;
    indent = inner(branch.line);
  } else if (place.kind === 'par') {
    const block = parallelsOf(outline).find((p) => p.line === place.line);
    if (!block) return { error: 'There is no parallel block on that line.' };
    at = block.endLine - 1;
    indent = inner(block.line);
  } else {
    at = outline.endLine - 1;
    indent = inner(outline.line);
  }
  if (at === start || at === end + 1) return { source };
  const old = indentOf(lines[start]);
  const moved = lines.slice(start, end + 1).map((text, i) => (i === 0 ? `${indent}${text.trimStart()}` : text.startsWith(old) ? `${indent}${text.slice(old.length)}` : text));
  // The lines that go: the step's, and those of a `par` block it was the only step of.
  const gone = new Set(Array.from({ length: end - start + 1 }, (_, i) => start + i));
  const block = parallelsOf(outline).find((p) => p.steps.length === 1 && p.steps[0].line === line && p.other === 0);
  if (block) {
    if (at > block.line - 1 && at < block.endLine) return { source };
    gone.add(block.line - 1);
    gone.add(block.endLine - 1);
  }
  const out: string[] = [];
  for (let i = 0; i <= lines.length; i++) {
    if (i === at) out.push(...moved);
    if (i < lines.length && !gone.has(i)) out.push(lines[i]);
  }
  return { source: out.join('\n') };
}

/** The `"name"` string token that follows a line's leading keyword (`usecase "A"`, `alt "B"`), as its column range. */
function nameAfter(line: string, number: number, keyword: string): { from: number; to: number; value: string } | undefined {
  const tokens = tokenizeLine(line, number).tokens.filter((t) => t.kind !== 'rbrace');
  const [k, name] = tokens;
  if (k?.kind !== 'ident' || k.value !== keyword || name?.kind !== 'string') return undefined;
  return { from: name.col - 1, to: end(name), value: name.value };
}

/**
 * Renames a use case: its `usecase` line, and wherever a string names it
 * outside a declaration (the traffic block, tests, what-ifs).
 */
export function renameUseCase(source: string, from: string, to: string): EditResult {
  const clean = cleanText(to);
  if (!clean) return { error: 'Name the use case.' };
  if (clean === from) return { source };
  const useCases = parse(source).diagram.useCases.filter((u) => u.loc.file === undefined);
  if (!useCases.some((u) => u.name === from)) return { error: `There is no use case "${from}" in this design.` };
  if (useCases.some((u) => u.name === clean)) return { error: `There is a use case "${clean}" already.` };
  const lines = source.split('\n').map((text, i) => {
    const tokens = tokenizeLine(text, i + 1).tokens;
    // `id "Name" …`, `title "…"`, `alt "…"`: a string right after a leading word names something else, unless the word is usecase.
    const declares = tokens[0]?.kind === 'ident' && tokens[0].value !== 'usecase' && tokens[1]?.kind === 'string';
    let out = text;
    for (const t of [...tokens].reverse()) {
      if (t.kind !== 'string' || t.value !== from || (declares && t === tokens[1])) continue;
      out = `${out.slice(0, t.col - 1)}${quote(clean)}${out.slice(end(t))}`;
    }
    return out;
  });
  return { source: lines.join('\n') };
}

/** Renames a scenario of a use case: its `alt` line, and its share in the use case's traffic mix. */
export function renameScenario(source: string, useCase: string, from: string, to: string): EditResult {
  const clean = cleanText(to);
  if (!clean) return { error: 'Name the scenario.' };
  const outline = outlineOf(source, useCase);
  if (!outline) return { error: `There is no use case "${useCase}" in this design.` };
  const branches = outline.items.flatMap((item) => (item.kind === 'scenarios' ? item.branches : []));
  const branch = branches.find((b) => b.name === from);
  if (!branch) return { error: `"${useCase}" has no scenario "${from}".` };
  if (clean === from) return { source };
  if (branches.some((b) => b.name === clean)) return { error: `"${useCase}" already has a scenario "${clean}".` };
  const lines = source.split('\n');
  const at = branch.line - 1;
  const name = nameAfter(lines[at], at + 1, 'alt');
  if (!name) return { error: `"${from}" is written in a way the builder can't rename; rename it in the code.` };
  lines[at] = `${lines[at].slice(0, name.from)}${quote(clean)}${lines[at].slice(name.to)}`;
  // `"Use case" … mix "A" 90%, "B" 10%` in the traffic block.
  for (let i = 0; i < lines.length; i++) {
    const tokens = tokenizeLine(lines[i], i + 1).tokens;
    if (tokens[0]?.kind !== 'string' || tokens[0].value !== useCase || !tokens.some((t) => t.kind === 'ident' && t.value === 'mix')) continue;
    for (const t of [...tokens].reverse()) {
      if (t.kind === 'string' && t !== tokens[0] && t.value === from) lines[i] = `${lines[i].slice(0, t.col - 1)}${quote(clean)}${lines[i].slice(end(t))}`;
    }
  }
  return { source: lines.join('\n') };
}

/** Removes the step written at `line` (its whole payload too). */
export function removeStep(source: string, line: number): string {
  return removeStatementLines(source, [line]);
}

/**
 * Adds a scenario, an `alt "name" { }` branch, to a use case: after the
 * branches of its set of alternatives `set` (the first is 0), by default its
 * last set, or at the end of its main flow when it has none.
 */
export function addScenario(source: string, useCase: string, name: string, set?: number): EditResult {
  const clean = cleanText(name);
  if (!clean) return { error: 'Name the scenario.' };
  const outline = outlineOf(source, useCase);
  if (!outline) return { error: `There is no use case "${useCase}" in this design.` };
  const branches = outline.items.flatMap((item) => (item.kind === 'scenarios' ? item.branches : []));
  if (branches.some((b) => b.name === clean)) return { error: `"${useCase}" already has a scenario "${clean}".` };
  const lines = source.split('\n');
  const sets = outline.items.flatMap((item) => (item.kind === 'scenarios' ? [item.branches] : []));
  if (set !== undefined && !sets[set]) return { error: `"${useCase}" has no such set of scenarios.` };
  const last = set !== undefined ? sets[set].at(-1) : branches.at(-1);
  const at = last ? last.endLine : outline.endLine - 1;
  const indent = last ? indentOf(lines[last.endLine - 1]) : `${indentOf(lines[outline.line - 1])}  `;
  lines.splice(at, 0, `${indent}alt ${quote(clean)} {`, `${indent}}`);
  return { source: lines.join('\n') };
}

/** Removes a scenario and its steps; one that opens on the line closing another (`} alt "B" {`) is left to the code. */
export function removeScenario(source: string, useCase: string, name: string): EditResult {
  const branch = outlineOf(source, useCase)
    ?.items.flatMap((item) => (item.kind === 'scenarios' ? item.branches : []))
    .find((b) => b.name === name);
  if (!branch) return { source };
  if (branch.shared) return { error: `"${name}" opens on the line that closes the scenario before it; remove it in the code.` };
  const lines = source.split('\n');
  const closing = lines[branch.endLine - 1];
  if (tokenizeLine(closing, branch.endLine).tokens.length > 1) {
    // `} alt "C" {` closes this one and opens the next: the next keeps its opening.
    lines[branch.endLine - 1] = closing.replace(/^(\s*)\}\s*/, '$1');
    lines.splice(branch.line - 1, branch.endLine - branch.line);
  } else lines.splice(branch.line - 1, branch.endLine - branch.line + 1);
  return { source: lines.join('\n') };
}

// ---------------------------------------------------------------------------
// Steps that run at the same time: `par { … }` blocks, in a use case's main
// flow or in one of its scenarios. A `par` holds steps only, of any kind
// (requests, responses, messages, failed calls), and no `alt` or `par`.

/** The block a step is written in: the line that opens it (the use case's, a scenario's or a `par`'s), and whether it is a `par`. */
function blockOfStep(outline: UseCaseOutline, line: number): { opener: number; parallel: boolean } | undefined {
  const has = (steps: OutlineStep[]) => steps.some((s) => s.line === line);
  const parallel = parallelsOf(outline).find((p) => has(p.steps));
  if (parallel) return { opener: parallel.line, parallel: true };
  const branch = outline.items.flatMap((item) => (item.kind === 'scenarios' ? item.branches : [])).find((b) => has(b.steps));
  if (branch) return { opener: branch.line, parallel: false };
  if (outline.items.some((item) => item.kind === 'step' && item.step.line === line)) return { opener: outline.line, parallel: false };
  return undefined;
}

/** The `par` block opened at `line`, with the line that opens the block it is in. */
function findParallel(source: string, line: number): { block: OutlineParallel; opener: number } | undefined {
  for (const u of parse(source).diagram.useCases) {
    if (u.loc.file !== undefined) continue;
    const outline = outlineOf(source, u.name);
    if (!outline) continue;
    const main = parallelsIn(outline.items).find((p) => p.line === line);
    if (main) return { block: main, opener: outline.line };
    for (const b of outline.items.flatMap((item) => (item.kind === 'scenarios' ? item.branches : []))) {
      const block = parallelsIn(b.items).find((p) => p.line === line);
      if (block) return { block, opener: b.line };
    }
  }
  return undefined;
}

/** What `inner` indents by more than `outer`, or two spaces when it is not deeper. */
function indentStep(inner: string, outer: string): string {
  return inner.length > outer.length && inner.startsWith(outer) ? inner.slice(outer.length) : '  ';
}

/**
 * Wraps the steps written at `lines` (their first lines; multi-line payloads
 * move whole) in a `par { … }` block, so they run at the same time. They must
 * be two or more steps that follow each other in the same flow or scenario,
 * none of them in a `par` already.
 */
export function groupParallel(source: string, lines: number[]): EditResult {
  const starts = [...new Set(lines)].sort((a, b) => a - b);
  if (starts.length < 2) return { error: 'Choose at least two steps to run at the same time.' };
  const outline = outlineWithStep(source, starts[0]);
  const blocks = starts.map((line) => (outline ? blockOfStep(outline, line) : undefined));
  for (const [i, block] of blocks.entries()) {
    if (block) continue;
    return outlineWithStep(source, starts[i]) ? { error: 'Only steps of the same flow or scenario can run at the same time.' } : { error: `There is no step on line ${starts[i]}.` };
  }
  if (blocks.some((b) => b!.parallel)) return { error: 'A step you chose already runs at the same time as others; ungroup that block first.' };
  if (blocks.some((b) => b!.opener !== blocks[0]!.opener)) return { error: 'Only steps of the same flow or scenario can run at the same time.' };
  const text = source.split('\n');
  for (let k = 0; k + 1 < starts.length; k++) {
    // Only blank lines and comments may lie between two of them.
    for (let i = statementEnd(text, starts[k] - 1) + 1; i < starts[k + 1] - 1; i++) {
      if (tokenizeLine(text[i], i + 1).tokens.length > 0) return { error: 'Only steps that follow each other can run at the same time.' };
    }
  }
  const from = starts[0] - 1;
  const to = statementEnd(text, starts.at(-1)! - 1);
  const indent = indentOf(text[from]);
  const step = indentStep(indent, indentOf(text[blocks[0]!.opener - 1]));
  const body = text.slice(from, to + 1).map((l) => (l.trim() === '' ? l : `${step}${l}`));
  text.splice(from, to - from + 1, `${indent}par {`, ...body, `${indent}}`);
  return { source: text.join('\n') };
}

/** Removes the `par {` at `parLine` and its `}`, so its steps run one after another again. */
export function ungroupParallel(source: string, parLine: number): EditResult {
  const found = findParallel(source, parLine);
  if (!found) return { error: 'There are no steps that run at the same time on that line.' };
  const { block } = found;
  const text = source.split('\n');
  if (tokenizeLine(text[block.endLine - 1], block.endLine).tokens.length > 1) return { error: 'This block closes on a line with more code; ungroup it in the code.' };
  const outer = indentOf(text[block.line - 1]);
  const body = text.slice(block.line, block.endLine - 1);
  const first = body.find((l) => l.trim() !== '');
  const step = first === undefined ? '' : indentStep(indentOf(first), outer);
  const dedent = (l: string) => {
    if (!l.startsWith(outer) || l.trim() === '') return l;
    let n = 0;
    while (n < step.length && l[outer.length + n] === step[n]) n++;
    return outer + l.slice(outer.length + n);
  };
  text.splice(block.line - 1, block.endLine - block.line + 1, ...body.map(dedent));
  return { source: text.join('\n') };
}

/**
 * Appends a step to the `par` block opened at `parLine`, so it runs at the
 * same time as the steps there. It is written and connected as addStep does.
 */
export function addParallelStep(source: string, parLine: number, step: NewStep, design?: Diagram): EditResult {
  if (step.from === step.to) return { error: 'A step goes from one component to another.' };
  const found = findParallel(source, parLine);
  if (!found) return { error: 'There are no steps that run at the same time on that line.' };
  const { block, opener } = found;
  const lines = source.split('\n');
  const outer = indentOf(lines[block.line - 1]);
  const first = block.steps[0];
  const indent = first ? indentOf(lines[first.line - 1]) : `${outer}${indentStep(outer, indentOf(lines[opener - 1]))}`;
  lines.splice(block.endLine - 1, 0, `${indent}${stepText(step)}`);
  return { source: withConnection(lines.join('\n'), step, design) };
}

/**
 * Gives a component a type of its own with operations (docs/TYPES.md): writes
 * `type Name extends Parent { op … }` before the first declaration (after the
 * title and imports) and makes `node` one of it. For a component whose type
 * takes any label, so its steps get checked and their reads and writes known.
 */
export function giveOperations(source: string, node: string, name: string, parent: string, ops: { name: string; access: 'read' | 'write' }[]): EditResult {
  const clean = cleanText(name).replace(/[[\]{}"]/g, '');
  if (!clean) return { error: 'Name the type.' };
  const { diagram } = parse(source);
  if (!diagram.nodes.some((n) => n.id === node)) return { error: `There is no component '${node}' in this design.` };
  if ((diagram.types ?? []).some((t) => t.name.toLowerCase() === clean.toLowerCase())) return { error: `There is a type "${clean}" already.` };
  const names = (access: 'read' | 'write') => [...new Set(ops.filter((o) => o.access === access).map((o) => (/^[A-Za-z_]\w*$/.test(o.name) ? o.name : quote(o.name))))];
  const typeName = /^[A-Za-z_]\w*$/.test(clean) ? clean : `[${clean}]`;
  const block = [`type ${typeName} extends ${/^[A-Za-z_]\w*$/.test(parent) ? parent : `[${parent}]`} {`, ...(['write', 'read'] as const).flatMap((a) => (names(a).length ? [`  op ${a} ${names(a).join(', ')}`] : [])), '}', ''];
  const lines = source.split('\n');
  let at = 0;
  while (at < lines.length && /^\s*(title\b|import\b|#|$)/.test(lines[at])) at++;
  // Keep a blank line after the title and imports, if there is one.
  while (at > 0 && lines[at - 1].trim() === '') at--;
  lines.splice(at, 0, ...(at > 0 ? ['', ...block.slice(0, -1)] : block));
  return { source: setTech(lines.join('\n'), node, clean) };
}

// ---------------------------------------------------------------------------
// What-ifs from the canvas (docs/design/paid-plans.md P57): the traffic slider
// and "Simulate down" are saved as a `whatif` block, or written to the
// traffic block itself.

/** What a what-if saved from the canvas changes: use cases' traffic multiplied, nodes down. */
export interface NewWhatIf {
  traffic?: { useCase: string; multiply: number }[];
  fail?: string[];
}

/** `3`, `1.5`, `0.75`: at most two decimals, no trailing zeros. */
const decimal = (n: number) => String(Number(n.toFixed(2)));

/**
 * Appends `whatif "Name" { traffic "UC" x3 … fail id … }` at the end of the
 * text. A name already taken gets ` (2)`, ` (3)`…; the name used comes back.
 */
export function addWhatIf(source: string, name: string, changes: NewWhatIf): { source: string; name: string } {
  const taken = new Set((parse(source).diagram.whatifs ?? []).map((w) => w.name));
  const base = cleanText(name) || 'What-if';
  let unique = base;
  for (let n = 2; taken.has(unique); n++) unique = `${base} (${n})`;
  const lines = [
    `whatif ${quote(unique)} {`,
    ...(changes.traffic ?? []).map((t) => `  traffic ${quote(t.useCase)} x${decimal(t.multiply)}`),
    ...(changes.fail ?? []).map((id) => `  fail ${id}`),
    '}',
  ];
  const trimmed = source.replace(/\s+$/, '');
  return { source: `${trimmed}${trimmed ? '\n\n' : ''}${lines.join('\n')}\n`, name: unique };
}

/** `300k rps`, `1.5m rps`, `40 rps`. */
export function rateText(rps: number): string {
  if (rps >= 1e6) return `${decimal(rps / 1e6)}m rps`;
  if (rps >= 1e3) return `${decimal(rps / 1e3)}k rps`;
  return `${decimal(rps)} rps`;
}

/**
 * Multiplies the rate of every line of this file's `traffic` block by
 * `factor`, rewriting it in rps (`100k rps` × 3 is `300k rps`). A line whose
 * rate is not a plain quantity is left as it is.
 */
export function scaleTraffic(source: string, factor: number): string {
  const lines = source.split('\n');
  for (const entry of parse(source).diagram.traffic ?? []) {
    if (entry.loc.file) continue;
    const text = lines[entry.loc.line - 1];
    if (text === undefined) continue;
    const { tokens } = tokenizeLine(text, entry.loc.line);
    const at = tokens.findIndex((t) => t.kind === 'string' && t.value === entry.useCase);
    const rate = at === -1 ? undefined : tokens[at + 1];
    if (rate?.kind !== 'quantity' && rate?.kind !== 'number') continue;
    lines[entry.loc.line - 1] = text.slice(0, rate.col - 1) + rateText(entry.rps * factor) + text.slice(end(rate));
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Renaming a node's id (the canvas's "ids follow names"). Every reference is an
// identifier token, so the text is read token by token: strings, labels,
// payloads and comments are never touched.

/** Blocks whose lines name no node of this document: a type's ops, an entity's fields, a decision, a system's team file. */
const NO_REFERENCES = new Set(['type', 'entity', 'decision', 'system']);

/** What a line that opens a block opens, from its first words (`} alt "Next" {` opens an alt). */
function blockKind(tokens: Token[]): string {
  const [first, second] = tokens;
  if (first?.kind === 'rbrace') return second?.kind === 'ident' ? second.value : 'other';
  if (first?.kind !== 'ident') return 'other';
  if (first.value === 'abstract' && second?.kind === 'ident' && second.value === 'type') return 'type';
  return first.value;
}

/** Whether a node may take `id`: an identifier no node uses, not a keyword or a replica count (see uniqueId). */
function isFreeId(source: string, id: string, taken: Iterable<string> = []): boolean {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(id) || RESERVED.has(id) || /^x\d+$/.test(id)) return false;
  return !new Set([...parse(source).diagram.nodes.map((n) => n.id), ...taken]).has(id);
}

/**
 * Renames the node `oldId` to `newId` everywhere this document names it: its
 * declaration, connections and steps (`old.port` too), group membership,
 * capacity, entities, tests and what-ifs. Refused when `newId` is not free
 * (`taken` adds ids the text alone does not show), or this document has no `oldId`.
 */
export function renameId(source: string, oldId: string, newId: string, taken?: Iterable<string>): EditResult {
  if (oldId === newId) return { source };
  if (!parse(source).diagram.nodes.some((n) => n.id === oldId && n.loc.file === undefined)) return { error: `There is no '${oldId}' here.` };
  if (!isFreeId(source, newId, taken)) return { error: `'${newId}' can't be used as an id here.` };
  const lines = source.split('\n');
  /** The kinds of the blocks open at this line, innermost last. */
  const blocks: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const { tokens } = tokenizeLine(lines[i], i + 1);
    if (tokens.length === 0) continue;
    const inside = blocks.some((b) => NO_REFERENCES.has(b));
    const kind = blockKind(tokens);
    const opens = tokens[tokens.length - 1].kind === 'lbrace';
    if (tokens[0].kind === 'rbrace') blocks.pop();
    if (opens) blocks.push(kind);
    // A type's header names types, `let` a constant, `import` a file; an entity's header names the entity, then the node it is `in`;
    // `any cache` names a kind.
    if (!inside && kind !== 'type' && kind !== 'let' && kind !== 'import') {
      const isNode = (at: number) => !(kind === 'entity' && at === 1) && !(tokens[at - 1]?.kind === 'ident' && tokens[at - 1].value === 'any');
      const named = tokens.filter((t, at) => t.kind === 'ident' && t.value === oldId && isNode(at));
      let text = lines[i];
      for (const t of named.reverse()) text = text.slice(0, t.col - 1) + newId + text.slice(end(t));
      lines[i] = text;
    }
    // A payload over several lines is text.
    i = statementEnd(lines, i);
  }
  return { source: lines.join('\n') };
}
