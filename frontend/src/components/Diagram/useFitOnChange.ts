import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { getNodesBounds, getViewportForBounds, useNodesInitialized, useReactFlow, useStore, useStoreApi, type Node, type Rect, type Viewport } from 'reactflow';

const PADDING = 0.15;
/** Fitting never zooms in past this, so a diagram of two nodes is not blown up to fill the pane. */
export const FIT_MAX_ZOOM = 1.1;
/**
 * After components are added (one, or a paste's or a duplicate's several), fitting never zooms out
 * below this, so they stay readable; the view pans to them instead of shrinking the whole diagram,
 * and stays put when they are in sight already.
 */
export const ADD_MIN_ZOOM = 0.75;
/** For `<ReactFlow fitView fitViewOptions>`, the first fit before this hook takes over. */
export const FIT_VIEW_OPTIONS = { padding: PADDING, maxZoom: FIT_MAX_ZOOM };

/** Parts of the pane covered by something floating over it (e.g. a tour card docked to a phone's edge). */
export interface FitInset {
  top?: number;
  bottom?: number;
}

interface FitOptions {
  duration?: number;
  wrapper?: RefObject<HTMLElement | null>;
  /** Fit the diagram into the part of the pane that is not covered; a change re-fits. */
  inset?: FitInset;
  /**
   * A change re-fits too, gliding there (unless motion is reduced) when it is
   * the only thing that changed: e.g. playback, which resizes the pane in place.
   * Such a change leaves the view alone once the reader zoomed or panned it.
   */
  glide?: string;
  /** The width of a panel floating over the pane's right side: the diagram fits beside it. A change re-fits like `glide`. */
  right?: number;
  /**
   * Like `glide`, but the re-fit is not animated: it is made before the pane is drawn at its new size, so the diagram
   * never shows cropped in between (a phone's sheet, which takes half of the pane at once). It leaves a view the reader
   * zoomed or panned alone, as `glide` does.
   */
  still?: string;
  /**
   * The component the canvas added last. While it is new to the fit (or the one the last fit followed), and the
   * nodes before it are all still there, the fit keeps a readable zoom (ADD_MIN_ZOOM) and pans to it.
   */
  added?: string;
  /**
   * The components selected: a re-fit for the pane alone (a sheet or panel opening, a resized window) treats them as
   * it treats an addition, so a fit too small to read keeps them in view at a readable zoom instead.
   */
  focus?: readonly string[];
  /**
   * What the canvas edits (its diagram, new with each change of the text). Components taken away along with a new one
   * (a delete, an undo) leave the view as it is while what is left is in sight, and so does their undo bringing them
   * back in sight; without it (a read-only canvas, a system folded, another version) the fit goes on as ever.
   */
  edited?: unknown;
}

const GLIDE_MS = 300;
/** The narrowest strip beside a floating panel that the diagram is fitted into. */
const MIN_FIT_WIDTH = 160;

/**
 * Fits the view once the nodes are measured after `key` changes (nodes added
 * or removed, a layout settled, the pane shown again), not on every drag.
 * Nodes replaced by a new layout lose their measured size until React Flow
 * measures them again, so this waits for that rather than fitting nothing.
 *
 * It also waits for React Flow to know the size of its pane. While a pane is
 * hidden (the other tab on phones) React Flow records a placeholder 500×500,
 * and when the pane is shown again its resize observer corrects that a moment
 * later; fitting in between would centre the diagram in the wrong box.
 */
export function useFitOnChange(key: string, { duration, wrapper, inset, glide = '', right: rightInset, added: addedId, still = '', focus, edited }: FitOptions = {}): { fitAll: () => void } {
  const { setViewport } = useReactFlow();
  const store = useStoreApi();
  const measured = useNodesInitialized();
  const sized = useStore((s) => s.getNodes().every((n) => !!n.width && !!n.height));
  // Re-run when the recorded pane size changes, so a fit held back for a stale size happens once it is right.
  const paneSize = useStore((s) => `${s.width}x${s.height}`);
  const coverTop = Math.max(0, Math.round(inset?.top ?? 0));
  const coverBottom = Math.max(0, Math.round(inset?.bottom ?? 0));
  const right = Math.max(0, Math.round(rightInset ?? 0));
  const baseKey = `${key}|${coverTop}|${coverBottom}`;
  // A resized window re-fits like a glide (not the pane alone: a panel opening beside it must not move the view).
  const resized = useWindowResizes();
  const fitKey = `${baseKey}|${right}|${glide}|${still}|${resized}`;
  const fitted = useRef<string | undefined>(undefined);
  /** The base key of the last fit, to tell a glide-only change. */
  const fittedBase = useRef<string | undefined>(undefined);
  /** The key of the last fit, to tell a change of only the covered parts (an inset). */
  const fittedKey = useRef<string | undefined>(undefined);
  /** The viewport the last fit went to, and when: a different one since means the reader zoomed or panned. */
  const target = useRef<{ x: number; y: number; zoom: number; at: number } | undefined>(undefined);
  /** The nodes of the last fit, to tell an addition; and the node it followed (see `added`). */
  const fittedIds = useRef<ReadonlySet<string>>(new Set());
  const added = useRef<string | undefined>(undefined);
  /** The nodes a fit saw taken away by an edit (a delete): back again (its undo), in sight, they leave the view too. */
  const gone = useRef<ReadonlySet<string>>(new Set());
  /** The nodes the last fit went to rather than fitting all (an addition, see ADD_MIN_ZOOM): a resize keeps to them. */
  const followed = useRef<readonly string[]>([]);
  const focusRef = useRef(focus);
  const editedRef = useRef(edited);
  useLayoutEffect(() => {
    focusRef.current = focus;
    editedRef.current = edited;
  });
  /** The `edited` of the last fit; and whether the pane was hidden since (shown again, it is fitted as ever). */
  const fittedEdited = useRef(edited);
  /** The last fit kept the view for an edit (a delete, its undo): the layout settling after it keeps it too. */
  const held = useRef(false);
  const hiddenSince = useRef(false);
  /** The `still` of the last fit, to tell a change of it, which is fitted before paint. */
  const fittedStill = useRef(still);

  /**
   * Fits the view for the current keys. `now` fits before paint, at once, at the size the pane has in the page (React
   * Flow learns it only after paint); when that can't be done yet, the fit is left to the next frame.
   */
  const fit = (now: boolean) => {
    // A hidden pane has no size; fitting it would produce NaN. Fit again when it is shown, even if nothing else changed.
    if (wrapper && !wrapper.current?.offsetWidth) {
      fitted.current = undefined;
      hiddenSince.current = true;
      return;
    }
    const state = store.getState();
    const { domNode, getNodes, minZoom, maxZoom, nodeOrigin, d3Zoom, d3Selection } = state;
    if (!domNode?.offsetWidth) {
      // Hidden without a wrapper (a phone tab): shown again, it is fitted as ever.
      hiddenSince.current = true;
      return;
    }
    if (now && (!d3Zoom || !d3Selection)) return;
    const [width, height] = now ? [domNode.offsetWidth, domNode.offsetHeight] : [state.width, state.height];
    if (Math.abs(domNode.offsetWidth - width) > 1 || Math.abs(domNode.offsetHeight - height) > 1) return;
    const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const glideOnly = fittedBase.current === baseKey;
    // Only what covers the pane changed (a bar's height, a docked card): like a glide, it leaves a view the reader moved.
    const coverOnly = fittedKey.current === key;
    fitted.current = fitKey;
    fittedBase.current = baseKey;
    fittedKey.current = key;
    fittedStill.current = still;
    const byEdit = editedRef.current !== undefined && editedRef.current !== fittedEdited.current && !hiddenSince.current;
    const sameEdit = editedRef.current !== undefined && editedRef.current === fittedEdited.current && !hiddenSince.current;
    const wasHeld = held.current;
    held.current = false;
    hiddenSince.current = false;
    if ((glideOnly || coverOnly) && movedByHand(store.getState().transform, target.current)) return;
    const ms = now ? 0 : glideOnly && !reduced ? GLIDE_MS : duration;
    const nodes = getNodes().filter((n) => !n.hidden);
    if (nodes.length === 0) return;
    const ids = new Set(nodes.map((n) => n.id));
    const before = fittedIds.current;
    // Added on the canvas to the nodes there were; the later fits of the same nodes (a layout settling, its id
    // following its name) follow it too.
    const kept = [...before].every((id) => ids.has(id) || id === added.current);
    const follow = !!addedId && ids.has(addedId) && kept && (!before.has(addedId) || added.current === addedId);
    added.current = follow ? addedId : undefined;
    fittedIds.current = ids;
    // The edit is seen once its nodes are (a fit for a bar closing may come between the text and its layout).
    const sameIds = ids.size === before.size && [...ids].every((id) => before.has(id));
    if (!sameIds) fittedEdited.current = editedRef.current;
    const { top, bottom } = fitInset(coverTop, coverBottom, height);
    const free = height - top - bottom;
    const covered = top > 0 || bottom > 0;
    // Beside a floating panel only while that leaves a usable strip; past that the panel is the reader's focus.
    const freeWidth = width - right >= MIN_FIT_WIDTH ? width - right : width;
    const freeHeight = covered ? free : height;
    const lost = gone.current;
    gone.current = new Set();
    const [tx, ty, zoomNow] = state.transform;
    const inSight = (box: Rect, whole: boolean) => {
      const [left, right, top_, bottom_] = [box.x * zoomNow + tx, (box.x + box.width) * zoomNow + tx, box.y * zoomNow + ty, (box.y + box.height) * zoomNow + ty];
      const [y0, y1] = [covered ? top : 0, (covered ? top : 0) + freeHeight];
      return whole ? left >= 0 && right <= freeWidth && top_ >= y0 && bottom_ <= y1 : right > 0 && left < freeWidth && bottom_ > y0 && top_ < y1;
    };
    /** Some of `box` on the pane at all, under its bars and sheet too. */
    const onPane = (box: Rect) => (box.x + box.width) * zoomNow + tx > 0 && box.x * zoomNow + tx < width && (box.y + box.height) * zoomNow + ty > 0 && box.y * zoomNow + ty < height;
    // The same nodes of the same text, laid out again (its layout settling), what is left still in sight: a view kept
    // for the edit stays kept. So for a bar over the pane going with it (the selection's), while all of it stays in
    // sight. Not a fit for the pane itself (a resize, a panel), nor a sheet that covers some of it: those fit.
    const settling = !glideOnly && !coverOnly && inSight(getNodesBounds(nodes, nodeOrigin), false);
    const uncovered = coverOnly && !glideOnly && inSight(getNodesBounds(nodes, nodeOrigin), true);
    if (wasHeld && sameEdit && sameIds && (settling || uncovered)) {
      held.current = true;
      gone.current = lost;
      return;
    }
    // A bar or card over the pane going as an edit's text comes (a delete takes the selection, and its tip, before its
    // nodes go): while all of it is in sight, it waits for the edit's nodes, the fit above deciding then.
    if (byEdit && sameIds && uncovered) {
      gone.current = lost;
      return;
    }
    // Only taken away by an edit (a delete): the view stays while what is left is in sight (a fit would zoom it about).
    if (byEdit && ids.size < before.size && [...ids].every((id) => before.has(id)) && inSight(getNodesBounds(nodes, nodeOrigin), false)) {
      gone.current = new Set([...before].filter((id) => !ids.has(id)));
      held.current = true;
      return;
    }
    const viewport = getViewportForBounds(getNodesBounds(nodes, nodeOrigin), freeWidth, freeHeight, minZoom, Math.min(maxZoom, FIT_MAX_ZOOM), PADDING);
    const newest = added.current ? nodes.filter((n) => n.id === added.current) : [];
    // Added to the nodes there were (a paste's or a duplicate's copies): followed as the newest one is.
    const arrived = newest.length > 0 ? newest : before.size > 0 && kept ? nodes.filter((n) => !before.has(n.id)) : [];
    // What a delete took, back (its undo) somewhere on the pane: the view stays as it is (a selection the sheet covers
    // is panned clear by useKeepInView, not zoomed). Back out of sight (the view panned away since), it is fitted.
    if (byEdit && arrived.length > 0 && arrived.every((n) => lost.has(n.id)) && onPane(getNodesBounds(arrived, nodeOrigin))) {
      // Not an addition to follow (the last added, deleted and back): a later fit of the same nodes mustn't move it.
      added.current = undefined;
      held.current = true;
      return;
    }
    // A re-fit for the window alone (a resize, a phone's address bar) stays with what the last fit went to.
    const stay = focusRef.current?.length ? focusRef.current : followed.current;
    const newcomers = arrived.length > 0 ? arrived : glideOnly ? nodes.filter((n) => stay.includes(n.id)) : [];
    // Too small to read after an addition: the view stays as it is when what was added is in sight; else it goes to
    // ADD_MIN_ZOOM around the whole diagram, moved only as far as keeps what was added in view.
    const readable =
      newcomers.length > 0 && viewport.zoom < ADD_MIN_ZOOM
        ? (() => {
            const box = getNodesBounds(newcomers, nodeOrigin);
            const [tx, ty, now] = state.transform;
            const offsetY = covered ? top : 0;
            const inSight =
              now >= ADD_MIN_ZOOM && box.x * now + tx >= 0 && (box.x + box.width) * now + tx <= freeWidth && box.y * now + ty >= offsetY && (box.y + box.height) * now + ty <= offsetY + freeHeight;
            if (inSight) return { x: tx, y: ty - offsetY, zoom: now };
            const zoom = Math.min(ADD_MIN_ZOOM, maxZoom);
            const all = getNodesBounds(nodes, nodeOrigin);
            /** The offset centring the whole diagram on one axis, clamped so the added box (from `lo` to `hi`) stays `IN_VIEW_MARGIN` inside. */
            const place = (size: number, allStart: number, allSize: number, lo: number, hi: number) => {
              const centred = size / 2 - (allStart + allSize / 2) * zoom;
              // The offsets that keep the added box inside: from one with its near side at the near margin (lower), to
              // one with its far side at the far margin (upper). Too big to fit, it is centred alone.
              const lower = IN_VIEW_MARGIN - lo * zoom;
              const upper = size - IN_VIEW_MARGIN - hi * zoom;
              return lower > upper ? size / 2 - ((lo + hi) / 2) * zoom : Math.min(upper, Math.max(lower, centred));
            };
            return { x: place(freeWidth, all.x, all.width, box.x, box.x + box.width), y: place(freeHeight, all.y, all.height, box.y, box.y + box.height), zoom };
          })()
        : viewport;
    // What an addition (not the selection) took the view to, for a later re-fit of the window alone.
    if (readable === viewport) followed.current = [];
    else if (arrived.length > 0) followed.current = arrived.map((n) => n.id);
    // Nor under a card over the pane (the legend): what the fit shows (every component, or what was added when the fit
    // went to that), the view moving just enough, and only as far as keeps all of that in view.
    const shownNodes = readable === viewport ? nodes : newcomers;
    // The whole diagram, too wide to move clear, may fit (still readable) into the part beside the card instead.
    const beside = readable === viewport ? (w: number) => getViewportForBounds(getNodesBounds(nodes, nodeOrigin), w, freeHeight, minZoom, Math.min(maxZoom, FIT_MAX_ZOOM), PADDING) : undefined;
    const shown = uncover(readable, shownNodes.filter(boxed).map((n) => getNodesBounds([n], nodeOrigin)), getNodesBounds(shownNodes, nodeOrigin), wrapper?.current ?? domNode, domNode, covered ? top : 0, freeHeight, beside);
    const next = covered ? { ...shown, y: shown.y + top } : shown;
    target.current = { ...next, at: performance.now() + (ms ?? 0) };
    if (now) {
      // Not setViewport, whose transition (even of no duration) starts on the next frame: the zoom's own transform at
      // once, which React Flow draws before paint. The world's origin goes to the view's, so the fit's x and y are exact.
      d3Zoom!.scaleTo(d3Selection!, next.zoom, [0, 0]);
      d3Zoom!.translateTo(d3Selection!, -next.x / next.zoom, -next.y / next.zoom, [0, 0]);
    } else setViewport(next, { duration: ms });
  };
  /** Fit to screen, asked for (the button, the menu, R): every node, in the part of the pane nothing covers, gliding there. */
  const fitAll = () => {
    const { getNodes, minZoom, maxZoom, nodeOrigin, width, height } = store.getState();
    const nodes = getNodes().filter((n) => !n.hidden);
    if (nodes.length === 0 || !width || !height) return;
    const { top, bottom } = fitInset(coverTop, coverBottom, height);
    const free = height - top - bottom;
    const covered = top > 0 || bottom > 0;
    const freeWidth = width - right >= MIN_FIT_WIDTH ? width - right : width;
    const fitted = getViewportForBounds(getNodesBounds(nodes, nodeOrigin), freeWidth, covered ? free : height, minZoom, Math.min(maxZoom, FIT_MAX_ZOOM), PADDING);
    const { domNode } = store.getState();
    const beside = (w: number) => getViewportForBounds(getNodesBounds(nodes, nodeOrigin), w, covered ? free : height, minZoom, Math.min(maxZoom, FIT_MAX_ZOOM), PADDING);
    const viewport = domNode ? uncover(fitted, nodes.filter(boxed).map((n) => getNodesBounds([n], nodeOrigin)), getNodesBounds(nodes, nodeOrigin), wrapper?.current ?? domNode, domNode, covered ? top : 0, covered ? free : height, beside) : fitted;
    const next = covered ? { ...viewport, y: viewport.y + top } : viewport;
    target.current = { ...next, at: performance.now() + GLIDE_MS };
    setViewport(next, { duration: GLIDE_MS });
  };
  const fitRef = useRef(fit);
  useLayoutEffect(() => {
    fitRef.current = fit;
  });

  // A change of `still` (the pane resized at once, in this commit): fitted now, before paint.
  useLayoutEffect(() => {
    if (!measured || !sized || fitted.current === fitKey || fittedStill.current === still) return;
    fitRef.current(true);
  }, [fitKey, still, measured, sized]);

  useEffect(() => {
    if (!measured || !sized || fitted.current === fitKey) return;
    const frame = requestAnimationFrame(() => fitRef.current(false));
    return () => cancelAnimationFrame(frame);
  }, [fitKey, measured, sized, paneSize]);
  return { fitAll };
}

/** What a card over the pane must not cover: a component, not a group's frame around some (its members count). */
const boxed = (n: Node) => n.type !== 'groupNode';

/**
 * What covers the pane's top and bottom, as far as fitting around it leaves room: past that only the top (the canvas
 * bars, which would hide the first components), else nothing.
 */
function fitInset(top: number, bottom: number, height: number): { top: number; bottom: number } {
  if (height - top - bottom > height / 4) return { top, bottom };
  return height - top > height / 4 ? { top, bottom: 0 } : { top: 0, bottom: 0 };
}

/** How far inside the view's edge an addition is kept when the view goes to it (screen pixels). */
const IN_VIEW_MARGIN = 32;

/** The room left between what was added and a card it is brought out from under. */
const CARD_GAP = 12;

/**
 * `view` (offsets from the pane's free part, `offsetY` below its top) moved so none of `boxes`, in flow coordinates, is
 * under a card over the pane (the legend): to the card's left, else below it, where that keeps `room` (what the fit
 * shows) in the free part; else, given `beside` (a fit into a narrower width), fitted beside the card while that stays
 * readable (ADD_MIN_ZOOM); else the card, a <details>, is folded. The cards (the load legend, a diagram's own legend) are looked at once each, in order.
 */
function uncover(view: Viewport, boxes: Rect[], room: Rect, root: HTMLElement, pane: HTMLElement, offsetY: number, height: number, beside?: (width: number) => Viewport): Viewport {
  const origin = pane.getBoundingClientRect();
  let { x, y } = view;
  for (const el of root.querySelectorAll<HTMLElement>('.pc-legend')) {
    const card = el.getBoundingClientRect();
    if (!card.width || !card.height) continue;
    const left = card.left - origin.left;
    const right = card.right - origin.left;
    const top = card.top - origin.top - offsetY;
    const bottom = card.bottom - origin.top - offsetY;
    const under = boxes
      .map((box) => ({ x0: box.x * view.zoom + x, x1: (box.x + box.width) * view.zoom + x, y0: box.y * view.zoom + y, y1: (box.y + box.height) * view.zoom + y }))
      .filter((b) => b.x1 > left && b.x0 < right && b.y1 > top && b.y0 < bottom);
    if (under.length === 0) continue;
    const dx = left - CARD_GAP - Math.max(...under.map((b) => b.x1));
    const dy = bottom + CARD_GAP - Math.min(...under.map((b) => b.y0));
    const roomLeft = room.x * view.zoom + x;
    const roomBottom = (room.y + room.height) * view.zoom + y;
    if (roomLeft + dx >= Math.min(CARD_GAP, roomLeft)) x += dx;
    else if (roomBottom + dy <= Math.max(height - CARD_GAP, roomBottom)) y += dy;
    else {
      const narrower = beside?.(left - CARD_GAP);
      if (narrower && narrower.zoom >= ADD_MIN_ZOOM) return narrower;
      // No room either way: the card folds to its title, unless the reader opened it here (data-keep-open); marked, so
      // the legend doesn't remember the fold as the reader's.
      if (el instanceof HTMLDetailsElement && el.open && !el.hasAttribute('data-keep-open')) {
        el.dataset.autoFold = '1';
        el.open = false;
      }
    }
  }
  return { ...view, x, y };
}

/** How often the window was resized, settled (counted once it stops for a moment). */
function useWindowResizes(): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let timer = 0;
    const onResize = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setCount((n) => n + 1), 150);
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', onResize);
    };
  }, []);
  return count;
}

/** Whether the view is not where the last fit left it (after its glide): the reader zoomed or panned since. */
function movedByHand([x, y, zoom]: [number, number, number], last: { x: number; y: number; zoom: number; at: number } | undefined): boolean {
  if (!last || performance.now() < last.at + 50) return false;
  return Math.abs(x - last.x) > 1 || Math.abs(y - last.y) > 1 || Math.abs(zoom - last.zoom) > 0.001;
}
