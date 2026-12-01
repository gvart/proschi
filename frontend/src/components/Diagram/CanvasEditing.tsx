import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { Blocks, Boxes, Cable, MousePointerClick, Workflow, X } from 'lucide-react';
import { MenuItem } from '../Playground/Menu';
import { iconButton, toolButton } from '../Playground/ui';
import Palette from './Palette';
import type { CanvasMenuItem, CanvasMenuSections } from './canvasMenu';

/**
 * The pieces of visual editing both editable canvases share (the editor's and
 * practice's): the component palette and its toggle, the right-click menu,
 * the connect hint and the empty canvas. Every edit they lead to goes through
 * dsl/edit.ts on the text, which stays the source of truth.
 */

/** The toolbar button that shows or hides the palette. */
export function PaletteToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label="Add component"
      aria-expanded={open}
      title={open ? 'Hide the components' : 'Show the components to drag onto the canvas'}
      className={`${toolButton} border-ink bg-surface shadow-brutal-sm aria-expanded:bg-pop-yellow aria-expanded:text-on-accent`}
    >
      <Blocks size={16} />
      <span className="whitespace-nowrap">
        Add<span className="hidden sm:inline"> component</span>
      </span>
    </button>
  );
}

/**
 * The `Architecture | Flows` switch of a wider screen, at the top left of the canvas and of the Flows view
 * (FlowsView.tsx) alike: which of the two the column shows. F flips it.
 */
export function ViewSwitch({ flows, onChange }: { flows: boolean; onChange: (flows: boolean) => void }) {
  const segment =
    'inline-flex h-full items-center gap-1.5 rounded-[3px] px-2.5 text-sm font-semibold text-ink/75 hover:bg-ink/[0.07] hover:text-ink aria-pressed:bg-ink aria-pressed:text-paper aria-pressed:hover:bg-ink';
  return (
    <div role="group" aria-label="View" className="inline-flex h-9 shrink-0 items-stretch gap-0.5 rounded-sm border-bw-1 border-ink bg-surface p-[3px] shadow-brutal-sm">
      <button type="button" aria-pressed={!flows} onClick={() => onChange(false)} title="The architecture (F)" className={segment}>
        <Boxes size={15} aria-hidden="true" />
        Architecture
      </button>
      <button type="button" aria-pressed={flows} onClick={() => onChange(true)} title="Flows: each use case as a sequence diagram (F)" className={segment}>
        <Workflow size={15} aria-hidden="true" />
        Flows
      </button>
    </div>
  );
}

/** The tabs of the rail beside the canvas. */
export type RailTab = 'components' | 'selection';

interface PaletteDockProps {
  open: boolean;
  phone: boolean;
  onAdd: (tech: string) => void;
  onClose: () => void;
  /** The palette was just opened by the reader, so its search takes the focus. */
  focus: boolean;
  /** The tab shown. */
  tab: RailTab;
  onTab: (tab: RailTab) => void;
  /** The Selection tab: the selection's settings (an Inspector), or what to do with nothing selected. */
  selection?: ReactNode;
  /** A tip at the top of the Selection tab, above its content (a phone's, which has no room over the canvas). */
  selectionHint?: ReactNode;
  /** Told whether the panel floats over the canvas (a narrow pane) instead of sitting beside it. */
  onFloatingChange?: (floating: boolean) => void;
  /** The name of the selected component a new one is connected from, if any. */
  connectFrom?: string;
}

/** Below this width, a panel docked beside the canvas would leave too little of it, so the panel floats over the canvas instead. */
const FLOAT_BELOW = 640;

/** Whether the row the dock sits in (dock and canvas) is narrow, measured on the row itself rather than the window. */
function useNarrowRow(open: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const row = ref.current?.parentElement;
    if (!open || !row || typeof ResizeObserver === 'undefined') return;
    const update = () => setNarrow(row.clientWidth < FLOAT_BELOW);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(row);
    return () => observer.disconnect();
  }, [open]);
  return [ref, narrow] as const;
}

const RAIL_TABS: { tab: RailTab; label: string }[] = [
  { tab: 'components', label: 'Components' },
  { tab: 'selection', label: 'Selection' },
];

/**
 * The rail beside the canvas, with its tabs: the palette (Components) and the
 * selection's settings (Selection). Flows is a view of its own (the
 * `Architecture | Flows` switch, FlowsView.tsx), on a phone too. Docked to the left
 * of the canvas, so nothing in it covers the diagram; in a narrow pane
 * (practice's diagram column) floating over the canvas's right side, which
 * the fit keeps clear. On a phone it is a sheet under the canvas with the
 * same tabs: the canvas gets shorter rather than covered, and a tap in the
 * palette adds and puts the sheet away.
 */
export function PaletteDock({ open, phone, onAdd, onClose, focus, tab, onTab, selection, selectionHint, onFloatingChange, connectFrom }: PaletteDockProps) {
  const [ref, narrowRow] = useNarrowRow(open && !phone);
  const narrow = narrowRow && !phone;
  useEffect(() => onFloatingChange?.(narrow), [narrow, onFloatingChange]);
  if (!open) return null;
  return (
    // The tabs not shown stay mounted, hidden, so the palette keeps its search. In a narrow
    // pane the rail floats over the canvas's right side, from a zero-width box placed after the canvas. On a phone
    // it is the bottom half of the row (most of it while the on-screen keyboard is up for a field in it).
    <div
      ref={ref}
      className={
        phone ? 'order-last h-1/2 shrink-0 [[data-keyboard]_&:focus-within]:h-3/4' : narrow ? 'relative order-last w-0 shrink-0' : 'w-72 shrink-0 border-r-bw-1 border-ink'
      }
    >
      <div
        data-testid="palette-dock"
        data-floating={narrow || undefined}
        data-sheet={phone || undefined}
        className={
          phone
            ? 'flex h-full flex-col overflow-hidden rounded-t-brutal border-t-bw-2 border-ink bg-surface'
            : narrow
              ? 'absolute right-2 top-2 z-20 flex h-[calc(100%-1rem)] w-72 flex-col overflow-hidden rounded-sm border-bw-1 border-ink bg-surface shadow-brutal-md'
              : 'flex h-full flex-col bg-surface'
        }
      >
        <div role="tablist" aria-label="Canvas panel" className="flex shrink-0 border-b border-ink/15 px-1 pt-1">
          {RAIL_TABS.map((t) => (
            <button
              key={t.tab}
              type="button"
              role="tab"
              aria-selected={tab === t.tab}
              onClick={() => onTab(t.tab)}
              className={`-mb-px flex-1 rounded-t-sm border-b-2 border-transparent px-2 font-semibold text-ink/70 hover:text-ink aria-selected:border-ink aria-selected:text-ink ${phone ? 'py-2.5 text-sm' : 'py-1.5 text-xs'}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="min-h-0 flex-1">
          {selection && (
            <div role="tabpanel" aria-label="Selection" className="flex h-full flex-col" hidden={tab !== 'selection'}>
              {/* Not while typing on a phone: the keyboard leaves the sheet little room. */}
              {selectionHint && <div className="shrink-0 px-3 pt-2 [[data-keyboard]_&]:hidden">{selectionHint}</div>}
              {/* Always this box, so the tip coming or going doesn't mount the settings again. */}
              <div className="min-h-0 flex-1">{selection}</div>
            </div>
          )}
          <div className="h-full" hidden={tab !== 'components'}>
            {phone ? (
              <Palette
                variant="sheet"
                connectFrom={connectFrom}
                onAdd={(tech) => {
                  onAdd(tech);
                  onClose();
                }}
                onClose={onClose}
              />
            ) : (
              <Palette onAdd={onAdd} onClose={onClose} autoFocus={focus} connectFrom={connectFrom} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** The Selection tab with several items selected: what they are, and what can be done to all of them (their menu's items). */
export function SelectionMany({ label, sections, onClose }: { label: string; sections: CanvasMenuSections; onClose: () => void }) {
  const items = sections.flatMap((group) => group.filter((item): item is CanvasMenuItem => !!item));
  const id = useId();
  // The button goes with what it did (Delete, Duplicate): the canvas takes the keys back, as after its menu.
  const run = (item: CanvasMenuItem) => {
    item.run();
    requestAnimationFrame(() => {
      // Unless the action opened something of its own (Connect all to…'s finder).
      const active = document.activeElement;
      if (active && active !== document.body && !active.closest('[aria-label="Selection actions"]')) return;
      [...document.querySelectorAll<HTMLElement>('[data-canvas-focus]')].find((el) => el.getClientRects().length > 0)?.focus({ preventScroll: true });
    });
  };
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-ink/15 py-1 pl-3 pr-1">
        <h2 id={id} className="font-semibold text-ink">
          {label} selected
        </h2>
        <button type="button" aria-label="Close the panel" title="Close the panel" onClick={onClose} className={iconButton}>
          <X size={16} />
        </button>
      </div>
      <div role="group" aria-label="Selection actions" aria-describedby={id} className="flex flex-col gap-1 p-2">
        {items.map((item) => (
          <button
            key={item.label}
            type="button"
            onClick={() => run(item)}
            className={`flex items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm font-semibold hover:bg-ink/5 ${item.danger ? 'text-red-700 dark:text-red-300' : 'text-ink'}`}
          >
            <span className="flex h-4 w-4 items-center justify-center [&_svg]:h-4 [&_svg]:w-4" aria-hidden="true">
              {item.icon}
            </span>
            <span className="flex-1">{item.label}</span>
            {item.keys && (
              <kbd aria-hidden="true" className="font-sans text-xs text-muted">
                {item.keys}
              </kbd>
            )}
          </button>
        ))}
      </div>
      <p className="px-4 text-xs text-muted">Shift-click a component to add it or take it out; drag on the canvas with Shift to select an area.</p>
    </div>
  );
}

/** The Selection tab with nothing selected. */
export function SelectionEmpty({ onClose }: { onClose: () => void }) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-end border-b border-ink/15 py-1 pr-1">
        <button type="button" aria-label="Close the panel" title="Close the panel" onClick={onClose} className={iconButton}>
          <X size={16} />
        </button>
      </div>
      <div className="flex flex-1 flex-col items-center px-4 pt-8 text-center text-sm text-muted">
        <MousePointerClick size={20} aria-hidden="true" />
        <p className="mt-2 font-semibold text-ink">Nothing selected</p>
        <p className="mt-1">
          <span className="[@media(pointer:coarse)]:hidden">Click</span>
          <span className="hidden [@media(pointer:coarse)]:inline">Tap</span> a component or a connection to change its name, type and settings.
        </p>
      </div>
    </div>
  );
}

export interface CanvasMenuState {
  x: number;
  y: number;
  /** What was right-clicked, for the menu's label. */
  label: string;
  /** What the menu is for: a node, a connection, several selected items, or the empty canvas (`at`, flow position). */
  target: { kind: 'node' | 'edge'; id: string } | { kind: 'selection' } | { kind: 'pane'; at: { x: number; y: number } };
}

/** A key as the menu shows it (`⌘+C`, `Del`) in aria-keyshortcuts' words (`Meta+C`, `Delete`). */
function ariaKeys(keys: string): string | undefined {
  // `+` separates keys there, so + and − (Shift+=, -) are left to the visible hint.
  if (keys === '+' || keys === '−') return undefined;
  return keys.replace('⌘', 'Meta').replace('Ctrl', 'Control').replace('Del', 'Delete');
}

/**
 * The right-click menu of a node, a connection, a selection or the empty canvas. The keyboard works as in any
 * menu: the arrows, Home and End move, Enter runs, Escape and Tab close. `onClose(refocus)` is told whether the
 * canvas should take the focus back (Escape, Tab or an item run), rather than a click elsewhere keeping it.
 */
export function CanvasMenu({ menu, sections, onClose }: { menu: CanvasMenuState; sections: CanvasMenuSections; onClose: (refocus: boolean) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ left: menu.x, top: menu.y });
  const groups = sections.map((group) => group.filter((item): item is CanvasMenuItem => !!item)).filter((group) => group.length > 0);
  const empty = groups.length === 0;
  useEffect(() => {
    if (empty) return onClose(true);
    const onPointer = (e: PointerEvent) => {
      if (ref.current?.contains(e.target as Node)) return;
      onClose(false);
      // A click on the empty canvas only closes the menu, as in any app; it does not also clear the selection.
      if (!(e.target as Element).closest?.('.react-flow__pane')) return;
      // Only this press's own click: the next click either way, and none at all once another press starts (a pan
      // or a box select ends without one).
      const stop = () => {
        window.removeEventListener('click', swallow, true);
        window.removeEventListener('pointerdown', stop, true);
      };
      const swallow = (c: MouseEvent) => {
        stop();
        if ((c.target as Element).closest?.('.react-flow__pane')) c.stopPropagation();
      };
      window.addEventListener('click', swallow, true);
      window.addEventListener('pointerdown', stop, true);
    };
    // Escape closes it wherever the focus is (a finger lifted after a long press may have moved it).
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || ref.current?.contains(e.target as Node)) return;
      e.stopPropagation();
      onClose(true);
    };
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey, true);
    ref.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [onClose, empty]);
  // Kept on screen near the right and bottom edges, measured before paint.
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    setPlace({ left: Math.max(8, Math.min(menu.x, window.innerWidth - box.width - 8)), top: Math.max(8, Math.min(menu.y, window.innerHeight - box.height - 8)) });
  }, [menu.x, menu.y]);
  if (empty) return null;
  const onKeyDown = (e: ReactKeyboardEvent) => {
    const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const move = (to: number) => items[(to + items.length) % items.length]?.focus({ preventScroll: true });
    // The canvas's own keys stay out of the menu.
    e.stopPropagation();
    if (e.key === 'ArrowDown') move(at + 1);
    else if (e.key === 'ArrowUp') move(at < 0 ? -1 : at - 1);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(-1);
    else if (e.key === 'Escape' || e.key === 'Tab') onClose(true);
    else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // A letter goes to the next item starting with it.
      const letter = e.key.toLowerCase();
      const next = [...items.slice(at + 1), ...items.slice(0, at + 1)].find((b) => b.textContent?.trim().toLowerCase().startsWith(letter));
      next?.focus({ preventScroll: true });
    } else return;
    e.preventDefault();
  };
  return (
    <div
      ref={ref}
      role="menu"
      aria-label={`${menu.label} actions`}
      style={place}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
      // On a touch screen (a long press opened it): rows a finger can hit, and no keyboard shortcuts.
      className="fixed z-50 min-w-[13rem] rounded-sm border-bw-1 border-ink bg-surface py-1 text-ink shadow-brutal-md [@media(pointer:coarse)]:[&_[role=menuitem]]:min-h-11"
    >
      <p className="truncate px-3 pb-1 pt-0.5 text-xs font-semibold text-muted" aria-hidden="true">
        {menu.label}
      </p>
      {groups.map((group, g) => (
        <div key={g} role="group" className={g > 0 ? 'mt-1 border-t border-ink/10 pt-1' : ''}>
          {group.map((item) => (
            <MenuItem
              key={item.label}
              icon={item.icon}
              danger={item.danger}
              keyShortcuts={item.keys && ariaKeys(item.keys)}
              onSelect={() => {
                onClose(true);
                item.run();
              }}
            >
              {item.label}
              {item.keys && (
                <kbd aria-hidden="true" className="ml-auto pl-4 font-sans text-xs text-muted [@media(pointer:coarse)]:hidden">
                  {item.keys}
                </kbd>
              )}
            </MenuItem>
          ))}
        </div>
      ))}
    </div>
  );
}

/** A small, dismissible tip over the canvas (in its top bar), shown at the moment what it teaches is useful. */
function CanvasHint({ icon, children, onDismiss }: { icon: ReactNode; children: ReactNode; onDismiss: () => void }) {
  return (
    <div role="note" className="pointer-events-auto flex w-max max-w-[min(20rem,calc(100vw-2rem))] items-start gap-2 rounded-sm border-bw-1 border-ink bg-surface py-2 pl-3 pr-1 text-sm text-ink shadow-brutal-sm">
      <span className="mt-0.5 shrink-0" aria-hidden="true">
        {icon}
      </span>
      <p className="min-w-0 flex-1">{children}</p>
      <button type="button" aria-label="Dismiss the hint" onClick={onDismiss} className={`${iconButton} !h-7 !w-7`}>
        <X size={14} />
      </button>
    </div>
  );
}

/** Shown once there are two components and none was connected yet: how to connect them. */
export function ConnectHint({ onDismiss }: { onDismiss: () => void }) {
  return (
    <CanvasHint icon={<Cable size={16} />} onDismiss={onDismiss}>
      <span className="font-semibold">Connect two components:</span> drag from the dot under one to the other.
    </CanvasHint>
  );
}

/** How long the menu tip is on screen before it counts as read, and does not come back. */
const MENU_HINT_SEEN_MS = 2000;

/**
 * Shown when a component is first selected, until a right-click menu is opened or it has been seen (on screen for
 * MENU_HINT_SEEN_MS, then gone with its selection): where the rest of its actions are.
 */
export function MenuHint({ touch, onDismiss }: { touch: boolean; onDismiss: () => void }) {
  const dismiss = useRef(onDismiss);
  useLayoutEffect(() => {
    dismiss.current = onDismiss;
  });
  useEffect(() => {
    const shown = performance.now();
    return () => {
      if (performance.now() - shown >= MENU_HINT_SEEN_MS) dismiss.current();
    };
  }, []);
  return (
    <CanvasHint icon={<MousePointerClick size={16} />} onDismiss={onDismiss}>
      {touch ? (
        <>
          <span className="font-semibold">Press and hold</span> anything for more actions.
        </>
      ) : (
        <>
          <span className="font-semibold">Right-click for more:</span> rename, change type, connect, copy and more, on a component, a connection or the
          canvas. Press <kbd className="font-sans font-semibold">?</kbd> for every key.
        </>
      )}
    </CanvasHint>
  );
}

/**
 * Where the type picker opens (screen pixels), and the component the new one is connected from; without one, it
 * adds a component where the canvas was right-clicked (`at`, flow position), or into connection `between`.
 */
export interface AddAfterState {
  from?: string;
  x: number;
  y: number;
  at?: { x: number; y: number };
  /** A connection the new component goes in the middle of, and its ends. */
  between?: { id: string; source: string; target: string };
}

/**
 * The type picker that a node's "+" (or a connection dropped on empty canvas) opens in place: the
 * palette's search and catalog in a small card. Choosing a type adds it, connected from `fromName`.
 */
export function AddAfterPicker({ at, title, fromName, onAdd, onClose }: { at: AddAfterState; title: string; fromName?: string; onAdd: (tech: string) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ left: at.x + 12, top: at.y - 24 });
  useEffect(() => {
    const onPointer = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && onClose();
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [onClose]);
  // Beside the point, kept on screen; to its left when there is no room on the right.
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    const right = at.x + 12 + box.width <= window.innerWidth - 8;
    const left = right ? at.x + 12 : Math.max(8, at.x - 12 - box.width);
    setPlace({ left, top: Math.max(8, Math.min(at.y - 24, window.innerHeight - box.height - 8)) });
  }, [at.x, at.y]);
  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={title}
      style={place}
      className="fixed z-50 flex h-80 w-64 flex-col overflow-hidden rounded-sm border-bw-1 border-ink bg-surface shadow-brutal-md"
    >
      <p className="border-b border-ink/15 px-3 pb-1.5 pt-2 text-xs font-semibold text-ink">{title}</p>
      <div className="min-h-0 flex-1">
        <Palette variant="picker" autoFocus onAdd={onAdd} onClose={onClose} connectFrom={fromName} />
      </div>
    </div>
  );
}

/** An empty canvas: where to start, on the canvas (Visual mode) or in the code (Code mode's view-only diagram). */
export function EmptyCanvas({ children, viewOnly = false }: { children?: ReactNode; viewOnly?: boolean }) {
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
      <div className="max-w-xs rounded-sm border-bw-1 border-dashed border-ink/40 px-5 py-4 text-center text-sm text-muted">
        <p className="font-semibold text-ink">{viewOnly ? 'Describe your design in code' : 'Drag a component here'}</p>
        <p className="mt-1">{viewOnly ? 'The diagram draws itself as you type; switch to Visual to build it on the canvas.' : 'Components are under Add component, top left, or right-click the canvas.'}</p>
        {viewOnly && (
          <p className="mt-1">
            For example <code className="rounded-sm bg-ink/5 px-1 font-mono">api -&gt; db</code>
          </p>
        )}
        {children}
      </div>
    </div>
  );
}

