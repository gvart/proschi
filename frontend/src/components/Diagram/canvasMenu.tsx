import type { ReactNode } from 'react';
import { ArrowLeftRight, BoxSelect, Cable, ChevronsDown, ChevronsUp, ClipboardCopy, ClipboardPaste, Code2, Copy, LayoutGrid, Maximize, Pencil, PinOff, Plus, Power, PowerOff, Search, Settings2, Shapes, Tag, Trash2, Workflow } from 'lucide-react';
import { MOD_KEY } from '../Playground/modKey';
import type { AddAfterState, CanvasMenuState } from './CanvasEditing';

/**
 * What the right-click menu (CanvasMenu) offers on either editable canvas, the editor's DiagramView and
 * practice's EditableCanvas: the items for a node, a connection, several selected and the empty canvas, in the
 * same order on both, each with the key that does the same. Also the headings of the type picker and the finder
 * those items open.
 */

/** One item of the right-click menu. */
export interface CanvasMenuItem {
  icon: ReactNode;
  label: string;
  /** The key that does the same, shown at the item's end, so the menu teaches the shortcuts. */
  keys?: string;
  run: () => void;
  danger?: boolean;
}

/** The menu's items in groups, a line between each; a missing item (false, undefined) is left out. */
export type CanvasMenuSections = (CanvasMenuItem | false | null | undefined)[][];

/** What the right-click menu can do for what it was opened on; each item shows when its action is given. */
export interface CanvasMenuActions {
  settings?: () => void;
  rename?: () => void;
  changeType?: () => void;
  addConnected?: () => void;
  connectTo?: () => void;
  copy?: () => void;
  duplicate?: () => void;
  moreReplicas?: () => void;
  fewerReplicas?: () => void;
  addStep?: () => void;
  unpin?: () => void;
  jumpToCode?: () => void;
  /** Takes the node down in the live what-if, or brings it back up (`down`). */
  simulateDown?: () => void;
  down?: boolean;
  editLabel?: () => void;
  reverse?: () => void;
  insertBetween?: () => void;
  addHere?: () => void;
  paste?: () => void;
  selectAll?: () => void;
  fit?: () => void;
  layout?: () => void;
  find?: () => void;
  remove?: () => void;
}

/** The right-click menu's items for what it was opened on, in the same order on both canvases. */
export function canvasMenuSections(kind: CanvasMenuState['target']['kind'], a: CanvasMenuActions): CanvasMenuSections {
  const item = (run: (() => void) | undefined, icon: ReactNode, label: string, keys?: string, danger?: boolean): CanvasMenuItem | undefined =>
    run && { run, icon, label, keys, danger };
  const remove = [item(a.remove, <Trash2 size={14} />, 'Delete', 'Del', true)];
  switch (kind) {
    case 'node':
      return [
        [
          item(a.settings, <Settings2 size={14} />, 'Settings'),
          item(a.rename, <Pencil size={14} />, 'Rename…', 'F2'),
          item(a.changeType, <Shapes size={14} />, 'Change type…', 'T'),
        ],
        [
          item(a.addConnected, <Plus size={14} />, 'Add connected component…', 'C'),
          item(a.connectTo, <Cable size={14} />, 'Connect to…'),
          item(a.addStep, <Workflow size={14} />, 'Add a flow step from here'),
        ],
        [
          item(a.copy, <ClipboardCopy size={14} />, 'Copy', `${MOD_KEY}+C`),
          item(a.duplicate, <Copy size={14} />, 'Duplicate', `${MOD_KEY}+D`),
          item(a.moreReplicas, <ChevronsUp size={14} />, 'Add a replica', '+'),
          item(a.fewerReplicas, <ChevronsDown size={14} />, 'Remove a replica', '−'),
        ],
        [
          item(a.unpin, <PinOff size={14} />, 'Unpin position'),
          item(a.jumpToCode, <Code2 size={14} />, 'Jump to code'),
          item(a.simulateDown, a.down ? <Power size={14} /> : <PowerOff size={14} />, a.down ? 'Bring back up' : 'Simulate down'),
        ],
        remove,
      ];
    case 'edge':
      return [
        [
          item(a.settings, <Settings2 size={14} />, 'Settings'),
          item(a.editLabel, <Tag size={14} />, 'Edit label…'),
          item(a.reverse, <ArrowLeftRight size={14} />, 'Reverse direction'),
          item(a.insertBetween, <Plus size={14} />, 'Insert component between…'),
        ],
        [item(a.jumpToCode, <Code2 size={14} />, 'Jump to code')],
        remove,
      ];
    case 'selection':
      return [
        [
          item(a.copy, <ClipboardCopy size={14} />, 'Copy', `${MOD_KEY}+C`),
          item(a.duplicate, <Copy size={14} />, 'Duplicate', `${MOD_KEY}+D`),
          item(a.connectTo, <Cable size={14} />, 'Connect all to…'),
        ],
        remove,
      ];
    case 'pane':
      return [
        [
          item(a.addHere, <Plus size={14} />, 'Add component here…'),
          item(a.paste, <ClipboardPaste size={14} />, 'Paste', `${MOD_KEY}+V`),
        ],
        [
          item(a.selectAll, <BoxSelect size={14} />, 'Select all', `${MOD_KEY}+A`),
          item(a.find, <Search size={14} />, 'Find a component…', '/'),
        ],
        [item(a.fit, <Maximize size={14} />, 'Fit to screen'), item(a.layout, <LayoutGrid size={14} />, 'Lay out again', 'R')],
      ];
  }
}

/** The type picker's heading: what choosing a type does. */
export function addPickerTitle(at: AddAfterState, nameOf: (id: string) => string): string {
  if (at.from) return `Add after ${nameOf(at.from)}`;
  if (at.between) return `Insert between ${nameOf(at.between.source)} and ${nameOf(at.between.target)}`;
  return 'Add a component here';
}

/** The node finder's heading while it picks what to connect `froms` to. */
/** What several selected items are, by kind: "3 components", "2 components, 1 connection". */
export function selectionLabel(nodes: number, edges: number): string {
  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
  return [nodes > 0 && count(nodes, 'component'), edges > 0 && count(edges, 'connection')].filter(Boolean).join(', ');
}

export function connectFinderLabel(froms: readonly string[], nameOf: (id: string) => string): string {
  return froms.length === 1 ? `Connect ${nameOf(froms[0])} to` : `Connect ${froms.length} components to`;
}

