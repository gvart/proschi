import { componentCatalog, techKey } from '../../catalog/componentCatalog';
import { builtinTypes, typeKey, type ResolvedType } from '../../dsl';
import { kindOf } from '../../dsl/kinds';
import type { Kind } from '../../dsl/types';

/**
 * The component palette's groups: the catalog sorted by what a component does
 * in a design (its simulation kind), not by vendor, so someone who does not
 * know the products still finds "a cache" or "a queue".
 */

export type PaletteEntry = (typeof componentCatalog)[number];

export interface PaletteGroup {
  id: string;
  label: string;
  entries: PaletteEntry[];
}

const GROUPS: { id: string; label: string; kinds: readonly Kind[] }[] = [
  { id: 'clients', label: 'Clients', kinds: ['client'] },
  { id: 'edge', label: 'Edge & CDN', kinds: ['edge', 'cdn', 'loadbalancer', 'gateway', 'dns'] },
  { id: 'compute', label: 'Compute & APIs', kinds: ['service', 'function'] },
  { id: 'data', label: 'Data stores', kinds: ['database', 'search', 'analytics', 'storage'] },
  { id: 'caches', label: 'Caches', kinds: ['cache'] },
  { id: 'queues', label: 'Queues & streams', kinds: ['queue', 'broker'] },
  { id: 'external', label: 'External', kinds: ['external'] },
];

/** Shapes that stand for a client; the other shapes (boxes, notes) go last. */
const CLIENT_SHAPES = new Set(['Actor', 'Browser', 'Mobile App']);
const SHAPES: PaletteGroup = { id: 'shapes', label: 'Shapes & notes', entries: [] };

// Groups need a block in the text, so they are written by hand.
const ENTRIES = componentCatalog.filter((c) => c.type !== 'group');

function groupOf(c: PaletteEntry): string {
  if (c.type === 'text' || (c.type === 'shape' && !CLIENT_SHAPES.has(c.techStack))) return SHAPES.id;
  const kind = kindOf({ kind: 'component', type: c.type, techStack: c.techStack });
  return GROUPS.find((g) => g.kinds.includes(kind))?.id ?? SHAPES.id;
}

/** Generic components (one per kind) come first in their group, then the products in catalog order. */
const rank = (c: PaletteEntry) => (c.category === 'Generic Components' || CLIENT_SHAPES.has(c.techStack) ? 0 : 1);

function matches(c: PaletteEntry, words: string[]): boolean {
  const text = `${c.techStack} ${c.searchTerms} ${'aliases' in c ? c.aliases.join(' ') : ''}`.toLowerCase();
  const key = techKey(text);
  return words.every((w) => text.includes(w) || key.includes(techKey(w)));
}

/** The palette's groups for a search (every word must match), without the empty ones. */
export function paletteGroups(query = ''): PaletteGroup[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const all = [...GROUPS.map(({ id, label }) => ({ id, label, entries: [] as PaletteEntry[] })), { ...SHAPES, entries: [] as PaletteEntry[] }];
  for (const c of ENTRIES) if (words.length === 0 || matches(c, words)) all.find((g) => g.id === groupOf(c))!.entries.push(c);
  // A search puts the names that start with it first: "redis" finds Redis before AWS ElastiCache.
  const named = (c: PaletteEntry) => (words.length > 0 && c.techStack.toLowerCase().startsWith(words[0]) ? 0 : 1);
  for (const g of all) g.entries.sort((a, b) => named(a) - named(b) || rank(a) - rank(b));
  // And the groups with such a name come first, so the top row is the one Enter takes (firstMatch), not "Azure Disk
  // Storage" from a group above Redis's.
  const leads = (g: PaletteGroup) => (g.entries.length > 0 ? named(g.entries[0]) : 1);
  return all.filter((g) => g.entries.length > 0).sort((a, b) => leads(a) - leads(b));
}

/** How many entries a group shows before "more", when nothing is searched. */
export const GROUP_PREVIEW = 6;

/** What Enter in the search adds: the first entry whose name starts with the search ("redis" is Redis), else the first shown. */
export function firstMatch(groups: PaletteGroup[], query: string): PaletteEntry | undefined {
  const q = query.trim().toLowerCase();
  const entries = groups.flatMap((g) => g.entries);
  return (q ? entries.find((e) => e.techStack.toLowerCase().startsWith(q)) : undefined) ?? entries[0];
}

/** A type the type picker offers: one the document declares, or a catalog component's. */
export interface TypeChoice {
  name: string;
  /** The catalog tech it is drawn with, for its icon. */
  icon?: string;
  doc?: string;
}

export interface TypeChoiceGroup {
  id: string;
  label: string;
  choices: TypeChoice[];
}

/**
 * The type picker's groups for a search: the document's own concrete types
 * first ("In this design"), then the catalog grouped as the palette groups it,
 * each with its type's `doc` line.
 */
export function typeChoices(declared: readonly ResolvedType[], query = ''): TypeChoiceGroup[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const own = declared.filter((t) => !t.abstract && words.every((w) => `${t.name} ${t.doc ?? ''}`.toLowerCase().includes(w)));
  const ownKeys = new Set(own.map((t) => typeKey(t.name)));
  const table = builtinTypes();
  const catalog = paletteGroups(query).map(({ id, label, entries }) => ({
    id,
    label,
    choices: entries.filter((e) => !ownKeys.has(typeKey(e.techStack))).map((e) => ({ name: e.techStack, icon: e.techStack, doc: table.get(typeKey(e.techStack))?.doc })),
  }));
  const design = own.length > 0 ? [{ id: 'design', label: 'In this design', choices: own.map((t) => ({ name: t.name, icon: t.icon, doc: t.doc })) }] : [];
  return [...design, ...catalog.filter((g) => g.choices.length > 0)];
}
