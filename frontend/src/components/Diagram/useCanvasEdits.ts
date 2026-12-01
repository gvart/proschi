import { useRef } from 'react';
import { parse } from '../../dsl';
import type { Diagram } from '../../dsl/types';
import { clearPosition, clearPositions, copyNodes, removeConnections, removeNode, duplicateNodes, pasteNodes, retargetConnection, setEdgeLabel, setNodePosition, type PasteOptions } from '../../dsl/edit';
import { insertBetween } from './addFlow';
import { MOD_KEY } from '../Playground/modKey';
import { freePlace } from '../../dsl/autoLayout';

/** The components drawn now, with the size the canvas measured (React Flow's nodes): where a pinned copy can go. */
export type DrawnNodes = readonly { id: string; position: { x: number; y: number }; positionAbsolute?: { x: number; y: number }; width?: number | null; height?: number | null; hidden?: boolean; type?: string }[];

/** A component's size before the canvas measures it (autoLayout's COMPONENT_SIZE). */
const COMPONENT = { width: 240, height: 60 };

/**
 * How far pinned copies (of nodes pinned at `pinned`, by id) move so that, together, they land on free space: beside
 * the originals when there is room, else the nearest free place (freePlace). Without the drawn nodes, a step down and
 * right as before.
 */
function copyOffset(pinned: readonly { id: string; position: { x: number; y: number } }[], drawn: DrawnNodes | undefined, step: number, source: string) {
  if (pinned.length === 0 || !drawn) return { x: 40 * step, y: 40 * step };
  const byId = new Map(drawn.map((n) => [n.id, n]));
  const boxes = pinned.map(({ id, position }) => ({ position, width: byId.get(id)?.width ?? COMPONENT.width, height: byId.get(id)?.height ?? COMPONENT.height }));
  const left = Math.min(...boxes.map((b) => b.position.x));
  const top = Math.min(...boxes.map((b) => b.position.y));
  const group = { position: { x: left, y: top }, width: Math.max(...boxes.map((b) => b.position.x + b.width)) - left, height: Math.max(...boxes.map((b) => b.position.y + b.height)) - top };
  const others = drawn
    .filter((n) => !n.hidden && n.type !== 'groupNode')
    .map((n) => ({ position: n.positionAbsolute ?? n.position, width: n.width ?? COMPONENT.width, height: n.height ?? COMPONENT.height }));
  // What the text pins but the canvas hasn't drawn yet (a paste a moment ago) is in the way too.
  for (const n of parse(source).diagram.nodes)
    if (n.position && !n.parent && !byId.has(n.id)) others.push({ position: n.position, width: COMPONENT.width, height: COMPONENT.height });
  const at = freePlace(group, others);
  return { x: at.x - left, y: at.y - top };
}

/**
 * The text edits behind canvas gestures that both editable canvases share
 * (the editor's DiagramView and practice's EditableCanvas): dragging to pin,
 * Auto-layout, deleting, copy, paste and duplicate, reconnecting an edge's end,
 * reversing, relabelling or splitting a connection, and unpinning. Every one is a dsl/edit.ts edit of `source`; nodes and edges from
 * an imported file stay as they are, with a notice saying why.
 */
interface CanvasEditsOptions {
  /** This document's text. */
  source: string;
  /** The diagram drawn (with its imports), for the edges a reconnect names. */
  diagram: Diagram;
  /** Applies one edit to the text. */
  apply: (edit: (source: string) => string) => void;
  /** Nodes declared in imported files (id → file). */
  imported: ReadonlyMap<string, string>;
  onNotice: (message: string) => void;
  /** The canvas shows a design in another file (the editor navigated into a system), where nothing is added. */
  lockedIn?: string;
  /** The imported files can't be edited (practice: the problem's own): notices don't send the reader there. */
  fixedImports?: boolean;
}

export function useCanvasEdits({ source, diagram, apply, imported, onNotice, lockedIn, fixedImports = false }: CanvasEditsOptions) {
  /** Why something of `file` is left as it is, and where to `change` it when the reader can. */
  /** Why `what` (one item, or `count` of them) can't be changed here: it comes with the problem, or another file declares it. */
  const elsewhere = (file: string, change: string, what = 'That', count = 1) =>
    fixedImports ? `${what} ${count === 1 ? 'comes' : 'come'} with the problem; ${count === 1 ? 'it stays' : 'they stay'}.` : `Declared in ${file}; ${change} ${count === 1 ? 'it' : 'them'} there.`;
  /** What Ctrl/Cmd+C on the canvas copied (see copyNodes), and how often it was pasted since, so each paste lands a step further. */
  const clipboard = useRef<{ text: string; pastes: number } | null>(null);

  /** Writes dragged nodes' `pos x,y`; imported ones are left to their file. */
  const move = (moved: { id: string; position: { x: number; y: number } }[]) => {
    const own = moved.filter((n) => !imported.has(n.id));
    if (own.length > 0) apply((src) => own.reduce((acc, n) => setNodePosition(acc, n.id, n.position), src));
  };
  /** Removes every `pos x,y`: the layout is automatic again. */
  const resetLayout = () => apply(clearPositions);

  const copy = (ids: string[]) => {
    const text = copyNodes(source, ids.filter((id) => !imported.has(id)));
    if (!text) return onNotice('Groups, systems and imported components are copied in the code.');
    clipboard.current = { text, pastes: 0 };
    // Also as text, to paste into the code or another app; the canvas pastes its own copy.
    navigator.clipboard?.writeText(text).catch(() => undefined);
    const count = parse(text).diagram.nodes.length;
    onNotice(`Copied ${count === 1 ? 'a component' : `${count} components`}; ${MOD_KEY}+V pastes.`);
  };
  /** Applies a paste in one edit and returns the new nodes' ids, so the canvas selects them. */
  const addOnCanvas = (paste: (src: string, options: PasteOptions) => { source: string; ids: string[] }, pinned: readonly { id: string; position: { x: number; y: number } }[], step: number, drawn?: DrawnNodes) => {
    if (lockedIn) {
      onNotice(`This is the design in ${lockedIn}; add components there.`);
      return undefined;
    }
    const options = { taken: [...imported.keys()], offset: copyOffset(pinned, drawn, step, source) };
    const { ids } = paste(source, options);
    if (ids.length > 0) apply((src) => paste(src, options).source);
    return ids;
  };
  /** Pastes the copy; with the components `drawn` now, pinned ones land on free space. */
  const paste = (drawn?: DrawnNodes) => {
    const clip = clipboard.current;
    if (!clip) return undefined;
    clip.pastes++;
    const pinned = parse(clip.text).diagram.nodes.flatMap((n) => (n.position && !n.parent ? [{ id: n.id, position: n.position }] : []));
    const ids = addOnCanvas((src, options) => pasteNodes(src, clip.text, options), pinned, clip.pastes, drawn);
    // In place of "Copied…", which would stay up as if nothing happened.
    if (ids?.length) onNotice(`Pasted ${ids.length === 1 ? 'a component' : `${ids.length} components`}; ${MOD_KEY}+Z undoes.`);
    return ids;
  };
  /** Duplicates `ids`; with the components `drawn` now, pinned copies land on free space. */
  const duplicate = (ids: string[], drawn?: DrawnNodes) => {
    const own = ids.filter((id) => !imported.has(id));
    // What is copied (not groups or systems), at the top level where its `pos` is the canvas's.
    const pinned = parse(copyNodes(source, own)).diagram.nodes.flatMap((n) => (n.position && !n.parent ? [{ id: n.id, position: n.position }] : []));
    const added = addOnCanvas((src, options) => duplicateNodes(src, own, options), pinned, 1, drawn);
    // Some (or all) were left out as another file's: say which, rather than leave the reader to count.
    const left = ids.filter((id) => imported.has(id));
    if (added && left.length > 0 && (added.length > 0 || own.length === 0)) {
      const one = left.length === 1;
      const who = one ? `“${diagram.nodes.find((n) => n.id === left[0])?.name ?? left[0]}”` : `${left.length} components`;
      const files = [...new Set(left.map((id) => imported.get(id)))];
      const file = files.length === 1 ? files[0] : 'other files';
      const done = added.length > 0 ? 'Duplicated the rest; ' : '';
      onNotice(done + (fixedImports ? `${who} ${one ? 'comes' : 'come'} with the problem, so not copied.` : `${who} ${one ? 'is' : 'are'} declared in ${file}: duplicate there.`));
    } else if (added?.length === 0) onNotice('Groups and systems are duplicated in the code.');
    else if (added) onNotice(`Duplicated ${added.length === 1 ? 'a component' : `${added.length} components`}; ${MOD_KEY}+Z undoes.`);
    return added;
  };
  /** Moves an end of a connection to another node (an edge's end dragged onto it). */
  const reconnect = (edgeId: string, from: string, to: string) => {
    const edge = diagram.edges.find((e) => e.id === edgeId);
    if (!edge) return;
    if (lockedIn || edge.loc.file || imported.has(from) || imported.has(to)) {
      return onNotice(`Declared in ${lockedIn ?? edge.loc.file ?? imported.get(from) ?? imported.get(to)}; connect it there.`);
    }
    // Edge ids count duplicates across every file; the text edit needs this document's own id.
    const rootId = parse(source).diagram.edges.find((r) => r.loc.line === edge.loc.line)?.id;
    if (!rootId) return;
    const result = retargetConnection(source, rootId, from, to);
    if (result.error !== undefined) return onNotice(result.error);
    apply((src) => retargetConnection(src, rootId, from, to).source ?? src);
  };
  /** This document's own id of connection `edgeId`, or why it can't be changed here. */
  const ownEdge = (edgeId: string): string | undefined => {
    const edge = diagram.edges.find((e) => e.id === edgeId);
    if (!edge) return undefined;
    if (lockedIn || edge.loc.file) {
      onNotice(lockedIn ? `This is the design in ${lockedIn}; change it there.` : elsewhere(edge.loc.file!, 'change', 'That connection'));
      return undefined;
    }
    // Edge ids count duplicates across every file; the text edit needs this document's own id.
    return parse(source).diagram.edges.find((r) => r.loc.line === edge.loc.line)?.id;
  };
  /** Turns a connection around: `a -> b` becomes `b -> a`. */
  const reverse = (edgeId: string) => {
    const id = ownEdge(edgeId);
    const edge = id && parse(source).diagram.edges.find((e) => e.id === id);
    if (!id || !edge) return;
    const result = retargetConnection(source, id, edge.target, edge.source);
    if (result.error !== undefined) return onNotice(result.error);
    apply((src) => retargetConnection(src, id, edge.target, edge.source).source ?? src);
  };
  /** Sets a connection's label; an empty one clears it. */
  const relabel = (edgeId: string, label: string) => {
    const id = ownEdge(edgeId);
    if (id) apply((src) => setEdgeLabel(src, id, label.trim() || null));
  };
  /** Adds a component of `tech` in the middle of a connection; returns its id. */
  const insert = (edgeId: string, tech: string): string | undefined => {
    const id = ownEdge(edgeId);
    if (!id) return undefined;
    const result = insertBetween(source, id, tech, imported.keys());
    if ('error' in result) {
      onNotice(result.error);
      return undefined;
    }
    apply(() => result.source);
    return result.id;
  };
  const unpin = (id: string) => {
    if (imported.has(id)) return onNotice(`'${id}' is declared in ${imported.get(id)}; unpin it there.`);
    apply((src) => clearPosition(src, id));
  };
  /**
   * Deletes nodes and connections in one edit; those of another file stay, with a notice. Returns whether anything
   * was deleted, so the canvas keeps a selection nothing came of.
   */
  const remove = (nodeIds: string[], edgeIds: string[]): boolean => {
    if (lockedIn) {
      onNotice(`This is the design in ${lockedIn}; delete it there.`);
      return false;
    }
    const nodes = nodeIds.filter((id) => !imported.has(id));
    const edges = diagram.edges.filter((e) => edgeIds.includes(e.id) && !e.loc.file);
    const kept = nodeIds.length - nodes.length + edgeIds.length - edges.length;
    const keptFile = imported.get(nodeIds.find((id) => imported.has(id)) ?? '') ?? diagram.edges.find((e) => edgeIds.includes(e.id) && e.loc.file)?.loc.file;
    if (nodes.length + edges.length === 0) {
      const what = kept > 1 ? `These ${kept} items` : nodeIds.length === 1 ? `“${diagram.nodes.find((n) => n.id === nodeIds[0])?.name ?? nodeIds[0]}”` : 'That connection';
      if (keptFile) onNotice(elsewhere(keptFile, 'delete', what, kept));
      return false;
    }
    // Each component that can't go (a use case uses it) stays, and the rest goes: one edit, and a notice of what stayed.
    const blocked: { id: string; why: string; name?: string }[] = [];
    // So does a connection a use case's step goes along: its ends stay (they are in the use case), and so must it.
    const nameOf = (id: string) => blocked.find((b) => b.id === id)?.name ?? diagram.nodes.find((n) => n.id === id)?.name ?? id;
    const going = edges.filter((e) => {
      const use = diagram.useCases.find((u) =>
        u.scenarios.some((sc) => sc.steps.some((st) => (st.fromServiceId === e.source && st.toServiceId === e.target) || (st.fromServiceId === e.target && st.toServiceId === e.source))),
      );
      if (use) blocked.push({ id: e.id, name: `the connection ${nameOf(e.source)} → ${nameOf(e.target)}`, why: `Used in the use case “${use.name}”; remove those steps first.` });
      return !use;
    });
    // removeNode only sees this document's use cases.
    for (const id of nodes) {
      const usedElsewhere = diagram.useCases.find((u) => u.loc.file && u.scenarios.some((sc) => sc.steps.some((st) => st.fromServiceId === id || st.toServiceId === id)));
      if (usedElsewhere) blocked.push({ id, why: `Used in the use case “${usedElsewhere.name}” in ${usedElsewhere.loc.file}; remove those steps first.` });
    }
    // Edge ids count duplicates across every file; the text edit needs this document's own ids.
    const rootEdges = parse(source).diagram.edges;
    const rootIds = going.flatMap((e) => rootEdges.filter((r) => r.loc.line === e.loc.line).map((r) => r.id));
    let next = removeConnections(source, rootIds);
    for (const id of nodes) {
      if (blocked.some((b) => b.id === id)) continue;
      const result = removeNode(next, id);
      if (result.error !== undefined) blocked.push({ id, why: result.error });
      else next = result.source;
    }
    if (blocked.length > 0 && blocked.length === nodes.length + edges.length - going.length && going.length === 0) {
      onNotice(blocked[0].why);
      return false;
    }
    apply(() => next);
    // In practice the imported file is the problem's own: said so, rather than its file name.
    const keptWhat = (start: boolean) => `${kept === 1 ? (start ? 'One item' : 'one item') : `${kept} items`} ${fixedImports ? `that ${kept === 1 ? 'comes' : 'come'} with the problem` : `of ${keptFile}`}`;
    const keptNote = kept > 0 && keptFile ? ` ${keptWhat(true)} ${kept === 1 ? 'stays' : 'stay'} too.` : '';
    if (blocked.length > 0) {
      const stays = blocked.length === 1 ? (blocked[0].name ? `${blocked[0].name} stays` : `“${nameOf(blocked[0].id)}” stays`) : `${blocked.length} items stay`;
      onNotice(`Deleted the rest; ${stays}. ${blocked[0].why}${keptNote}`);
    }
    else if (kept > 0 && keptFile) onNotice(`Deleted; ${keptWhat(false)} ${kept === 1 ? 'stays' : 'stay'}${fixedImports ? '' : ' (delete in that file)'}.`);
    else {
      // Said as duplicate and paste say theirs, with the way back.
      const what =
        nodes.length + going.length > 1
          ? going.length === 0 && nodes.every((id) => diagram.nodes.find((n) => n.id === id)?.kind === 'component')
            ? `${nodes.length} components`
            : `${nodes.length + going.length} items`
          : nodes.length === 1
            ? `“${nameOf(nodes[0])}”`
            : 'a connection';
      onNotice(`Deleted ${what}; ${MOD_KEY}+Z undoes.`);
    }
    return true;
  };
  /** Whether there is a copy to paste. */
  const canPaste = () => clipboard.current !== null;
  return { move, resetLayout, remove, copy, paste, canPaste, duplicate, reconnect, unpin, reverse, relabel, insert };
}
