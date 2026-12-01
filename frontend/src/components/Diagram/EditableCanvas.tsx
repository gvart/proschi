import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import ReactFlow, { Background, BackgroundVariant, Controls, Panel, ReactFlowProvider, SelectionMode, useReactFlow, useStoreApi } from 'reactflow';
import type { Edge, EdgeChange, EdgeTypes, Node, NodeChange } from 'reactflow';
import 'reactflow/dist/style.css';
import ComponentNode from '../Canvas/ComponentNode';
import GroupNode from '../Canvas/GroupNode';
import SystemNode from '../Canvas/SystemNode';
import TextNode from '../Canvas/TextNode';
import RoutedEdge from '../Canvas/RoutedEdge';
import FlowParticles from '../Overlay/FlowParticles';
import type { Diagram } from '../../dsl';
import { addConnection, renameNode } from '../../dsl/edit';
import { analysisOverlay } from '../../sim/overlay';
import type { Analysis } from '../../sim';
import { prompt } from '../../design/dialogs';
import { FIT_VIEW_OPTIONS, useFitOnChange } from './useFitOnChange';
import Inspector from './Inspector';
import { TECH_DRAG_TYPE } from './Palette';
import { AddAfterPicker, CanvasMenu, ConnectHint, MenuHint, EmptyCanvas, PaletteDock, PaletteToggle, SelectionEmpty, SelectionMany, ViewSwitch, type AddAfterState, type CanvasMenuState, type RailTab } from './CanvasEditing';
import { addPickerTitle, canvasMenuSections, connectFinderLabel, selectionLabel, type CanvasMenuSections } from './canvasMenu';
import { addComponent, nameNode, namedElsewhere } from './addFlow';
import { NodeActionsContext, type NodeActions } from '../Canvas/nodeActions';
import FlowsPanel, { type StepPick } from './FlowsPanel';
import { stepEdge } from './flows';
import { FlowsView } from './FlowsView';
import { canvasKey, scalable, stepNode, stepReplicas, useConnectHint, useMenuHint, useMiniMap, usePaletteOpen, type CanvasKey } from './canvasEditState';
import { CanvasMiniMap, CanvasTopBar, FitButton, MiniMapButton, OverlayTools } from './CanvasTools';
import { canvasEscape, clearSpot, connectionLines, finderItemsOf, useKeepCanvasFocus, menuPoint, MULTI_SELECT_KEYS, useKeepInView, useLongPress, useLateOpen, useOverlayOn, usePanTo, usePinDrag, useBoxedEdgesOnly, useRelayoutFit, useTopBarInset, withEdgeLoads, withNodeLoads, noticeTime, startTypeAhead } from './canvasShared';
import { useCanvasEdits } from './useCanvasEdits';
import { connectAll, connectAllNotice, connectableTo, ConnectAtAnyZoom, connectionLabels, newConnection, useConnectDrop } from './connect';
import NodeFinder from './NodeFinder';
import QuickAdd from './QuickAdd';
import { canvasActions, promptUseCase } from './quickItems';
import { CanvasNotice } from './CanvasNotice';

/**
 * A laid-out canvas that edits its document's text: drag components in from
 * the palette, drag between dots to connect, select one to change its
 * settings, Delete or right-click to remove it. Nodes and connections from an
 * imported file (a practice problem's own) stay as they are; additions go into
 * this document. Every change is one dsl/edit.ts edit of `source`, which stays
 * the source of truth. As on the editor's canvas (DiagramView), dragging a node
 * pins it (`pos x,y`) and Auto-layout unpins them all, the load overlay shows
 * how busy each node is, and the right-click menu, copy and paste, the node
 * finder and the minimap work the same; the shared parts are in
 * canvasShared.ts, CanvasTools.tsx and useCanvasEdits.ts.
 */

const nodeTypes = { componentNode: ComponentNode, groupNode: GroupNode, systemNode: SystemNode, textNode: TextNode };
const EDGE_TYPES: EdgeTypes = { default: RoutedEdge };

interface EditableCanvasProps {
  /** This document's text, and the diagram parsed from it with its imports. */
  source: string;
  diagram: Diagram;
  /** Replaces the text; the code editor makes each change one undo step. */
  onChange: (next: string) => void;
  /** Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z on the canvas: the code editor's undo and redo. */
  onUndo: () => void;
  onRedo: () => void;
  nodes: Node[];
  edges: Edge[];
  /** Changes when the canvas becomes visible again or is laid out, so it can re-fit. */
  fitKey: string;
  /** A layout is on its way (ELK, then the glide): `data-layout-busy` on the canvas, which the e2e tests wait out. */
  layoutBusy?: boolean;
  /** Practice: capacity is the problem's (Inspector `problemCapacity`). */
  problemCapacity?: boolean;
  /** Where the palette's shown state is remembered. */
  paletteKey: string;
  phone: boolean;
  /** Offers the Flows builder (use cases and scenarios without code, FlowsPanel.tsx). */
  flows?: boolean;
  /**
   * Simulates the design for the load overlay (on by default when it has traffic, remembered under
   * `overlayKey`); without it there is no overlay (the interview, where the load would give the estimates away).
   */
  simulate?: (diagram: Diagram) => Analysis | undefined;
  overlayKey?: string;
  /**
   * Code mode: the canvas only looks (pan, zoom, select, find, the overlay); the text is edited in the code.
   * No palette, Flows, connecting, dragging, naming, settings or deleting.
   */
  viewOnly?: boolean;
}

type Selected = { kind: 'node' | 'edge'; id: string } | null;
/** What is selected: one node or connection, or several (Shift- or Cmd/Ctrl-click, or a Shift-drag box). */
type Selection = { nodes: string[]; edges: string[] };
const NONE: Selection = { nodes: [], edges: [] };

/** `sel` with React Flow's select changes (a click, a box) applied to its `part`. */
function applySelect(sel: Selection, part: keyof Selection, changes: readonly { id: string; selected: boolean }[]): Selection {
  const ids = new Set(sel[part]);
  for (const c of changes) {
    if (c.selected) ids.add(c.id);
    else ids.delete(c.id);
  }
  const next = [...ids];
  return next.length === sel[part].length && next.every((id, i) => id === sel[part][i]) ? sel : { ...sel, [part]: next };
}

/** How much of the canvas's right side the rail covers when it floats (a narrow pane), with its margin (w-72). */
const FLOATING_RAIL = 288 + 8;

type XY = { x: number; y: number };
const NO_MOVES: ReadonlyMap<string, XY> = new Map();

function Canvas({ source, diagram, onChange: write, onUndo, onRedo, nodes, edges, fitKey, layoutBusy, problemCapacity, paletteKey, phone, flows: offersFlows = false, simulate, overlayKey = 'proschi.practice.overlay', viewOnly = false }: EditableCanvasProps) {
  const flows = offersFlows && !viewOnly;
  const { getNodes, screenToFlowPosition } = useReactFlow();
  const flowStore = useStoreApi();
  const [sel, setSel] = useState<Selection>(NONE);
  /** Selects one node or connection, or (null) nothing. */
  const setSelected = useCallback(
    (next: Selected) => {
      // A plain selection: a box selection's frame would stay over it, and take its clicks and menu as a group's.
      if (flowStore.getState().nodesSelectionActive) flowStore.setState({ nodesSelectionActive: false });
      setSel(next ? (next.kind === 'node' ? { nodes: [next.id], edges: [] } : { nodes: [], edges: [next.id] }) : NONE);
    },
    [flowStore],
  );
  const [settingsClosed, setSettingsClosed] = useState(false);
  // Each notice counted, so the same text said again (a delete undone and done again) shows its full time too.
  const [said, setSaid] = useState<{ text: string; n: number } | null>(null);
  const notice = said?.text ?? null;
  const setNotice = useCallback((text: string | null) => setSaid((s) => (text === null ? null : { text, n: (s?.n ?? 0) + 1 })), []);
  const [menu, setMenu] = useState<CanvasMenuState | null>(null);
  /** Closes the right-click menu; Escape, Tab or an item run give the canvas its keys back. */
  const closeMenu = useCallback((refocus: boolean) => {
    setMenu(null);
    if (refocus) canvasRef.current?.focus({ preventScroll: true });
  }, []);
  const [hintSeen, dismissHint] = useConnectHint();
  const [menuHintSeen, dismissMenuHint] = useMenuHint();
  /** A touch screen: a long press, not a right-click, opens the menu. */
  const touch = phone || (typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches);
  const [docked, setDocked] = usePaletteOpen(paletteKey);
  const [sheet, setSheet] = useState(false);
  const [paletteFocus, setPaletteFocus] = useState(false);
  const [flowsShown, setFlowsShown] = usePaletteOpen(`${paletteKey}.flows`);
  const flowsOpen = flows && flowsShown;
  /** The Flows builder's use case, kept here so closing the builder doesn't forget it. */
  const [flowsUseCase, setFlowsUseCase] = useState<string>();
  /** The ends of a step being added in the Flows view (the command bar's "Add a step" gives it the first). */
  const [pick, setPick] = useState<StepPick | null>(null);
  const paletteOpen = !viewOnly && (phone ? sheet : docked);
  /** Whether the palette floats over the canvas (a narrow pane) rather than sitting beside it. */
  const [floating, setFloating] = useState(false);
  /** A component just added, selected once the layout draws it; `settings` opens its settings (a drop), else the palette stays for the next. */
  const [pending, setPending] = useState<{ id: string; settings: boolean } | null>(null);
  /** The component whose name is typed on the canvas (ComponentNode's field). */
  const [editing, setEditing] = useState<string | null>(null);
  /** The component whose name an add opened (not a rename): Ctrl/Cmd+Z there, before typing, undoes the add. */
  const [freshName, setFreshName] = useState<string | null>(null);
  /** The type picker of a node's "+", or of a connection let go on empty canvas. */
  const [addAfter, setAddAfter] = useState<AddAfterState | null>(null);
  const closeAddAfter = useCallback(() => {
    setAddAfter(null);
    // The picker's search had the focus: back to the canvas's keys.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) canvasRef.current?.focus({ preventScroll: true });
    });
  }, []);
  /** The last id a name changed, so a click that comes before the layout catches up still means that node. */
  const renamed = useRef<{ from: string; to: string } | null>(null);
  /** The component added last on this canvas: the fit keeps it readable (useFitOnChange `added`). */
  const [lastAdded, setLastAdded] = useState<string>();

  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setNotice(null), noticeTime(said.text));
    return () => clearTimeout(timer);
  }, [said, setNotice]);

  const imported = useMemo(() => new Map(diagram.nodes.filter((n) => n.loc.file !== undefined).map((n) => [n.id, n.loc.file!])), [diagram]);
  /** The text the canvas wrote last: a change from elsewhere (the code, its undo) makes a notice about the canvas's stale. */
  const wrote = useRef(source);
  const onChange = (next: string) => {
    wrote.current = next;
    write(next);
  };
  useEffect(() => {
    if (source !== wrote.current) setNotice(null);
    wrote.current = source;
  }, [source, setNotice]);
  // A notice is about the edit before ("Deleted …; ⌘+Z undoes."): an undo or redo makes it stale.
  const undo = () => {
    setNotice(null);
    onUndo();
  };
  const redo = () => {
    setNotice(null);
    onRedo();
  };
  const edits = useCanvasEdits({ source, diagram, apply: (edit) => onChange(edit(source)), imported, onNotice: setNotice, fixedImports: true });
  const [miniMap, setMiniMap] = useMiniMap();
  /** The node finder: to jump to a node, or to pick the one to connect `from` to. */
  const [finder, setFinder] = useState<{ connectFrom?: string[] } | null>(null);

  // The load overlay, as on the editor's canvas: on by default once the design (with the problem's file) has traffic.
  const [overlayOn, toggleOverlay] = useOverlayOn(overlayKey);
  const canOverlay = !!simulate && (diagram.traffic?.length ?? 0) > 0;
  const overlay = useMemo(() => {
    if (!overlayOn || !canOverlay) return undefined;
    const analysis = simulate?.(diagram);
    return analysis ? analysisOverlay(diagram, analysis) : undefined;
  }, [overlayOn, canOverlay, simulate, diagram]);
  const pinned = !viewOnly && diagram.nodes.some((n) => n.position && !imported.has(n.id));

  // Where nodes were dragged to, until the next layout (which has their new `pos`) replaces `nodes`; and the
  // sizes React Flow measured, so a node redrawn mid-drag is not hidden until measured again.
  const [drag, setDrag] = useState<{ of: Node[]; at: ReadonlyMap<string, XY> }>({ of: nodes, at: NO_MOVES });
  const moves = drag.of === nodes ? drag.at : NO_MOVES;
  const [sizes, setSizes] = useState<ReadonlyMap<string, { type?: string; width: number; height: number }>>(new Map());
  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      const at = new Map<string, XY>();
      const measured = new Map<string, { width: number; height: number }>();
      const selects: { id: string; selected: boolean }[] = [];
      for (const c of changes) {
        if (c.type === 'position' && c.position) at.set(c.id, c.position);
        if (c.type === 'dimensions' && c.dimensions) measured.set(c.id, c.dimensions);
        if (c.type === 'select') selects.push(c);
      }
      if (selects.length > 0) setSel((s) => applySelect(s, 'nodes', selects));
      if (at.size > 0) setDrag((d) => ({ of: nodes, at: new Map([...(d.of === nodes ? d.at : NO_MOVES), ...at]) }));
      if (measured.size > 0) {
        const types = new Map(nodes.map((n) => [n.id, n.type]));
        setSizes((s) => new Map([...s, ...[...measured].map(([id, size]) => [id, { ...size, type: types.get(id) }] as const)]));
      }
    },
    [nodes],
  );
  const onEdgesChange = useCallback((changes: EdgeChange[]) => {
    const selects = changes.flatMap((c) => (c.type === 'select' ? [c] : []));
    if (selects.length > 0) setSel((s) => applySelect(s, 'edges', selects));
  }, []);
  const pinDrag = usePinDrag({
    imported,
    onMove: edits.move,
    restore: (back) => setDrag((d) => ({ of: nodes, at: new Map([...d.at].filter(([id]) => !back.has(id))) })),
    onNotice: setNotice,
    lockedNotice: (id) => `“${diagram.nodes.find((n) => n.id === id)?.name ?? id}” comes with the problem; it stays where the layout puts it.`,
  });
  // A selection the text no longer has (deleted, or renamed in the code) is dropped.
  const live = useMemo<Selection>(
    () => ({ nodes: sel.nodes.filter((id) => diagram.nodes.some((n) => n.id === id)), edges: sel.edges.filter((id) => diagram.edges.some((e) => e.id === id)) }),
    [sel, diagram],
  );
  const count = live.nodes.length + live.edges.length;
  const node = count === 1 && live.nodes.length === 1 ? diagram.nodes.find((n) => n.id === live.nodes[0]) : undefined;
  const edge = count === 1 && live.edges.length === 1 ? diagram.edges.find((e) => e.id === live.edges[0]) : undefined;
  const current: Selected = node ? { kind: 'node', id: node.id } : edge ? { kind: 'edge', id: edge.id } : null;
  const showSettings = !!current && !settingsClosed && !viewOnly;
  /**
   * The rail stays on the Selection tab once a selection opened it, with nothing selected too, so selecting and
   * clicking away does not open and close the rail (and move the canvas) every time.
   */
  const [selectionTab, setSelectionTab] = useState(false);
  const selectionShown = !viewOnly && (showSettings || selectionTab);
  useEffect(() => {
    if (showSettings && !paletteOpen) setSelectionTab(true);
  }, [showSettings, paletteOpen]);
  const railTab: RailTab = selectionShown ? 'selection' : 'components';
  // Opened by a selection alone, the rail waits for the click to finish (useLateOpen) before it narrows the canvas.
  const selectionOpens = useLateOpen(selectionShown && !paletteOpen);
  const railOpen = paletteOpen || selectionOpens;
  /** The type picker T asked for: the component's, opened in its settings until a type is picked or it closes. */
  const [typeRequest, setTypeRequest] = useState<{ id: string; n: number } | null>(null);
  /** The command bar (A, or Ctrl/Cmd+K). */
  const [quick, setQuick] = useState(false);

  const canvasRef = useRef<HTMLDivElement>(null);
  useKeepCanvasFocus(canvasRef);
  useLongPress(canvasRef, true);
  const menuHint = !viewOnly && !menuHintSeen && !!node && <MenuHint touch={touch} onDismiss={dismissMenuHint} />;
  /**
   * Keeps the keys on the canvas. A selected connection is drawn again (React Flow lifts it), so the focus
   * a click gave it falls to the page and Delete never reached the canvas; a removed one takes it along too.
   */
  const keepFocus = () => {
    if (!canvasRef.current?.contains(document.activeElement)) return;
    canvasRef.current.focus({ preventScroll: true });
  };

  const select = (next: Selected) => {
    setSelected(next);
    setSettingsClosed(false);
    keepFocus();
  };

  useEffect(() => {
    if (!pending || !nodes.some((n) => n.id === pending.id)) return;
    setSelected({ kind: 'node', id: pending.id });
    setSettingsClosed(!pending.settings);
    setPending(null);
  }, [nodes, pending, setSelected]);

  /** The component a new one is connected from: the one just added, else the selected component or system. */
  const chainFrom = (() => {
    const id = pending?.id ?? (node && (node.kind === 'component' || node.kind === 'system') ? node.id : undefined);
    return id && renamed.current?.from === id ? renamed.current.to : id;
  })();
  /**
   * Adds a component where the layout puts it, connected from `from` (a palette click: the selection), selected,
   * with its name ready to type. A dropped one opens its settings; one clicked leaves the palette for the next.
   */
  const add = (tech: string, { from, drop = false, at }: { from?: string; drop?: boolean; at?: { x: number; y: number } } = {}) => {
    const result = addComponent(source, tech, { from, taken: imported.keys(), position: at && clearSpot(at, getNodes(), connectionLines(flowStore.getState().domNode)) });
    onChange(result.source);
    if (from) dismissHint();
    setPending({ id: result.id, settings: drop });
    setEditing(result.id);
    setLastAdded(result.id);
    setFreshName(result.id);
  };
  /** The name typed on the canvas: written, and the id follows it while it is the generated one. */
  const finishName = (id: string, name: string | null) => {
    setEditing(null);
    setFreshName(null);
    // Enter or Escape: back to the canvas's keys (a click elsewhere keeps its own focus).
    if (document.activeElement?.classList.contains('pc-node__name-field')) canvasRef.current?.focus({ preventScroll: true });
    else
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) canvasRef.current?.focus({ preventScroll: true });
      });
    if (name === null) return;
    const result = nameNode(source, id, name, { taken: imported.keys(), keepId: namedElsewhere(diagram, id) });
    if (result.source === source) return;
    onChange(result.source);
    if (result.id !== id) {
      renamed.current = { from: id, to: result.id };
      if (lastAdded === id) setLastAdded(result.id);
      if (current?.kind === 'node' && current.id === id) setSelected({ kind: 'node', id: result.id });
    }
  };

  const connect = (from: string, to: string) => {
    dismissHint();
    const { error, label } = newConnection(diagram, from, to);
    if (error !== undefined) return setNotice(error);
    onChange(addConnection(source, from, to, label));
  };
  const connectDrop = useConnectDrop(diagram, connect, setNotice, (from, at) => setAddAfter({ from, ...at }));

  /** Deletes what is selected, in one edit. */
  const remove = () => {
    if (count === 0 || !edits.remove(live.nodes, live.edges)) return;
    setSel(NONE);
    keepFocus();
  };

  const shownNodes = useMemo(() => {
    const marked = live.nodes;
    const drawn = nodes.map((n) => {
      const at = moves.get(n.id);
      const size = sizes.get(n.id);
      const measured = size && size.type === n.type && !n.width ? { width: size.width, height: size.height } : {};
      return marked.includes(n.id) || at || measured.width ? { ...n, ...measured, ...(at ? { position: at } : {}), ...(marked.includes(n.id) ? { selected: true } : {}) } : n;
    });
    return withNodeLoads(drawn, overlay);
  }, [nodes, live, moves, sizes, overlay]);
  const toggleFlows = () => {
    setPick(null);
    setFlowsShown(!flowsOpen);
  };
  /** A phone's "Show on the architecture": the canvas, with the connection a step travels selected (or its start). */
  const showOnCanvas = ([from, to]: string[]) => {
    toggleFlows();
    const edge = stepEdge({ from, to }, edges);
    select(edge ? { kind: 'edge', id: edge } : { kind: 'node', id: from });
  };
  const togglePalette = () => {
    setPick(null);
    setPaletteFocus(!paletteOpen);
    // Opened, the palette is what shows: the selection's settings, which would take its place, are put away.
    if (!paletteOpen) closeSelection();
    if (phone) setSheet(!sheet);
    else setDocked(!docked);
  };
  /** Puts the selection's settings away, so the tab under them (or no rail) shows. */
  const closeSelection = () => {
    setSettingsClosed(true);
    setSelectionTab(false);
  };
  const showTab = (tab: RailTab) => {
    if (tab === 'selection') {
      setSettingsClosed(false);
      setSelectionTab(true);
      return;
    }
    closeSelection();
    if (!paletteOpen) togglePalette();
  };
  const flowsPanel = flowsOpen && (
    <FlowsPanel
      source={source}
      diagram={diagram}
      onChange={onChange}
      pick={pick}
      onPick={setPick}
      useCase={flowsUseCase}
      onUseCase={setFlowsUseCase}
      onClose={toggleFlows}
      onUndo={undo}
      onRedo={redo}
      onShow={phone ? showOnCanvas : undefined}
      layout={phone ? 'phone' : 'pane'}
    />
  );
  const shownEdges = useMemo(
    () => withEdgeLoads(edges.map((e) => (live.edges.includes(e.id) ? { ...e, selected: true } : e)), overlay),
    [edges, live, overlay],
  );

  /** Selects a node once the layout draws it (a paste or a duplicate: the first of its new nodes). */
  const selectNew = (ids: string[] | undefined) => {
    if (ids?.length) setPending({ id: ids[0], settings: true });
  };
  /** Names a component in place on the canvas; other nodes (a group, a note) in a dialog. */
  const rename = async (id: string) => {
    const target = diagram.nodes.find((n) => n.id === id);
    if (!target) return;
    const file = imported.get(id);
    if (file) return setNotice(`“${target.name}” comes with the problem, so its name stays.`);
    if (target.kind === 'component' && nodes.find((n) => n.id === id)?.type === 'componentNode') {
      setFreshName(null);
      return setEditing(id);
    }
    const name = await prompt({ title: 'Rename', label: 'Display name', defaultValue: target.name, confirmLabel: 'Rename' });
    if (name !== null) onChange(renameNode(source, id, name));
  };
  /** Opens the "+" type picker beside a node, to add one connected from it (C). */
  const addAfterNode = (id: string): boolean => {
    const box = canvasRef.current?.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`)?.getBoundingClientRect();
    if (!box) return false;
    setAddAfter({ from: id, x: box.right, y: box.top + box.height / 2 });
    return true;
  };
  /** Says why a node of the problem's file can't be changed here; true when it can. */
  const ownNode = (id: string) => {
    const file = imported.get(id);
    if (file) setNotice(`“${diagram.nodes.find((n) => n.id === id)?.name ?? id}” comes with the problem, so it can't be changed here.`);
    return !file;
  };
  /** The canvas's keys (canvasEditState.ts); false when the key is left to the browser (Ctrl+C or Tab with nothing selected). */
  const runCanvasKey = (key: CanvasKey): boolean => {
    const ids = live.nodes;
    switch (key) {
      case 'copy':
        if (ids.length === 0) return false;
        edits.copy(ids);
        return true;
      case 'paste':
        selectNew(edits.paste(getNodes()));
        return true;
      case 'duplicate':
        if (ids.length > 0) selectNew(edits.duplicate(ids, getNodes()));
        return true;
      case 'rename':
        if (ids.length === 0) return false;
        void rename(ids[0]);
        return true;
      case 'find':
        setFinder({});
        return true;
      case 'quick':
        setQuick(true);
        return true;
      case 'next':
      case 'previous': {
        if (!node) return false;
        const drawn = getNodes().filter((n) => !n.hidden && n.type !== 'groupNode');
        const next = stepNode(drawn.map((n) => ({ id: n.id, ...(n.positionAbsolute ?? n.position) })), node.id, key === 'previous');
        if (!next) return false;
        select({ kind: 'node', id: next });
        return true;
      }
      case 'connect':
        return !!node && (node.kind === 'component' || node.kind === 'system') && addAfterNode(node.id);
      case 'type':
        if (!node || node.kind !== 'component') return false;
        if (ownNode(node.id)) {
          setSettingsClosed(false);
          setSelectionTab(true);
          setTypeRequest({ id: node.id, n: (typeRequest?.n ?? 0) + 1 });
          startTypeAhead();
        }
        return true;
      case 'more':
      case 'fewer':
        if (!node || !scalable(node)) return false;
        if (ownNode(node.id)) onChange(stepReplicas(source, node.id, key === 'more' ? 1 : -1));
        return true;
      case 'layout':
        // Laying out again unpins, then fits; without a pinned node it only fits, so the key never does nothing.
        if (diagram.nodes.length === 0) return false;
        relayout();
        return true;
      case 'selectAll':
        if (nodes.length === 0) return false;
        selectAll();
        return true;
      case 'menu':
        openMenuByKey();
        return true;
    }
  };
  const closeQuick = () => {
    setQuick(false);
    canvasRef.current?.focus({ preventScroll: true });
  };
  /** The command bar's actions, those the canvas can do now. */
  const quickActions = () => {
    const from = chainFrom;
    const selectedId = current?.id;
    return canvasActions({
      newUseCase: flows
        ? async () => {
            const added = await promptUseCase(source);
            if (!added) return;
            onChange(added.source);
            setFlowsUseCase(added.id);
            if (!flowsOpen) toggleFlows();
          }
        : undefined,
      addStep: flows && diagram.useCases.some((u) => u.loc.file === undefined) ? () => {
        if (!flowsOpen) toggleFlows();
        setPick({ from });
      } : undefined,
      rename: current?.kind === 'node' && selectedId && !imported.has(selectedId) ? () => void rename(selectedId) : undefined,
      remove: count > 0 ? remove : undefined,
      fit: () => fitAll(),
    });
  };
  const pickFound = (id: string) => {
    const froms = finder?.connectFrom;
    if (froms?.length === 1) return connect(froms[0], id);
    if (froms) {
      dismissHint();
      // As one Connect to… each: the problem's components connect too, in this document.
      const added = connectableTo(diagram, froms, id).length;
      if (added > 0) onChange(connectAll(source, diagram, froms, id));
      return setNotice(connectAllNotice(added, froms.length, nameOf(id)));
    }
    select({ kind: 'node', id });
    panTo(id);
  };
  const closeFinder = () => {
    setFinder(null);
    // Back on the canvas, so its keys work again.
    canvasRef.current?.focus({ preventScroll: true });
  };
  const nameOf = (id: string) => diagram.nodes.find((n) => n.id === id)?.name ?? id;
  const edgeName = (e: { source: string; target: string }) => `${nameOf(e.source)} → ${nameOf(e.target)}`;
  /** Opens the right-click menu at a screen point, for `target`. */
  const openMenu = (x: number, y: number, target: CanvasMenuState['target'], label: string) => {
    setAddAfter(null);
    dismissMenuHint();
    setMenu({ x, y, target, label });
  };
  /** The right-click menu of a node or connection: of the whole selection when it is part of several selected, else of it alone. */
  const openItemMenu = (x: number, y: number, kind: 'node' | 'edge', id: string, label: string) => {
    const ids = [...live.nodes, ...live.edges];
    if (ids.length > 1 && ids.includes(id)) return openMenu(x, y, { kind: 'selection' }, manyLabel);
    select({ kind, id });
    openMenu(x, y, { kind, id }, label);
  };
  /** The menu key or Shift+F10: the menu of the selection, at its middle, or of the canvas, at its middle (as a right-click would). */
  const openMenuByKey = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { x, y } = menuPoint(canvas, current?.id);
    if (viewOnly) return openMenu(x, y, { kind: 'pane', at: screenToFlowPosition({ x, y }) }, 'Canvas');
    if (count > 1) return openMenu(x, y, { kind: 'selection' }, manyLabel);
    if (node) return openMenu(x, y, { kind: 'node', id: node.id }, node.name);
    if (edge) return openMenu(x, y, { kind: 'edge', id: edge.id }, edgeName(edge));
    openMenu(x, y, { kind: 'pane', at: screenToFlowPosition({ x, y }) }, 'Canvas');
  };
  const fit = () => fitAll();
  const selectAll = () => setSel({ nodes: nodes.filter((n) => !n.hidden).map((n) => n.id), edges: [] });
  const openSettings = () => {
    setSettingsClosed(false);
    setSelectionTab(true);
  };
  /** What can be done to everything selected: its menu, and the Selection tab's actions. */
  const selectionSections = (): CanvasMenuSections => {
    if (viewOnly) return [];
    const ids = live.nodes;
    const connectable = ids.filter((id) => ['component', 'system'].includes(diagram.nodes.find((d) => d.id === id)?.kind ?? ''));
    return canvasMenuSections('selection', {
      copy: ids.length > 0 ? () => edits.copy(ids) : undefined,
      duplicate: ids.length > 0 ? () => selectNew(edits.duplicate(ids, getNodes())) : undefined,
      connectTo: connectable.length > 0 ? () => setFinder({ connectFrom: connectable }) : undefined,
      remove,
    });
  };
  const manyLabel = selectionLabel(live.nodes.length, live.edges.length);
  /** The right-click menu's items for what it was opened on. */
  const menuSections = (): CanvasMenuSections => {
    if (!menu) return [];
    const target = menu.target;
    if (target.kind === 'pane') {
      const some = nodes.length > 0;
      return canvasMenuSections('pane', {
        addHere: viewOnly ? undefined : () => setAddAfter({ x: menu.x, y: menu.y, at: target.at }),
        paste: !viewOnly && edits.canPaste() ? () => runCanvasKey('paste') : undefined,
        selectAll: some ? selectAll : undefined,
        find: some ? () => setFinder({}) : undefined,
        fit: some ? fit : undefined,
        layout: pinned ? relayout : undefined,
      });
    }
    if (target.kind === 'selection') return selectionSections();
    if (target.kind === 'edge') {
      const target_ = diagram.edges.find((e) => e.id === target.id);
      if (!target_) return [];
      // The problem's own connection stays as it is: its settings only show it.
      if (target_.loc.file) return canvasMenuSections('edge', { settings: openSettings });
      return canvasMenuSections('edge', {
        settings: openSettings,
        editLabel: async () => {
          const label = await prompt({ title: 'Connection label', label: 'Label (empty for none)', defaultValue: target_.label ?? '', confirmLabel: 'Save' });
          if (label !== null) edits.relabel(target_.id, label);
          canvasRef.current?.focus({ preventScroll: true });
        },
        reverse: () => edits.reverse(target_.id),
        insertBetween: () => setAddAfter({ x: menu.x, y: menu.y, between: { id: target_.id, source: target_.source, target: target_.target } }),
        remove,
      });
    }
    const target_ = diagram.nodes.find((n) => n.id === target.id);
    if (!target_) return [];
    const own = !imported.has(target_.id);
    const plain = target_.kind === 'component' || target_.kind === 'text';
    const linkable = target_.kind === 'component' || target_.kind === 'system';
    const replicas = own && scalable(target_);
    return canvasMenuSections('node', {
      settings: openSettings,
      // What the problem itself declares can't be renamed or deleted here: those are left out rather than refusing.
      rename: own ? () => void rename(target_.id) : undefined,
      changeType: own && target_.kind === 'component' ? () => runCanvasKey('type') : undefined,
      addConnected: linkable ? () => addAfterNode(target_.id) : undefined,
      connectTo: linkable ? () => setFinder({ connectFrom: [target_.id] }) : undefined,
      addStep:
        flows && target_.kind === 'component' && diagram.useCases.some((u) => u.loc.file === undefined)
          ? () => {
              if (!flowsOpen) toggleFlows();
              setPick({ from: target_.id });
            }
          : undefined,
      copy: own && plain ? () => edits.copy([target_.id]) : undefined,
      duplicate: own && plain ? () => selectNew(edits.duplicate([target_.id], getNodes())) : undefined,
      moreReplicas: replicas ? () => onChange(stepReplicas(source, target_.id, 1)) : undefined,
      fewerReplicas: replicas && (target_.replicas ?? 1) > 1 ? () => onChange(stepReplicas(source, target_.id, -1)) : undefined,
      unpin: own && target_.position ? () => edits.unpin(target_.id) : undefined,
      remove: own ? remove : undefined,
    });
  };

  // Showing or hiding the rail glides the diagram to a new fit (unless the reader zoomed or panned): the docked rail
  // changes the canvas's width, the floating one (a narrow pane) covers its right side.
  const cover = railOpen && floating ? FLOATING_RAIL : 0;
  // Below the top bar's buttons, tools and folded legend, so no node of the fit sits under them.
  const barInset = useTopBarInset(canvasRef, `${nodes.length > 0}:${canOverlay}:${!!overlay}:${pinned}:${!!diagram.legend}`);
  // A phone's sheet takes half of the canvas at once: the diagram is fitted to what is left before it is drawn, not glided there.
  const railKey = `${paletteOpen}:${flowsOpen}:${railOpen}`;
  const { fitAll } = useFitOnChange(`${nodes.map((n) => n.id).join('|')}#${fitKey}`, {
    glide: phone ? '' : railKey,
    still: phone ? railKey : undefined,
    right: cover,
    inset: barInset ? { top: barInset } : undefined,
    added: lastAdded,
    edited: diagram,
  });
  const boxedEdgesOnly = useBoxedEdgesOnly();
  const relayout = useRelayoutFit(edits.resetLayout, !!layoutBusy, pinned, fitAll);
  const panTo = usePanTo(barInset);
  useKeepInView(current?.kind === 'node' ? current.id : undefined, railOpen);
  // A component just added keeps its settings closed (the palette stays for the next add), but where the Selection
  // tab is already showing, it shows them rather than "Nothing selected".
  const inspector = (showSettings || (selectionShown && !!current)) && current && (
    <Inspector
      key={current.id}
      diagram={diagram}
      node={node}
      edge={node ? undefined : edge}
      labels={!node && edge ? connectionLabels(diagram, edge) : undefined}
      capacity={node ? diagram.capacity?.find((c) => c.node === node.id) : undefined}
      importedFrom={node ? imported.get(node.id) : edge?.loc.file}
      problemCapacity={problemCapacity}
      docked
      typeRequest={typeRequest?.id === current.id ? typeRequest.n : undefined}
      onTypeDone={() => {
        setTypeRequest(null);
        canvasRef.current?.focus({ preventScroll: true });
      }}
      onEdit={(edit) => onChange(edit(source))}
      onDelete={node && imported.has(node.id) ? undefined : remove}
      onClose={closeSelection}
    />
  );

  // The same object while nothing in it changes, so the nodes (memo) don't all render again on every pan and glide.
  const finishNameRef = useRef(finishName);
  useLayoutEffect(() => {
    finishNameRef.current = finishName;
  });
  const nodeActions = useMemo<NodeActions | null>(
    () => (viewOnly ? null : { editing, fresh: !!editing && editing === freshName, onName: (id, name) => finishNameRef.current(id, name), onAddAfter: (id, at) => setAddAfter({ from: id, ...at }) }),
    [editing, freshName, viewOnly],
  );

  return (
    // Ctrl/Cmd+Z in Code mode too: the view-only diagram edits nothing, but undoes and redoes the code it shows.
    <FlowsView phone={phone} view={flowsPanel} onToggle={flows ? toggleFlows : undefined} onUndo={undo} onRedo={redo}>
      <PaletteDock
        open={railOpen}
        tab={railTab}
        onTab={showTab}
        selection={
          selectionShown
            ? inspector ||
              (count > 1 ? (
                <SelectionMany label={manyLabel} sections={selectionSections()} onClose={() => setSelectionTab(false)} />
              ) : (
                <SelectionEmpty onClose={() => setSelectionTab(false)} />
              ))
            : undefined
        }
        // On a phone the menu hint goes at the top of the sheet: over the canvas it would cover the component.
        selectionHint={phone && menuHint}
        phone={phone}
        focus={paletteFocus}
        onAdd={(tech) => add(tech, { from: chainFrom })}
        connectFrom={chainFrom ? (diagram.nodes.find((n) => n.id === chainFrom)?.name ?? chainFrom) : undefined}
        onClose={() => (phone ? setSheet(false) : setDocked(false))}
        onFloatingChange={setFloating}
      />
      <div
        ref={canvasRef}
        tabIndex={-1}
        data-canvas-focus
        className={`relative h-full min-w-0 flex-1 outline-hidden select-none [-webkit-touch-callout:none] [&_:is(input,textarea,[contenteditable])]:select-text ${viewOnly ? '' : 'pc-editable'}`}
        data-layout-busy={layoutBusy || undefined}
        onDragOver={(e) => {
          if (viewOnly || !e.dataTransfer.types.includes(TECH_DRAG_TYPE)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }}
        onDrop={(e) => {
          const tech = e.dataTransfer.getData(TECH_DRAG_TYPE);
          if (!tech || viewOnly) return;
          e.preventDefault();
          e.currentTarget.focus();
          add(tech, { drop: true });
        }}
        onKeyDown={(e) => {
          if (canvasEscape(e, canvasRef.current, count > 0 ? () => setSel(NONE) : undefined)) return;
          if ((e.key === 'Delete' || e.key === 'Backspace') && count > 0 && !viewOnly && !(e.target as Element).closest('input, textarea, select, [contenteditable]')) {
            e.preventDefault();
            remove();
            return;
          }
          const key = canvasKey(e);
          // Finding a node only looks; the other keys edit.
          // A key the canvas used stays here: React Flow, on the document, would count it pressed until its release,
          // which a field it opens (A's command bar) takes; Shift alone then wouldn't add to the selection.
          if (key && (!viewOnly || key === 'find' || key === 'menu') && runCanvasKey(key)) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
      >
        <NodeActionsContext.Provider value={nodeActions}>
        <ReactFlow
          nodes={shownNodes}
          edges={shownEdges}
          nodeTypes={nodeTypes}
          edgeTypes={EDGE_TYPES}
          // Dragging a node pins it where it is dropped (`pos x,y`); Auto-layout unpins them all.
          nodesDraggable={!viewOnly}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeDragStart={pinDrag.onNodeDragStart}
          onNodeDragStop={pinDrag.onNodeDragStop}
          nodesConnectable={!viewOnly}
          elementsSelectable
          // Dragging an end of a connection onto another node moves that end, in the text.
          edgesUpdatable={!viewOnly}
          onReconnect={(ed, c) => c.source && c.target && edits.reconnect(ed.id, c.source, c.target)}
          onReconnectStart={connectDrop.onReconnectStart}
          onReconnectEnd={connectDrop.onReconnectEnd}
          // A click with Shift or Cmd/Ctrl adds to the selection (React Flow's select changes); a plain one selects it alone.
          onNodeClick={(e, n) => !(e.shiftKey || e.metaKey || e.ctrlKey) && select({ kind: 'node', id: n.id })}
          onNodeDoubleClick={(_e, n) => !viewOnly && void rename(n.id)}
          onEdgeClick={(e, ed) => !(e.shiftKey || e.metaKey || e.ctrlKey) && select({ kind: 'edge', id: ed.id })}
          onPaneClick={() => setSelected(null)}
          // A connection drops anywhere on a node's body; one it can't take is refused, saying why.
          isValidConnection={connectDrop.isValidConnection}
          onConnectStart={connectDrop.onConnectStart}
          onConnect={connectDrop.onConnect}
          onConnectEnd={connectDrop.onConnectEnd}
          onNodeContextMenu={(e, n) => {
            e.preventDefault();
            // Its every item edits.
            if (viewOnly) return;
            openItemMenu(e.clientX, e.clientY, 'node', n.id, n.data?.name ?? n.id);
          }}
          onEdgeContextMenu={(e, ed) => {
            e.preventDefault();
            if (viewOnly) return;
            openItemMenu(e.clientX, e.clientY, 'edge', ed.id, edgeName(ed));
          }}
          onSelectionEnd={boxedEdgesOnly}
          onSelectionContextMenu={(e) => {
            e.preventDefault();
            if (!viewOnly) openMenu(e.clientX, e.clientY, { kind: 'selection' }, manyLabel);
          }}
          onPaneContextMenu={(e) => {
            e.preventDefault();
            openMenu(e.clientX, e.clientY, { kind: 'pane', at: screenToFlowPosition({ x: e.clientX, y: e.clientY }) }, 'Canvas');
          }}
          // Shift-click (or Cmd/Ctrl-click) adds to the selection; a box (Shift-drag) takes what it touches.
          multiSelectionKeyCode={MULTI_SELECT_KEYS}
          selectionMode={SelectionMode.Partial}
          deleteKeyCode={null}
          zoomOnDoubleClick={false}
          fitView
          fitViewOptions={FIT_VIEW_OPTIONS}
          minZoom={0.1}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={16} size={1} />
          <ConnectAtAnyZoom />
          {overlay && <FlowParticles flows={overlay.flows} nodes={overlay.nodes} />}
          <Controls showInteractive={false} showFitView={false}>
            <FitButton onFit={fitAll} />
            {!phone && <MiniMapButton shown={miniMap} onToggle={() => setMiniMap(!miniMap)} />}
          </Controls>
          {!phone && miniMap && <CanvasMiniMap />}
          <CanvasTopBar
            left={
              !viewOnly && (
                <>
                  {flows && <ViewSwitch flows={flowsOpen} onChange={(next) => next !== flowsOpen && toggleFlows()} />}
                  {/* Each shows its tab of the rail, or hides the rail when its tab is the one shown. */}
                  <PaletteToggle open={paletteOpen && railTab === 'components'} onToggle={() => (paletteOpen && railTab === 'components' ? togglePalette() : showTab('components'))} />
                </>
              )
            }
            hint={
              !viewOnly && !hintSeen && nodes.length >= 2 && edges.length === 0 ? (
                <ConnectHint onDismiss={dismissHint} />
              ) : (
                !phone && menuHint
              )
            }
            right={
              nodes.length > 0 &&
              (canOverlay || pinned || diagram.legend) && (
                <OverlayTools overlay={overlay} canOverlay={canOverlay} onToggleOverlay={toggleOverlay} pinned={pinned} onResetLayout={relayout} phone={phone} narrow legend={diagram.legend} />
              )
            }
          />
          {notice && (
            <Panel position="bottom-center" className="flex flex-col items-center gap-2">
              {notice && <CanvasNotice text={notice} onUndo={undo} />}
            </Panel>
          )}
        </ReactFlow>
        </NodeActionsContext.Provider>
        {nodes.length === 0 && <EmptyCanvas viewOnly={viewOnly} />}
        {addAfter && (
          <AddAfterPicker
            at={addAfter}
            title={addPickerTitle(addAfter, nameOf)}
            fromName={addAfter.from && nameOf(addAfter.from)}
            onAdd={(tech) => {
              setAddAfter(null);
              if (!addAfter.between) return add(tech, { from: addAfter.from, at: addAfter.at });
              const id = edits.insert(addAfter.between.id, tech);
              if (!id) return;
              setPending({ id, settings: false });
              setEditing(id);
              setLastAdded(id);
              setFreshName(id);
            }}
            onClose={closeAddAfter}
          />
        )}
        {menu && <CanvasMenu menu={menu} sections={menuSections()} onClose={closeMenu} />}
        {quick && (
          <QuickAdd
            types={diagram.types ?? []}
            actions={quickActions()}
            connectFrom={chainFrom ? (diagram.nodes.find((n) => n.id === chainFrom)?.name ?? chainFrom) : undefined}
            onAdd={(tech) => add(tech, { from: chainFrom })}
            onClose={closeQuick}
          />
        )}
        {finder && (
          <NodeFinder
            items={finderItemsOf(diagram, nodes, finder.connectFrom)}
            label={finder.connectFrom ? connectFinderLabel(finder.connectFrom, nameOf) : 'Find a component'}
            placeholder={finder.connectFrom ? 'Connect to…' : 'Find a component…'}
            onPick={pickFound}
            onClose={closeFinder}
          />
        )}
      </div>
    </FlowsView>
  );
}

export default function EditableCanvas(props: EditableCanvasProps) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}
