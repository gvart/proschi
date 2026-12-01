import { createContext, useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useReactFlow, useStore, useStoreApi, type Edge, type Node, type NodeDragHandler } from 'reactflow';
import { loadJson, saveJson } from '../../services/storage';
import { edgeOverlays, type SimOverlay } from '../../sim/overlay';
import type { Diagram } from '../../dsl/types';
import { freePlace, type Obstacle } from '../../dsl/autoLayout';
import type { FindItem } from './nodeSearch';
import { MOD_KEY } from '../Playground/modKey';

/**
 * The canvas behaviour both editable canvases share (the editor's DiagramView
 * and practice's EditableCanvas): the load overlay's state and wiring, dragging
 * to pin, a long press for the right-click menu and the node finder's list. Their controls are in CanvasTools.tsx.
 */

/** The keys a click adds to the selection with, on both canvases. */
export const MULTI_SELECT_KEYS = ['Meta', 'Control', 'Shift'];

/**
 * Escape on a canvas (its own keydown, in the bubble phase): clears the selection, given `clear`, and marks the
 * key used, so the page's own Escape (zen, playback) waits for the next press. The keys stay on the canvas: React
 * Flow blurs a node it unselects, which would leave the focus on the page, where no canvas key works.
 */
export function canvasEscape(e: { key: string; defaultPrevented: boolean; target: EventTarget; preventDefault: () => void }, canvas: HTMLElement | null, clear?: () => void): boolean {
  if (e.key !== 'Escape' || e.defaultPrevented || (e.target as Element).closest('input, textarea, select, [contenteditable]')) return false;
  if (clear) {
    clear();
    e.preventDefault();
  }
  // Away from the node (or connection) at once: until then it gets the keys, and React Flow selects again a node,
  // no longer selected, that a quick second Escape reaches.
  if ((e.target as Element).closest('.react-flow__node, .react-flow__edge')) canvas?.focus({ preventScroll: true });
  // After React Flow's blur, which it leaves to the next frame.
  requestAnimationFrame(() => {
    if (!document.activeElement || document.activeElement === document.body) canvas?.focus({ preventScroll: true });
  });
  return true;
}

/** Where the menu key opens the menu: the middle of the item `id` (a node or a connection) on `canvas`, else of the canvas. */
export function menuPoint(canvas: HTMLElement, id?: string): { x: number; y: number } {
  const el = id ? canvas.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"], .react-flow__edge[data-testid="rf__edge-${CSS.escape(id)}"]`) : null;
  const box = (el ?? canvas).getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

/** How long a finger rests, in ms, before it opens the right-click menu, and how far it may wander meanwhile, in px. */
const LONG_PRESS = { ms: 500, slop: 10 };

/**
 * Touch has no right-click: a finger held still on the canvas opens the same menu (a `contextmenu` event where it
 * rests, which React Flow's handlers take). Moving cancels it, so dragging and panning are untouched. A browser
 * that opens its own on a long press (Android) does it once: the event that follows is dropped.
 */
export function useLongPress(ref: RefObject<HTMLElement | null>, enabled: boolean) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let start: { x: number; y: number } | null = null;
    /** When ours fired, so the browser's own that follows is dropped. */
    let firedAt = 0;
    const cancel = () => {
      clearTimeout(timer);
      start = null;
    };
    const onDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' || !e.isPrimary) return cancel();
      const target = e.target as Element;
      if (target.closest('input, textarea, button, [role="menu"], [role="dialog"], .react-flow__handle')) return;
      start = { x: e.clientX, y: e.clientY };
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!start) return;
        const at = document.elementFromPoint(start.x, start.y);
        if (!at || !el.contains(at)) return cancel();
        firedAt = Date.now();
        // The finger lifting may still click: that would select what is under it, undoing a selection the menu is for.
        const swallow = (c: MouseEvent) => {
          if (Date.now() - firedAt < 1000) {
            c.preventDefault();
            c.stopPropagation();
          }
        };
        window.addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 1000);
        at.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: start.x, clientY: start.y, button: 2 }));
        start = null;
      }, LONG_PRESS.ms);
    };
    const onMove = (e: PointerEvent) => {
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > LONG_PRESS.slop) cancel();
    };
    const onNative = (e: MouseEvent) => {
      if (!e.isTrusted) return;
      // The browser's own long press: ours is not needed, or already opened the menu.
      if (start) cancel();
      else if (Date.now() - firedAt < 1000) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    el.addEventListener('pointerdown', onDown, true);
    el.addEventListener('pointermove', onMove, true);
    el.addEventListener('pointerup', cancel, true);
    el.addEventListener('pointercancel', cancel, true);
    el.addEventListener('contextmenu', onNative, true);
    return () => {
      cancel();
      el.removeEventListener('pointerdown', onDown, true);
      el.removeEventListener('pointermove', onMove, true);
      el.removeEventListener('pointerup', cancel, true);
      el.removeEventListener('pointercancel', cancel, true);
      el.removeEventListener('contextmenu', onNative, true);
    };
  }, [ref, enabled]);
}

/** "Overlay: load", remembered under `key`: on unless this viewer turned it off. */
export function useOverlayOn(key: string): [boolean, () => void] {
  const [on, setOn] = useState(() => loadJson<boolean>(key, true) !== false);
  return [
    on,
    () => {
      setOn(!on);
      saveJson(key, !on);
    },
  ];
}

/** The edges with what they carry while the overlay is on: rps and latency chips, tinted by load (RoutedEdge). */
export function withEdgeLoads(edges: Edge[], overlay: SimOverlay | undefined): Edge[] {
  if (!overlay) return edges;
  const loads = edgeOverlays(edges, overlay);
  return edges.map((e) => (loads[e.id] ? { ...e, data: { ...(e.data ?? {}), overlay: loads[e.id] } } : e));
}

/** The nodes with their load while the overlay is on: the utilisation and the bottleneck ring (ComponentNode). */
export function withNodeLoads(nodes: Node[], overlay: SimOverlay | undefined): Node[] {
  if (!overlay) return nodes;
  return nodes.map((n) => (overlay.nodes[n.id] ? { ...n, data: { ...n.data, overlay: overlay.nodes[n.id] } } : n));
}

/**
 * Dragging a node pins it: a real move (not a click) writes its `pos x,y` through `onMove`; a node from an
 * imported file goes back where it was (`restore`), with a notice, as its text is in another file.
 */
export function usePinDrag({
  imported,
  onMove,
  restore,
  onNotice,
  lockedNotice = (id, file) => `'${id}' is declared in ${file}; move it there.`,
}: {
  imported: ReadonlyMap<string, string>;
  onMove: (moved: { id: string; position: { x: number; y: number } }[]) => void;
  restore: (positions: Map<string, { x: number; y: number }>) => void;
  onNotice: (message: string) => void;
  /** Why an imported node went back. */
  lockedNotice?: (id: string, file: string) => string;
}): { onNodeDragStart: NodeDragHandler; onNodeDragStop: NodeDragHandler } {
  const start = useRef(new Map<string, { x: number; y: number }>());
  return {
    onNodeDragStart: (_event, _node, dragged) => {
      start.current = new Map(dragged.map((n) => [n.id, { ...n.position }]));
    },
    onNodeDragStop: (_event, _node, dragged) => {
      // A click is a drag that never moved; only real moves are written to the text.
      const moved = dragged.filter((n) => {
        const from = start.current.get(n.id);
        return !from || Math.abs(from.x - n.position.x) > 1 || Math.abs(from.y - n.position.y) > 1;
      });
      const locked = moved.filter((n) => imported.has(n.id));
      if (locked.length > 0) {
        restore(new Map(locked.flatMap((n) => (start.current.has(n.id) ? [[n.id, start.current.get(n.id)!] as const] : []))));
        onNotice(lockedNotice(locked[0].id, imported.get(locked[0].id)!));
      }
      if (moved.length > locked.length) onMove(moved.filter((n) => !imported.has(n.id)).map((n) => ({ id: n.id, position: n.position })));
    },
  };
}

/** The nodes the finder offers: those drawn, without groups and notes (and the node itself) when connecting `connectFrom`. */
export function finderItemsOf(diagram: Diagram, drawn: readonly Node[], connectFrom?: readonly string[]): FindItem[] {
  const ids = new Set(drawn.map((n) => n.id));
  return diagram.nodes
    .filter((n) => ids.has(n.id) && (!connectFrom || (!connectFrom.includes(n.id) && n.kind !== 'group' && n.kind !== 'text')))
    .map((n) => ({ id: n.id, name: n.name, tech: n.techStack || undefined }));
}

/** Below this width a canvas pane is narrow: the load legend starts folded and the shortcut hint shortens. */
export const NARROW_PANE = 640;

/** Whether the element is narrower than `below` pixels, followed as it resizes (kept while it is hidden). */
export function useNarrow(ref: RefObject<HTMLElement | null>, below = NARROW_PANE): boolean {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      if (el.offsetWidth > 0) setNarrow(el.offsetWidth < below);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, below]);
  return narrow;
}

/**
 * How far the canvas's top bar (CanvasTopBar) reaches into the pane `ref`, in pixels with a small gap, so a fit
 * keeps the diagram below its buttons and tools. The load legend counts folded (its one line) and an open popover
 * (the what-if card) not at all, so opening either does not move the diagram. Measured again when `contents` (what the bar shows) changes, and as the pane or
 * the bar resizes (the bar wraps in a narrow pane).
 */
export function useTopBarInset(ref: RefObject<HTMLElement | null>, contents: string): number {
  const [inset, setInset] = useState(0);
  useLayoutEffect(() => {
    const pane = ref.current;
    if (!pane) return;
    const bar = pane.querySelector<HTMLElement>('[data-canvas-topbar]');
    const measure = () => {
      if (pane.offsetWidth === 0) return;
      setInset((prev) => {
        const next = barBottom(pane, bar);
        return Math.abs(prev - next) > 1 ? next : prev;
      });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    if (bar) observer.observe(bar);
    return () => observer.disconnect();
  }, [ref, contents]);
  return inset;
}

function barBottom(pane: HTMLElement, bar: HTMLElement | null): number {
  const top = pane.getBoundingClientRect().top;
  let bottom = top;
  for (const group of bar ? Array.from(bar.children) : []) {
    // A passing hint (the connect hint) does not move the diagram either.
    if (group.matches('[data-topbar-passing]')) continue;
    /** How far an open popover pushed the parts below it down. */
    let shift = 0;
    for (const part of group.matches('[data-topbar-right]') ? Array.from(group.children) : [group]) {
      // A popover open in the bar (the what-if card) is passing, like an open legend: it does not move the diagram,
      // so neither it nor the room it takes from the legend under it counts.
      if (part.matches('[data-topbar-popover]')) {
        const next = part.nextElementSibling;
        if (part.childElementCount > 0 && next) shift = next.getBoundingClientRect().top - part.getBoundingClientRect().top;
        continue;
      }
      const box = ((part.matches('.pc-load-legend') && part.querySelector('summary')) || part).getBoundingClientRect();
      if (box.height > 0) bottom = Math.max(bottom, box.bottom - shift);
    }
  }
  return bottom > top ? Math.round(bottom - top + 8) : 0;
}

/**
 * Where a popover of the top-right tools (the what-if card) opens: a slot between the tools and the load legend,
 * so the legend moves down under the card instead of the card covering it.
 */
export const ToolsPopoverSlot = createContext<HTMLElement | null>(null);

/** Whether a pointer is pressed anywhere on the page (a click under way, or a drag). */
let pressed = false;
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => (pressed = true), true);
  for (const type of ['pointerup', 'pointercancel'] as const) window.addEventListener(type, () => (pressed = false), true);
}

/**
 * `open`, turned on a moment late and never while a pointer is pressed. The rail that a selection opens (the
 * Selection tab) narrows the canvas, and the diagram glides to its new fit; waiting lets the click that selected
 * finish what it began first: a double-click, or a drag to pin.
 */
export function useLateOpen(open: boolean, ms = 350): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!open) return;
    let timer = 0;
    const wait = () => {
      timer = window.setTimeout(() => (pressed ? wait() : setLate(true)), ms);
    };
    wait();
    return () => {
      clearTimeout(timer);
      setLate(false);
    };
  }, [open, ms]);
  return open && late;
}

/** After the pane's own glide to a new fit (useFitOnChange's 300ms), with a margin. */
const KEEP_IN_VIEW_MS = 400;

/**
 * Keeps the selected node `id` on screen when the rail (`railOpen`) opens or closes and the pane changes size
 * under it: beside the canvas, or a phone's sheet under it. The fit that follows already does, unless the reader
 * zoomed or panned; then the view pans, at the same zoom, to bring the node back into the middle.
 */
export function useKeepInView(id: string | undefined, railOpen: boolean) {
  const { getNode, getViewport, setViewport } = useReactFlow();
  const store = useStoreApi();
  const size = useStore((s) => `${s.width}x${s.height}`);
  const last = useRef({ size, railOpen });
  useEffect(() => {
    // The pane takes its new size a moment after the rail changes; another resize (a splitter) is left alone.
    const resized = last.current.size !== size && last.current.railOpen !== railOpen;
    if (last.current.size !== size) last.current = { size, railOpen };
    if (!id || !resized) return;
    const timer = window.setTimeout(() => {
      const node = getNode(id);
      const { width, height } = store.getState();
      if (!node?.width || !node.height || !width || !height) return;
      const { x, y, zoom } = getViewport();
      const at = node.positionAbsolute ?? node.position;
      const left = at.x * zoom + x;
      const top = at.y * zoom + y;
      if (left >= 0 && top >= 0 && left + node.width * zoom <= width && top + node.height * zoom <= height) return;
      setViewport({ x: width / 2 - (at.x + node.width / 2) * zoom, y: height / 2 - (at.y + node.height / 2) * zoom, zoom });
    }, KEEP_IN_VIEW_MS);
    return () => clearTimeout(timer);
  }, [id, size, railOpen, getNode, getViewport, setViewport, store]);
}

/** A new component's size before the canvas measures it (autoLayout's COMPONENT_SIZE). */
const NEW_COMPONENT = { width: 240, height: 60 };

/** The room a placed component keeps from a connection's line, and how finely a line is followed. */
const LINE_GAP = 16;
const LINE_STEP = 24;

/**
 * The connections drawn in the canvas `root`, as thin boxes along their
 * straight runs, in flow coordinates (an edge path's own): what clearSpot
 * keeps a new component off, so it covers no line.
 */
export function connectionLines(root: ParentNode | null | undefined): Obstacle[] {
  const lines: Obstacle[] = [];
  for (const path of root ? Array.from(root.querySelectorAll<SVGPathElement>('.react-flow__edge-path')) : []) {
    const length = typeof path.getTotalLength === 'function' ? path.getTotalLength() : 0;
    if (!(length > 0)) continue;
    const points: DOMPoint[] = [];
    for (let d = 0; d < length; d += LINE_STEP) points.push(path.getPointAtLength(d));
    points.push(path.getPointAtLength(length));
    // One box per straight run: a segment going on along the same x (or y) as the run before grows it.
    let run: { x0: number; y0: number; x1: number; y1: number } | null = null;
    const flush = () => run && lines.push({ position: { x: run.x0, y: run.y0 }, width: run.x1 - run.x0, height: run.y1 - run.y0, gap: LINE_GAP });
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]];
      const seg = { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) };
      const upright = (r: typeof seg) => r.x1 - r.x0 < 2;
      const flat = (r: typeof seg) => r.y1 - r.y0 < 2;
      if (run && ((upright(run) && upright(seg) && Math.abs(run.x0 - seg.x0) < 2) || (flat(run) && flat(seg) && Math.abs(run.y0 - seg.y0) < 2)))
        run = { x0: Math.min(run.x0, seg.x0), y0: Math.min(run.y0, seg.y0), x1: Math.max(run.x1, seg.x1), y1: Math.max(run.y1, seg.y1) };
      else {
        flush();
        run = seg;
      }
    }
    flush();
  }
  return lines;
}

/**
 * Where a component asked for at `at` (its top-left corner: Add component
 * here, a palette drop) goes: there, or the nearest place clear of the
 * components drawn now (inside groups too) and of the connections' `lines`
 * (connectionLines), so it never lands on one. Groups are not in the way: a
 * component may go on one.
 */
export function clearSpot(at: { x: number; y: number }, nodes: readonly Node[], lines: readonly Obstacle[] = []): { x: number; y: number } {
  const others = nodes
    .filter((n) => !n.hidden && n.type !== 'groupNode')
    .map((n) => ({ position: n.positionAbsolute ?? n.position, width: n.width ?? NEW_COMPONENT.width, height: n.height ?? NEW_COMPONENT.height }));
  // The layout's own gap, so the layout never takes the new (pinned) component for one on its neighbours.
  return freePlace({ position: at, ...NEW_COMPONENT }, [...others, ...lines]);
}

/**
 * Laying out again (R, Auto-layout, the menu) moves everything, and the view
 * would keep looking where nothing is now: it fits the new layout once that
 * has landed. Laying out again unpins every node, so the layout to wait for is
 * the first one with nothing `pinned`: from when it starts (`busy`) until it
 * is done. A layout still running from before doesn't count, and a wait that
 * never ends (nothing changed) is dropped after a while, so a later edit never
 * jumps the view. Returns `reset` doing so.
 */
export function useRelayoutFit(reset: () => void, busy: boolean, pinned: boolean, fitAll: () => void): () => void {
  const pending = useRef<{ stage: 'asked' | 'unpinned' | 'laying out'; until: number } | null>(null);
  const latest = useRef({ reset, fitAll, pinned });
  useLayoutEffect(() => {
    latest.current = { reset, fitAll, pinned };
  });
  useEffect(() => {
    const wait = pending.current;
    if (!wait) return;
    if (performance.now() > wait.until) {
      pending.current = null;
      return;
    }
    // Stages fall through: one render may unpin and start the layout at once (busy already true is the new layout,
    // as the unpinned text cancelled the one before).
    if (wait.stage === 'asked' && !pinned) wait.stage = 'unpinned';
    if (wait.stage === 'unpinned' && busy) wait.stage = 'laying out';
    else if (wait.stage === 'laying out' && !busy) {
      pending.current = null;
      requestAnimationFrame(() => latest.current.fitAll());
    }
  }, [busy, pinned]);
  return useRef(() => {
    // Nothing pinned: laying out again changes nothing, and no layout comes to wait for.
    if (!latest.current.pinned) {
      latest.current.reset();
      latest.current.fitAll();
      return;
    }
    pending.current = { stage: 'asked', until: performance.now() + RELAYOUT_WAIT_MS };
    latest.current.reset();
  }).current;
}

/** How long useRelayoutFit waits for its layout before giving up. */
const RELAYOUT_WAIT_MS = 10_000;

/** The zoom Find brings a node to when the view is smaller than that: readable, as after an addition. */
const FIND_MIN_ZOOM = 0.75;

/**
 * Find: the view pans to the node, in the middle of the part of the pane below
 * the top bar (`top`), keeping the reader's zoom unless it is too small to read.
 */
export function usePanTo(top: number): (id: string) => void {
  const { getNode, getZoom, setCenter } = useReactFlow();
  return (id: string) => {
    const node = getNode(id);
    if (!node) return;
    const at = node.positionAbsolute ?? node.position;
    const zoom = Math.max(getZoom(), FIND_MIN_ZOOM);
    void setCenter(at.x + (node.width ?? 0) / 2, at.y + (node.height ?? 0) / 2 - top / 2 / zoom, { zoom, duration: 300 });
  };
}

/**
 * React Flow's box select takes every connection that touches a boxed
 * component; only those with both ends in the box were boxed. Returns the
 * `onSelectionEnd` that lets go of the rest.
 */
export function useBoxedEdgesOnly(): () => void {
  const store = useStoreApi();
  // A frame later: the canvas is controlled, so the box's last selection changes come back through its props first.
  return useRef(() => {
    requestAnimationFrame(() => letGo(store));
  }).current;
}

/** Deselects the selected connections without both ends among the selected nodes. */
function letGo(store: ReturnType<typeof useStoreApi>) {
  const { getNodes, edges, unselectNodesAndEdges } = store.getState();
  const boxed = new Set(getNodes().filter((n) => n.selected).map((n) => n.id));
  const leaving = edges.filter((e) => e.selected && !(boxed.has(e.source) && boxed.has(e.target)));
  if (leaving.length > 0) unselectNodesAndEdges({ nodes: [], edges: leaving });
}

/**
 * The canvas takes the focus back when what had it inside the canvas goes away (React Flow's frame around a box
 * selection, drawn anew when a duplicate or a paste replaces the selection, or a deleted node), which would leave
 * the keys on the page body.
 */
export function useKeepCanvasFocus(canvas: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const root = canvas.current;
    if (!root) return;
    let last: Element | null = null;
    const onFocus = (e: FocusEvent) => {
      last = e.target as Element;
    };
    // The reader moved the focus out (to another control, or a click on the page): nothing to take back. Told apart
    // from a removal by the element still being there a frame later.
    const onBlur = (e: FocusEvent) => {
      if (e.relatedTarget instanceof Node && root.contains(e.relatedTarget)) return;
      const left = e.target;
      requestAnimationFrame(() => {
        if (last && last === left && last.isConnected) last = null;
      });
    };
    const observer = new MutationObserver(() => {
      if (last && !last.isConnected && (document.activeElement === document.body || !document.activeElement)) root.focus({ preventScroll: true });
      if (last && !last.isConnected) last = null;
    });
    root.addEventListener('focusin', onFocus);
    root.addEventListener('focusout', onBlur);
    observer.observe(root, { childList: true, subtree: true });
    return () => {
      root.removeEventListener('focusin', onFocus);
      root.removeEventListener('focusout', onBlur);
      observer.disconnect();
    };
  }, [canvas]);
}

/**
 * For a list's hover highlight: true only when the pointer really moved. A list changing under a resting pointer
 * (typing a filter) makes Safari report the row now under it as entered, which would take the highlight the keys set.
 */
export function usePointerMoved() {
  const last = useRef<{ x: number; y: number } | null>(null);
  return useCallback((e: { clientX: number; clientY: number }) => {
    const before = last.current;
    last.current = { x: e.clientX, y: e.clientY };
    return before !== null && (before.x !== e.clientX || before.y !== e.clientY);
  }, []);
}

/** The end of a notice about an edit that can be undone ("Deleted …; ⌘+Z undoes."): CanvasNotice adds an Undo button. */
export const UNDO_HINT = `; ${MOD_KEY}+Z undoes.`;

/** How long a canvas notice stays: one with an Undo longer, time to read it and reach the button (on a phone too). */
export const noticeTime = (text: string) => (text.endsWith(UNDO_HINT) ? 8000 : 4000);

/** Keys that, pressed alone, neither join nor end the type-ahead. */
const TYPE_AHEAD_MODIFIERS = new Set(['Shift', 'Control', 'Meta', 'Alt', 'AltGraph', 'CapsLock', 'Dead', 'Process']);

/** The keys typed after T, before the type search takes the focus (startTypeAhead). */
let typeAhead: { keys: string; typed: boolean; stop: () => void } | null = null;

/**
 * Keeps the letters typed from now until a field takes the focus (or 2 s), for takeTypeAhead: T opens the type search
 * a moment later (the first time, the settings take a while to draw), and what is typed meanwhile is its search.
 */
export function startTypeAhead(): void {
  typeAhead?.stop();
  const onKey = (e: KeyboardEvent) => {
    if ((e.target as Element | null)?.closest?.('input, textarea, [contenteditable]')) return stop();
    if (TYPE_AHEAD_MODIFIERS.has(e.key) || e.isComposing) return;
    // Backspace takes back a letter kept, never the component selected once a letter was typed (held, or one too many);
    // any other key ends the keeping and is its own.
    const letter = e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
    if (letter) state.typed = true;
    if (!letter && !(e.key === 'Backspace' && (state.typed || e.repeat))) return stop();
    e.preventDefault();
    e.stopPropagation();
    state.keys = letter ? state.keys + e.key : state.keys.slice(0, -1);
  };
  const timer = setTimeout(() => stop(), 2000);
  const stop = () => {
    window.removeEventListener('keydown', onKey, true);
    clearTimeout(timer);
    if (typeAhead === state) typeAhead = null;
  };
  const state = { keys: '', typed: false, stop };
  typeAhead = state;
  window.addEventListener('keydown', onKey, true);
}

/** The letters kept since startTypeAhead, and the keeping ends. */
export function takeTypeAhead(): string {
  const keys = typeAhead?.keys ?? '';
  typeAhead?.stop();
  return keys;
}
