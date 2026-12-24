import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ReactFlowProvider } from 'reactflow';
import type { Edge, Node } from 'reactflow';
import 'reactflow/dist/style.css';
import { confirm, copyFallback } from '../../design/dialogs';
import { Group, Panel as SplitPanel, Separator, type Layout } from 'react-resizable-panels';
import {
  AlignLeft,
  ArrowLeft,
  AlertCircle,
  AlertTriangle,
  Info,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  Eye,
  FilePlus,
  LayoutGrid,
  Link,
  Link2,
  Code,
  LogIn,
  List,
  Play,
  Route,
  Upload,
  Network,
  ArchiveRestore,
  Import,
  RefreshCw,
  History,
  PanelLeft,
  Search,
} from 'lucide-react';
import { examples, parse, type Diagnostic, type DiagramScenario, type DiagramUseCase, type SourceLoc } from '../../dsl';
import { toFlowEdges } from '../../dsl/layout';
import { withEdgeStyles } from '../../dsl/toCanvas';
import { useAutoLayout } from '../Diagram/useDiagramLayout';
import { loadJson, saveJson } from '../../services/storage';
import { BOTTLENECK_FROM, criticalPathOf, type SimOverlay } from '../../sim/overlay';
import { FIRST_RUN_SOURCE, exampleFromSearch, withoutExample } from '../../playground/exampleLink';
import {
  BLANK_SOURCE,
  DOCS_KEY,
  addDoc,
  addFile,
  addFiles,
  cloudImports,
  currentDoc,
  fileNameOf,
  initialState,
  isBlank,
  openShared,
  removeDoc,
  renameFile,
  selectDoc,
  titleOf,
  updateCurrent,
  updateDoc,
  type DocumentState,
} from '../../playground/documents';
import { createDocStore } from '../../playground/docStore';
import { groupByEndpoint } from '../../playground/useCaseGroups';
import { filesResolver, importableFiles, teamFileOf, usedImports, type TeamFile } from '../../playground/imports';
import { LONG_LINK_MESSAGE, LONG_LINK_SHORTEN_MESSAGE, decodeShareLink, encodeShareHash, isLongLink, readShareLink, shareUrl, type PlaybackTarget } from '../../playground/share';
import { applyMerge, backupFileName, buildBackup, mergeSummary, planMerge, readBackup } from '../../playground/backup';
import { loadProgress, mergeProgress, saveProgress } from '../../practice/progress';
import { addConnection, addWhatIf, scaleTraffic } from '../../dsl/edit';
import { useCanvasEdits } from '../Diagram/useCanvasEdits';
import { newConnection } from '../Diagram/connect';
import { addComponent, addStarter, nameNode, namedElsewhere } from '../Diagram/addFlow';
import { useOverlayOn, withEdgeLoads } from '../Diagram/canvasShared';
import { EmptyCanvas } from '../Diagram/CanvasEditing';
import { isShortcutsKey } from '../Diagram/canvasEditState';
import ShortcutsDialog from './ShortcutsDialog';
import ModeSwitch from '../Diagram/ModeSwitch';
import CodeDrawer from '../Diagram/CodeDrawer';
import { useEditorMode } from '../Diagram/editorMode';
import { SystemActionsContext, type SystemActions } from '../Canvas/systemActions';
import { useSystemView, type Crumb } from './useSystemView';
import PaneLoading from '../PaneLoading';
import ViewTabs from '../Analysis/ViewTabs';
import { parseView, type View } from '../Analysis/view';
import { useSimulation, useWhatIfSimulation } from '../Analysis/useSimulation';
import WhatIfControl from '../WhatIf/WhatIfControl';
import { SavedWhatIfs, WhatIfImpact } from '../WhatIf/WhatIfResults';
import { isActive, liveChanges, liveOptions, NO_WHATIF, toggleFailed, whatIfLabel, type LiveWhatIf } from '../WhatIf/whatIf';
import { editorReviewInput } from '../../review/editor';
import CodeEditor, { type CodeEditorHandle } from './CodeEditor';
import Menu, { MenuItem } from './Menu';
import { downloadBlob, downloadText, renderPreviewPng } from './exportDiagram';
import { MAX_PREVIEW_BYTES, createShare, embedSnippet, embedUrl, fetchShare, shareIdFromSearch } from '../../services/shares';
import { ApiError } from '../../services/api';
import { FeaturesContext, showsUpgrade, useFeatures } from '../featureState';
import { billingEnabled } from '../../services/billing';
import PartnerButton from '../../partner/PartnerButton';
import { usePartnerShortcut } from '../../partner/shortcut';
import PartnerDock from '../../partner/PartnerDock';
import { useIsPhone } from '../../onboarding/layout';
import { useAccount } from '../../practice/useAccount';
import AccountMenu from '../../practice/AccountMenu';
import { track } from '../../services/metrics';
import { useEditorCounts } from './useEditorCounts';
import type { SystemSummary } from '../Canvas/systemSummary';
import Banner, { type BannerMessage } from './Banner';
import ExportMenu from './ExportMenu';
import { useZenMode } from './useZenMode';
import { useKeyboardViewport } from './useKeyboardViewport';
import { ZenButton, ZenCollapse, ZenStatus } from './Zen';
import EditorZone from './EditorZone';
import CloudSection, { CloudIcon } from './CloudStatus';
import FileSidebar, { type FileActions } from './FileSidebar';
import FilesRail from './FilesRail';
import { MOD_KEY } from './modKey';
import DiagramView, { type ImageRequest } from './DiagramView';
import QuickOpen from './QuickOpen';
import { addDocIn, brokenImports, docsInFolder, duplicateDoc, folderOf, moveDoc, removeFolder, renameFolder } from '../../playground/folders';
import { useCloudSync } from './useCloudSync';
import { useCloudFiles } from './useCloudFiles';
import { withCloudErrors } from '../../playground/cloudRefs';
import { noticeTime } from '../Diagram/canvasShared';
import type { VersionInfo } from '../../playground/versions';
import type { VersionMode } from './VersionViewer';
import { eyebrow, iconButton, outlineButton, primaryButton, subBar, toolButton } from './ui';
import Select from '../../design/Select';
import HelpMenu from '../../onboarding/HelpMenu';
import Header from '../../design/Header';
import { markSeen, startMode, type StartMode } from '../../onboarding/seen';
import type { CoverBand } from '../../onboarding/Tour';
import { UseCasePlayback } from '../UseCases/UseCasePlayback';
import { useFeedbackDiagram } from '../../feedback/diagram';
import { loadHints } from './loadHints';

// Panes that are not visible at start load on first use.
const HldView = lazy(() => import('../Hld/HldView'));
const ResultsPanel = lazy(() => import('../Analysis/ResultsPanel'));
const ReviewPanel = lazy(() => import('../../review/ReviewPanel'));
const FixPlanPanel = lazy(() => import('../../fixplan/FixPlanPanel'));
const PartnerPanel = lazy(() => import('../../partner/PartnerPanel'));
const ExamplesGallery = lazy(() => import('./ExamplesGallery'));
const ShortLinksDialog = lazy(() => import('./ShortLinksDialog'));
const ImportDialog = lazy(() => import('./ImportDialog'));
const VersionsDialog = lazy(() => import('./VersionsDialog'));
const ShareLinkDialog = lazy(() => import('./ShareLinkDialog'));
const VersionViewer = lazy(() => import('./VersionViewer'));
// First-run help costs nothing until it is shown.
const EditorTour = lazy(() => import('../../onboarding/EditorTour'));
const TourHint = lazy(() => import('../../onboarding/TourHint'));
const StarterCard = lazy(() => import('../../onboarding/StarterCard'));

const noop = () => {};

/**
 * A collapsed system box carries its team design's load: its busiest node's
 * utilisation (the stub's, for a stub), so the edges into it take that colour
 * and the box is ringed as a bottleneck from 70% or once saturated.
 */
function withSystemBoxes(overlay: SimOverlay, summaries: ReadonlyMap<string, SystemSummary>): SimOverlay {
  const nodes = { ...overlay.nodes };
  for (const [id, s] of summaries) {
    if (nodes[id] || s.status === 'unsimulated' || s.status === 'idle') continue;
    const saturated = s.utilization >= 1;
    nodes[id] = { utilization: s.utilization, saturated, ...(saturated || s.utilization >= BOTTLENECK_FROM ? { bottleneck: true } : {}) };
  }
  return { ...overlay, nodes };
}
const LEGACY_SOURCE_KEY = 'proschi.playground.source';
/** The splitter's position between the code and diagram panes. */
const SPLIT_KEY = 'proschi.playground.split';
const PARSE_DELAY_MS = 150;
/** How long the cursor rests before the canvas marks what its line declares. */
const CURSOR_DELAY_MS = 120;
const NO_IDS: string[] = [];
/** Whether the diagrams sidebar is pinned open, on wider screens; until it is set, from this width on. */
const FILES_KEY = 'proschi.playground.files';
const FILES_PINNED_FROM = 1440;
/** Below this width the pinned diagrams list folds to its rail: beside the canvas's panel it would leave the diagram too little room. */
const FILES_FOLD_BELOW = 1100;

/** Whether the window is narrower than FILES_FOLD_BELOW, followed as it resizes. */
function useCramped(): boolean {
  const query = `(max-width: ${FILES_FOLD_BELOW - 1}px)`;
  const [cramped, setCramped] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const list = window.matchMedia(query);
    const onChange = () => setCramped(list.matches);
    list.addEventListener('change', onChange);
    return () => list.removeEventListener('change', onChange);
  }, [query]);
  return cramped;
}
/** "Overlay: load", on unless this viewer turned it off (false). */
const OVERLAY_KEY = 'proschi.playground.overlay';

function loadInitialState(): DocumentState {
  // A share link wins over `?example=`: once an example is edited, the address bar holds the edits.
  const link = decodeShareLink(window.location.hash);
  const example = link ? undefined : exampleFromSearch(window.location.search)?.example;
  return initialState({
    stored: loadJson<unknown>(DOCS_KEY, null),
    legacySource: loadJson<unknown>(LEGACY_SOURCE_KEY, null),
    sharedSource: link?.source ?? example?.source ?? null,
    sharedImports: link?.imports,
    fallbackSource: FIRST_RUN_SOURCE,
  });
}

/** Whether the page opened on a shared diagram or an example link (`?example=<id>`), which should be seen first. */
function isDeepLink(): boolean {
  return (
    readShareLink(window.location.hash) !== null ||
    exampleFromSearch(window.location.search) !== null ||
    new URLSearchParams(window.location.search).has('s')
  );
}

/** Whether this browser has saved diagrams from an earlier visit. */
function isReturning(): boolean {
  return loadJson<unknown>(DOCS_KEY, null) !== null || loadJson<unknown>(LEGACY_SOURCE_KEY, null) !== null;
}

/** The view a link asks for with `?view=` (old names such as `tests` included), else the diagram. */
function initialView(): View {
  return parseView(new URLSearchParams(window.location.search).get('view')) ?? 'diagram';
}

/** The tour on a first visit; only a hint over a shared diagram or example link. */
function initialTourMode(): StartMode {
  return startMode('editor', { deepLink: isDeepLink(), returning: isReturning() });
}

const EDITOR_CONTEXT = { kind: 'editor' } as const;

/** The pane a phone in Code mode opens on: the code on a first visit, where it all starts; the diagram for a link or a returning visitor. */
function initialMobilePane(): 'code' | 'diagram' {
  return !isDeepLink() && !isReturning() ? 'code' : 'diagram';
}

export default function Playground() {
  // An external store, so cloud sync can merge into the latest diagrams (src/playground/docStore.ts).
  const [docStore] = useState(() => createDocStore(loadInitialState()));
  /** Short links and cloud sources, signed in on a build with accounts; `off` elsewhere. */
  const account = useAccount(noop);
  /** Code or Visual (components/Diagram/editorMode.ts): the code pane beside a view-only diagram, or the canvas alone. */
  const [mode] = useEditorMode();
  const countEdit = useEditorCounts(account.state.status, mode);
  const docState = useSyncExternalStore(docStore.subscribe, docStore.get);
  const setDocState = docStore.set;
  const current = currentDoc(docState);
  /**
   * The `cloud:` files a share link bundled, for the diagram it opened. They are never
   * saved with it (storedImports): only used, while open, where a version cannot be fetched.
   */
  const [linkCloud, setLinkCloud] = useState(() => ({ docId: docStore.get().currentId, files: cloudImports(decodeShareLink(window.location.hash)?.imports) }));
  const linkCloudFiles = linkCloud.docId === current.id ? linkCloud.files : {};
  const source = current.source;
  useFeedbackDiagram(source);
  const rootPath = fileNameOf(current);
  const setSource = useCallback((next: string) => setDocState((s) => updateCurrent(s, next)), [setDocState]);
  /** The reader's own edit in the code pane (not a value set from outside, which the editor echoes back). */
  const typeSource = (next: string) => {
    if (next !== source) countEdit();
    setSource(next);
  };
  /** Applies a canvas edit to the current document's text. */
  const editSource = useCallback(
    (edit: (source: string) => string) => {
      countEdit();
      setDocState((s) => updateCurrent(s, edit(currentDoc(s).source)));
    },
    [countEdit, setDocState],
  );

  // A link may point at a use case step; open straight into playback there.
  const [linkPlayback] = useState(() => decodeShareLink(window.location.hash)?.playback);
  const [parsedSource, setParsedSource] = useState(source);
  const [selectedUseCaseId, setSelectedUseCaseId] = useState<string | undefined>(linkPlayback?.useCase);
  const [selectedScenarioId, setSelectedScenarioId] = useState<string | undefined>(linkPlayback?.scenario);
  const [playing, setPlaying] = useState(!!linkPlayback);
  const [initialStep, setInitialStep] = useState(linkPlayback ? linkPlayback.step - 1 : undefined);
  const [playStep, setPlayStep] = useState(0);
  const [showExamples, setShowExamples] = useState(false);
  /**
   * The diagrams sidebar on wider screens: pinned beside the code (remembered; by default from 1440px),
   * else a rail that opens it over the panes ("peek"). Phones open it as a drawer instead.
   */
  const [filesPinned, setFilesPinned] = useState(() => loadJson<boolean | null>(FILES_KEY, null) ?? window.innerWidth >= FILES_PINNED_FROM);
  const [filesPeek, setFilesPeek] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const closeShortcuts = useCallback(() => setShowShortcuts(false), []);
  const [showShortLinks, setShowShortLinks] = useState(false);
  /** The short link made for a document and its imports, so asking again reuses it. */
  const shortLinkRef = useRef<{ key: string; id: string; url: string } | null>(null);
  const [shortening, setShortening] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  const [showShareLink, setShowShareLink] = useState(false);
  /** A saved version open read-only, or two compared, over the editor. */
  const [versionView, setVersionView] = useState<{ mode: VersionMode; versions: VersionInfo[] } | null>(null);
  /** The code and diagram panes' sizes, as last set with the splitter. */
  const [splitLayout] = useState(() => loadJson<Layout | undefined>(SPLIT_KEY, undefined));
  /** Bumped when the splitter is let go, so the diagram re-fits its new width. */
  const [splitMoves, setSplitMoves] = useState(0);
  const visual = mode === 'visual';
  // Phones show one pane at a time: in Code mode the code, with a peek at the diagram (not remembered); in Visual the canvas.
  const [mobilePane, setMobilePane] = useState<'code' | 'diagram'>(initialMobilePane);
  const phonePane = visual ? 'diagram' : mobilePane;
  /** Visual mode's View code: open, and the declaration to select in it. */
  const [codeView, setCodeView] = useState<{ at: (SourceLoc & { n: number }) | null } | null>(null);
  const viewCode = (loc?: SourceLoc) => setCodeView((v) => ({ at: loc ? { ...loc, n: (v?.at?.n ?? 0) + 1 } : null }));
  const closeCodeView = useCallback(() => setCodeView(null), []);
  const [view, setView] = useState<View>(initialView);
  /** Whether the diagram pane shows the Flows view (DiagramView.tsx), which names and picks the scenarios itself. */
  const [flowsShown, setFlowsShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const [tour, setTour] = useState<StartMode>(initialTourMode);
  /** Bumped by Help → Take the tour, so a replay starts at the first step. */
  const [tourRun, setTourRun] = useState(0);
  /** The screen band a phone tour card covers; the canvas fits the diagram around it. */
  const [tourCover, setTourCover] = useState<CoverBand | null>(null);
  const editorRef = useRef<CodeEditorHandle>(null);
  const teamEditorRef = useRef<CodeEditorHandle>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);
  const zen = useZenMode();
  const keyboard = useKeyboardViewport();

  // Re-parse and save shortly after typing stops.
  useEffect(() => {
    const timer = setTimeout(() => {
      setParsedSource(source);
      saveJson(DOCS_KEY, docState);
    }, PARSE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [source, docState]);

  // Imports resolve against the other diagrams saved in this browser. Comparing them
  // by value keeps typing in the current diagram from re-parsing before the debounce.
  // `cloud:` sources are versions in the signed-in account, fetched before the parse (V6).
  const accountStatus = account.state.status;
  const cloudRefs = useCloudFiles(parsedSource, rootPath, { ...current.imports, ...linkCloudFiles }, accountStatus === 'loading' ? null : accountStatus === 'signed-in');
  const importableKey = JSON.stringify({ ...importableFiles(docState.docs, current), ...linkCloudFiles, ...cloudRefs.files });
  const cloudErrorsKey = JSON.stringify(cloudRefs.errors);
  const parsed = useMemo(
    () =>
      parse(parsedSource, {
        path: rootPath,
        resolve: withCloudErrors(filesResolver(JSON.parse(importableKey), rootPath), JSON.parse(cloudErrorsKey), cloudRefs.loading),
      }),
    [parsedSource, rootPath, importableKey, cloudErrorsKey, cloudRefs.loading],
  );
  const { diagram, diagnostics } = parsed;
  const baseSimulation = useSimulation(diagram);
  /** The live what-if (components/WhatIf): view state of this document, which the text never sees until saved. */
  const [whatIfState, setWhatIfState] = useState<{ doc: string; whatIf: LiveWhatIf }>({ doc: current.id, whatIf: NO_WHATIF });
  const whatIf = whatIfState.doc === current.id ? whatIfState.whatIf : NO_WHATIF;
  const setWhatIf = useCallback((next: LiveWhatIf) => setWhatIfState({ doc: current.id, whatIf: next }), [current.id]);
  /** The tour's traffic step: only the multiplier. */
  const setTraffic = useCallback((multiplier: number) => setWhatIf({ ...NO_WHATIF, multiplier }), [setWhatIf]);
  const whatIfOptions = useMemo(() => liveOptions(diagram, whatIf), [diagram, whatIf]);
  /** The analysis the canvas and Results show: the design as written, or under the what-if. */
  const simulation = useWhatIfSimulation(diagram, baseSimulation, whatIfOptions);
  /** The busiest component past its capacity, by name: what broke first, for the tour. */
  const overloaded = useMemo(() => {
    const worst = simulation.analysis.nodes.filter((n) => n.saturated).sort((a, b) => b.utilization - a.utilization)[0];
    return worst && (diagram.nodes.find((n) => n.id === worst.id)?.name ?? worst.id);
  }, [simulation.analysis, diagram]);
  /** What the canvas shows of the document's systems: collapsed, expanded in place, or navigated into. */
  const systems = useSystemView(current.id, diagram, simulation.analysis, simulation.results);
  const { shown } = systems;
  /** Navigated into a system: its team file, which the code pane shows instead of the document. */
  const team = useMemo(() => (systems.focusFile ? teamFileOf(docState.docs, current, systems.focusFile, cloudRefs.files) : undefined), [systems.focusFile, docState.docs, current, cloudRefs.files]);
  const teamDiagnostics = useMemo(() => (team ? diagnostics.filter((d) => d.file === team.path) : []), [team, diagnostics]);
  const editTeam = (next: string) => {
    if (team?.docId) setDocState((s) => updateDoc(s, team.docId!, next));
  };
  const imports = useMemo(() => usedImports(parsed, JSON.parse(importableKey), rootPath), [parsed, importableKey, rootPath]);
  const importsKey = JSON.stringify(imports);
  const rootDiagnostics = useMemo(() => diagnostics.filter((d) => d.file === undefined), [diagnostics]);
  /** Nodes declared in imported files or team designs (id → file); canvas edits leave them alone. */
  const importedNodes = useMemo(() => new Map(shown.nodes.flatMap((n) => (n.loc.file ? [[n.id, n.loc.file] as const] : []))), [shown]);
  // Each notice counted, so the same text said again (a delete undone and done again) shows its full time too.
  const [said, setSaid] = useState<{ text: string; n: number } | null>(null);
  const notice = said?.text ?? null;
  const setNotice = useCallback((text: string | null) => setSaid((s) => (text === null ? null : { text, n: (s?.n ?? 0) + 1 })), []);
  // A link that could not be opened says so; the banner also carries long-link and backup messages.
  const [banner, setBanner] = useState<BannerMessage | null>(() => {
    const link = readShareLink(window.location.hash);
    if (link && 'error' in link) return { message: link.error, tone: 'warning' };
    const example = link ? null : exampleFromSearch(window.location.search);
    return example && !example.example ? { message: `There is no example called “${example.id}”; Examples in the top bar lists them all.`, tone: 'warning' } : null;
  });
  const cloud = useCloudSync(docStore, (titles) =>
    setBanner({
      message: `Changed on another device as well, so both versions are kept: yours is now ${titles.map((t) => `"${t}"`).join(', ')}.`,
      tone: 'warning',
    }),
  );
  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setNotice(null), noticeTime(said.text));
    return () => clearTimeout(timer);
  }, [said, setNotice]);
  const nodeIds = useMemo(() => diagram.nodes.map((n) => n.id), [diagram]);
  // Use cases play on what the canvas shows, so navigated into a team design they are that team's.
  const useCase = shown.useCases.find((u) => u.id === selectedUseCaseId) ?? shown.useCases[0];
  /** From the top bar's picker or the Flows builder, which show the same use case. */
  const chooseUseCase = (id: string) => {
    setSelectedUseCaseId(id);
    setSelectedScenarioId(undefined);
    setInitialStep(undefined);
  };
  const scenario = useCase?.scenarios.find((s) => s.id === selectedScenarioId) ?? useCase?.scenarios[0];
  const hasScenarios = (useCase?.scenarios.length ?? 0) > 1;
  const playback: PlaybackTarget | undefined =
    playing && useCase ? { useCase: useCase.id, ...(hasScenarios && scenario ? { scenario: scenario.id } : {}), step: playStep + 1 } : undefined;
  const playbackKey = playback ? `${playback.useCase}/${playback.scenario ?? ''}#${playback.step}` : '';
  const useCaseOptions = useMemo(
    () =>
      groupByEndpoint(shown.useCases).flatMap((group) =>
        group.useCases.map((u) => ({
          value: u.id,
          label: u.name,
          group: group.label || undefined,
          description: u.scenarios.length > 1 ? `${u.scenarios.length} scenarios` : undefined,
        })),
      ),
    [shown],
  );
  // The player restarts when this changes, so each scenario starts at its first step.
  const playedUseCase = useMemo(
    () => (useCase && scenario ? { id: `${useCase.id}/${scenario.id}`, name: useCase.name, steps: scenario.steps, condition: scenario.condition } : undefined),
    [useCase, scenario],
  );

  // A short link (/s/<id>) sends people here with ?s=<id>: open its diagram, then drop the parameter.
  useEffect(() => {
    const id = shareIdFromSearch(window.location.search);
    if (!id) return;
    let cancelled = false;
    const dropParam = (hash: string) => {
      const params = new URLSearchParams(window.location.search);
      params.delete('s');
      const query = params.toString();
      window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}${hash}`);
    };
    fetchShare(id).then(
      (share) => {
        if (cancelled) return;
        openDoc((s) => openShared(s, share.source, share.imports));
        setLinkCloud({ docId: docStore.get().currentId, files: cloudImports(share.imports) });
        dropParam(encodeShareHash(share.source, undefined, share.imports));
      },
      (error: unknown) => {
        if (cancelled) return;
        const gone = error instanceof ApiError && error.status === 404;
        setBanner({ message: gone ? 'This short link no longer exists: its owner deleted it.' : 'Could not open the short link; try again in a moment.', tone: 'warning' });
        if (gone) dropParam(window.location.hash);
      },
    );
    return () => {
      cancelled = true;
    };
    // Once, on load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // An example link has done its job once the example is open: the address bar becomes a share link like any other.
  useEffect(() => {
    const { pathname, search, hash } = window.location;
    if (exampleFromSearch(search) !== null) window.history.replaceState(null, '', `${pathname}${withoutExample(search)}${hash}`);
  }, []);

  // Keep the address bar a shareable link to the diagram, and to the current step while playing.
  const addressUpdate = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    addressUpdate.current = setTimeout(() => {
      window.history.replaceState(null, '', encodeShareHash(source, playback, imports));
    }, PARSE_DELAY_MS);
    return () => clearTimeout(addressUpdate.current);
    // playbackKey and importsKey capture playback and imports by value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, playbackKey, importsKey]);

  // Another `#code=` link opened in this tab (pasted into the address bar): it opens as it would on a fresh load.
  useEffect(() => {
    const onHashChange = (event: HashChangeEvent) => {
      // From the event: a pending update may have rewritten the address before it was dispatched.
      const link = readShareLink(new URL(event.newURL).hash);
      if (!link) return;
      // The pending update would write the diagram open before back over the link.
      clearTimeout(addressUpdate.current);
      if ('error' in link) return setBanner({ message: link.error, tone: 'warning' });
      if (link.source === currentDoc(docStore.get()).source && !link.playback) return;
      openDoc((s) => openShared(s, link.source, link.imports));
      setLinkCloud({ docId: docStore.get().currentId, files: cloudImports(link.imports) });
      if (link.playback) {
        setSelectedUseCaseId(link.playback.useCase);
        setSelectedScenarioId(link.playback.scenario);
        setInitialStep(link.playback.step - 1);
        setPlaying(true);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
    // openDoc only calls state setters, which are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [nodes, setNodes] = useState<Node[]>([]);
  /** "Overlay: load": the analysis drawn on the diagram, for documents with a traffic block; on until turned off. */
  const [overlayOn, flipOverlay] = useOverlayOn(OVERLAY_KEY);
  const toggleOverlay = () => {
    flipOverlay();
    // Turning it on is a look at the simulation; being on by default is not.
    if (!overlayOn) track('simulation_run', { once: 'session' });
  };
  const canOverlay = (shown.traffic?.length ?? 0) > 0;
  const { overlayOf, summaries } = systems;
  const overlay = useMemo(() => {
    if (!overlayOn || !canOverlay) return undefined;
    const base = withSystemBoxes(overlayOf(), summaries);
    // The p99 path of the use case picked for playback, else of the busiest one.
    if (selectedUseCaseId === undefined) return base;
    const critical = criticalPathOf(shown, systems.analysis, selectedUseCaseId) ?? base.critical;
    return { ...base, critical };
  }, [overlayOn, canOverlay, overlayOf, summaries, selectedUseCaseId, shown, systems.analysis]);
  /** Right-click → Simulate down: the node down (or up again) in the live what-if, with the overlay on to show it. */
  const simulateDown = (id: string) => {
    setWhatIf(toggleFailed(whatIf, id));
    if (!overlayOn) toggleOverlay();
  };
  /** Previews a saved what-if (Pro) on the canvas; none goes back to the design as written. */
  const previewWhatIf = (name: string | undefined) => {
    setWhatIf(name === undefined ? NO_WHATIF : { ...NO_WHATIF, saved: name });
    if (name === undefined) return;
    if (!overlayOn) toggleOverlay();
    setView('diagram');
    setMobilePane('diagram');
  };
  const saveWhatIf = () => {
    if (!isActive(whatIf) || whatIf.saved !== undefined) return;
    const name = whatIfLabel(diagram, whatIf);
    const changes = liveChanges(diagram, whatIf);
    editSource((s) => addWhatIf(s, name, changes).source);
    setNotice(`Saved as what-if "${addWhatIf(source, name, changes).name}" at the end of the code.`);
  };
  /** Multiplies the traffic block's rates by the slider's, which then goes back to ×1. */
  const writeTraffic = () => {
    const factor = whatIf.multiplier;
    if (factor === 1) return;
    editSource((s) => scaleTraffic(s, factor));
    setWhatIf({ multiplier: 1, failed: whatIf.failed });
    setNotice(`Traffic multiplied by ${Number(factor.toFixed(2))} in the code.`);
  };
  /** With the overlay on, `62% · $400/mo` after each node line in the code too. */
  const codeHints = useMemo(() => (overlay ? loadHints(diagram, simulation.analysis) : undefined), [overlay, diagram, simulation.analysis]);
  const shownNodes = useMemo(
    () =>
      nodes.map((n) => {
        const load = overlay?.nodes[n.id];
        const system = summaries.get(n.id);
        return load || system ? { ...n, data: { ...n.data, ...(load ? { overlay: load } : {}), ...(system ? { system } : {}) } } : n;
      }),
    [nodes, overlay, summaries],
  );
  const systemActions = useMemo<SystemActions>(() => ({ open: systems.open, toggle: systems.toggle }), [systems.open, systems.toggle]);
  const [edges, setEdges] = useState<Edge[]>([]);
  /** The edges with what they carry while the overlay is on (not while a use case plays over them). */
  const shownEdges = useMemo(() => withEdgeLoads(edges, playing ? undefined : overlay), [edges, overlay, playing]);
  /** A node picked in Results, to select and zoom to on the canvas; `n` makes picking it again count. */
  const [focusRequest, setFocusRequest] = useState<{ id: string; n: number } | null>(null);
  const focusOnCanvas = (id: string) => {
    setFocusRequest((r) => ({ id, n: (r?.n ?? 0) + 1 }));
    setView('diagram');
    setMobilePane('diagram');
  };
  // Done with once the canvas is left: coming back to it later does not zoom to the node again.
  useEffect(() => {
    if (view !== 'diagram') setFocusRequest(null);
  }, [view]);

  // Usage counts: the first look at the simulation's numbers (the Results or
  // HLD tab, or the load overlay) and at the tests (Results), once per session each.
  useEffect(() => {
    if (view === 'results' || view === 'hld') track('simulation_run', { once: 'session' });
    if (view === 'results') track('test_run', { once: 'session', key: 'test_run:editor' });
  }, [view, overlayOn, canOverlay]);

  /**
   * The canvas selection each text had, so an undo or redo selects again what was selected at that point (Undo of a
   * duplicate: the originals), rather than nothing. Saved as the user leaves each text; kept for the last 100.
   */
  const selectionAt = useRef(new Map<string, ReadonlySet<string>>());
  /** Set by an undo or redo (from the canvas or the code): the text it returned to and the selection that text had. */
  const pendingRestore = useRef<{ text: string; ids: ReadonlySet<string>; until: number } | null>(null);
  const sourceRef = useRef(source);
  sourceRef.current = source;
  /** What an undo or redo to `source` brings back, if anything. */
  const restoring = (): ReadonlySet<string> | undefined => {
    const pending = pendingRestore.current;
    // Its layout normally lands in a moment; one that failed must not bring an old selection back on a later re-layout.
    return pending && pending.text === sourceRef.current && performance.now() < pending.until ? pending.ids : undefined;
  };
  const selectedIn = (items: readonly { id: string; selected?: boolean }[]) => new Set(items.filter((item) => item.selected).map((item) => item.id));
  /** The code editor's change: an undo or redo restores the selection its text had. */
  const onSourceChange = (next: string, history: boolean) => {
    // A notice is about the edit before ("Deleted …; ⌘+Z undoes."): an undo or redo, from the canvas or the code, makes it stale.
    if (history) setNotice(null);
    const ids = history ? selectionAt.current.get(next) : undefined;
    pendingRestore.current = ids ? { text: next, ids, until: performance.now() + 15_000 } : null;
    typeSource(next);
  };

  // Edges are local state so selection works; keep it across re-parses.
  useEffect(() => {
    setEdges((previous) => {
      const selected = restoring() ?? selectedIn(previous);
      return withEdgeStyles(shown, toFlowEdges(shown)).map((e) => (selected.has(e.id) ? { ...e, selected: true } : e));
    });
  }, [shown]);

  // Keep what the user had selected across re-layouts, and the size React Flow measured: a node
  // without one is hidden until measured again, and a re-measure can be lost while the layout glides.
  const showLaidOut = useCallback((laidOut: Node[]) => {
    const restored = restoring();
    pendingRestore.current = null;
    setNodes((previous) => {
      const before = new Map(previous.map((n) => [n.id, n]));
      const selected = restored ?? selectedIn(previous);
      return laidOut.map((n) => {
        const p = before.get(n.id);
        const pick = selected.has(n.id) ? { selected: true } : {};
        if (!p) return { ...n, ...pick };
        const measured = p.type === n.type && p.width && p.height ? { width: p.width, height: p.height } : {};
        return pick.selected || measured.width ? { ...n, ...measured, ...pick } : n;
      });
    });
  }, []);
  const { settled: layoutSettled, busy: layoutBusy } = useAutoLayout(shown, showLaidOut, { overlay: canOverlay });
  // When the text changes, the selection the user had is the one of the text they left (selectionAt). The canvas
  // still shows it then: the new text's layout comes later.
  const canvasSelection = useRef<readonly string[]>([]);
  canvasSelection.current = [...nodes, ...edges].filter((item) => item.selected).map((item) => item.id);
  // Switched to Code with a selection on the canvas: the code shows it as a selection made in Code mode does (its
  // text selected, or the lines shaded), and the mark of where the code's cursor was goes, so the panes agree. Then
  // the code takes the keys, Code mode being for typing (not on a touch screen, where that opens the keyboard).
  const wasVisual = useRef(visual);
  const linkSelectionRef = useRef<(ids: string[]) => void>(() => {});
  const focusCodeRef = useRef<() => void>(() => {});
  /** What the code's cursor sits on (linkedIds), for the switch to Visual. */
  const cursorIdsRef = useRef<readonly string[]>([]);
  useEffect(() => {
    const switched = wasVisual.current && !visual;
    // Switched to Visual: what the code's cursor sat on becomes the selection, as the selection becomes the cursor the
    // other way; unless it is selected already (one of several, whose shaded lines the cursor went to).
    if (!wasVisual.current && visual) {
      const at = new Set(cursorIdsRef.current);
      if (at.size > 0 && ![...at].every((id) => canvasSelection.current.includes(id))) {
        setNodes((current) => (current.some((n) => at.has(n.id)) ? current.map((n) => (at.has(n.id) === !!n.selected ? n : { ...n, selected: at.has(n.id) })) : current));
        setEdges((current) => (current.some((e) => at.has(e.id)) ? current.map((e) => (at.has(e.id) === !!e.selected ? e : { ...e, selected: at.has(e.id) })) : current));
      }
    }
    wasVisual.current = visual;
    const ids = [...canvasSelection.current];
    if (!switched) return;
    const frame = requestAnimationFrame(() => {
      if (ids.length > 0) linkSelectionRef.current(ids);
      // Unless the keys are somewhere else meanwhile (a dialog the shortcut was pressed in).
      const active = document.activeElement;
      const free = !active || active === document.body || !!active.closest('[data-mode-switch], [data-canvas-focus]');
      if (free && !window.matchMedia('(pointer: coarse)').matches) focusCodeRef.current();
    });
    return () => cancelAnimationFrame(frame);
  }, [visual]);
  const leftText = useRef(source);
  useEffect(() => {
    const saved = selectionAt.current;
    saved.delete(leftText.current);
    saved.set(leftText.current, new Set(canvasSelection.current));
    if (saved.size > 100) saved.delete(saved.keys().next().value!);
    leftText.current = source;
  }, [source]);

  const stopPlaying = () => {
    setPlaying(false);
    setInitialStep(undefined);
  };

  const openDoc = (update: (s: DocumentState) => DocumentState) => {
    setDocState(update);
    stopPlaying();
    setSelectedUseCaseId(undefined);
    setSelectedScenarioId(undefined);
  };

  const deleteDoc = async (id: string, title: string) => {
    if (await confirm({ title: `Delete "${title}"?`, body: 'This cannot be undone.', confirmLabel: 'Delete', tone: 'danger' })) openDoc((s) => removeDoc(s, id));
  };

  const pinFiles = (pinned: boolean) => {
    setFilesPinned(pinned);
    setFilesPeek(false);
    saveJson(FILES_KEY, pinned);
  };
  const toggleFiles = () => {
    if (!window.matchMedia('(min-width: 768px)').matches) return setDrawer((d) => !d);
    if (filesDocked) pinFiles(false);
    // While the Design partner is open or the window is narrow the sidebar stays folded, so the diagram keeps its width.
    else if (partnerOpen || cramped) setFilesPeek((p) => !p);
    else pinFiles(true);
  };

  /** Moves or renames files, then warns about the diagrams whose imports stopped finding a file. */
  const changeFiles = (update: (s: DocumentState) => DocumentState) => {
    const before = docStore.get();
    const after = update(before);
    if (after === before) return;
    setDocState(after);
    const broken = brokenImports(before.docs, after.docs);
    if (broken.length === 0) return;
    const names = broken.slice(0, 3).map((d) => `"${titleOf(d.source)}"`).join(', ');
    setBanner({ tone: 'warning', message: `${names}${broken.length > 3 ? ` and ${broken.length - 3} more` : ''} ${broken.length === 1 ? 'has an import that no longer finds its file' : 'have imports that no longer find their files'}; update the import lines.` });
  };

  // Ctrl/Cmd+P: go to a diagram (instead of printing the page); `?` outside fields: the shortcuts; Escape closes the phone drawer.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDrawer(false);
        setFilesPeek(false);
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setQuickOpen(true);
      }
      if (isShortcutsKey(e)) {
        e.preventDefault();
        setShowShortcuts(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const fileActions: FileActions = {
    open: (id) => {
      if (id !== docState.currentId) openDoc((s) => selectDoc(s, id));
      setDrawer(false);
      setFilesPeek(false);
    },
    create: (folder) => {
      openDoc((s) => addDocIn(s, BLANK_SOURCE, folder));
      setDrawer(false);
      setFilesPeek(false);
      // Once it is drawn, its keys are the new diagram's: the canvas (or the code, in Code mode), not the button or
      // menu that made it, unless they went to a field or a dialog meanwhile.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const active = document.activeElement;
          if (active && active !== document.body && active.closest('input, textarea, [contenteditable], [role="dialog"]')) return;
          if (!visual && !window.matchMedia('(pointer: coarse)').matches) return focusCodeRef.current();
          [...document.querySelectorAll<HTMLElement>('[data-canvas-focus]')].find((el) => el.getClientRects().length > 0 && !el.closest('[inert]'))?.focus({ preventScroll: true });
        }),
      );
    },
    renameFile: (id, base) =>
      changeFiles((s) => {
        const doc = s.docs.find((d) => d.id === id);
        if (!doc) return s;
        const folder = folderOf(fileNameOf(doc));
        const clean = base.replace(/\//g, '-');
        return renameFile(s, id, folder ? `${folder}/${clean}` : clean);
      }),
    move: (id, folder) => changeFiles((s) => moveDoc(s, id, folder)),
    duplicate: (id) => openDoc((s) => duplicateDoc(s, id)),
    remove: (id) => {
      const doc = docStore.get().docs.find((d) => d.id === id);
      if (doc) deleteDoc(id, titleOf(doc.source));
    },
    renameFolder: (from, to) => changeFiles((s) => renameFolder(s, from, to)),
    removeFolder: async (folder) => {
      const n = docsInFolder(docStore.get().docs, folder).length;
      if (await confirm({ title: `Delete the folder "${folder}" and the ${n} ${n === 1 ? 'diagram' : 'diagrams'} in it?`, body: 'This cannot be undone.', confirmLabel: 'Delete folder', tone: 'danger' })) openDoc((s) => removeFolder(s, folder));
    },
  };

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    openDoc((s) => addFile(s, text, file.name));
  };

  const signedIn = account.state.status === 'signed-in';
  const features = useFeatures(account.state);
  const shareLinks = features('share_links');

  // Design partner (src/partner): on builds with accounts, beside the panes or as a sheet on phones.
  const hasPartner = billingEnabled && account.state.status !== 'off';
  const [partnerOpen, setPartnerOpen] = useState(false);
  const phone = useIsPhone();
  const togglePartner = useCallback(() => setPartnerOpen((o) => !o), []);
  // The pinned sidebar folds into its rail while the partner panel is open or the window is narrow (not remembered), so the diagram keeps its width.
  const cramped = useCramped();
  const filesDocked = filesPinned && !(hasPartner && partnerOpen) && !cramped;
  const closePartner = useCallback(() => setPartnerOpen(false), []);
  usePartnerShortcut(togglePartner, hasPartner);
  const sourceNow = useRef(source);
  const importsNow = useRef(imports);
  useEffect(() => {
    sourceNow.current = source;
    importsNow.current = imports;
  });
  const partnerSource = useCallback(() => sourceNow.current, []);
  const partnerFiles = useCallback(() => Object.entries(importsNow.current ?? {}).map(([name, text]) => ({ name, source: text })), []);
  const applyPartner = useCallback(
    (next: string) => {
      if (editorRef.current) editorRef.current.replace(next);
      else setSource(next);
    },
    [setSource],
  );
  const undoPartner = useCallback(() => editorRef.current?.undo() ?? false, []);
  /** Reads a change to this document with its imports, for the fix plan. */
  const readWithImports = useCallback((s: string) => parse(s, { path: rootPath, resolve: filesResolver(imports ?? {}, rootPath) }), [imports, rootPath]);
  const partnerDiagram = useCallback((s: string) => parse(s, { path: rootPath, resolve: filesResolver(importsNow.current ?? {}, rootPath) }).diagram, [rootPath]);

  const copyText = async (text: string, prompt: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      void copyFallback(text, { title: prompt.replace(/:$/, '') });
    }
  };

  /** The short link of this document: the one made already, or a new one with a preview of the diagram on screen. */
  const ensureShortLink = async (): Promise<{ id: string; url: string } | undefined> => {
    const key = JSON.stringify([source, imports]);
    if (shortLinkRef.current?.key === key) return shortLinkRef.current;
    setShortening(true);
    try {
      let image: string | undefined;
      const viewport = document.querySelector<HTMLElement>('#pane-panel-diagram .react-flow__viewport');
      if (viewport) image = await renderPreviewPng(viewport, MAX_PREVIEW_BYTES).catch(() => undefined);
      const share = await createShare(source, imports, image);
      shortLinkRef.current = { key, id: share.id, url: share.url };
      return shortLinkRef.current;
    } catch (error) {
      const message =
        error instanceof ApiError && error.status === 401 ? 'your session expired; sign in again.' : error instanceof Error ? error.message : String(error);
      setBanner({ message: `Could not make a short link: ${message}`, tone: 'warning' });
      return undefined;
    } finally {
      setShortening(false);
    }
  };

  const copyShortLink = async () => {
    const share = await ensureShortLink();
    if (!share) return;
    track('share_link_created');
    await copyText(share.url, 'Copy this short link:');
    setBanner({ message: `Short link copied: ${share.url}. Anyone with it can open the diagram; delete it under Share → Your short links.` });
  };

  const copyShareLink = async () => {
    const url = shareUrl(source, window.location, playback, imports);
    track('share_link_created');
    await copyText(url, 'Copy this link:');
    if (isLongLink(url)) {
      setBanner(
        signedIn
          ? { message: LONG_LINK_SHORTEN_MESSAGE, tone: 'warning', action: { label: 'Copy a short link', run: () => void copyShortLink() } }
          : { message: LONG_LINK_MESSAGE, tone: 'warning', action: { label: 'Download .proschi', run: () => downloadText(source, rootPath) } },
      );
    }
  };

  /** An <iframe> of the read-only embed page: a short link signed in, else the diagram in the address. */
  const copyEmbed = async () => {
    const share = signedIn ? await ensureShortLink() : undefined;
    if (signedIn && !share) return;
    const url = embedUrl(window.location.href, share ? { id: share.id } : { hash: encodeShareHash(source, undefined, imports) });
    await copyText(embedSnippet(url, titleOf(source)), 'Copy this embed code:');
    setBanner(
      isLongLink(url)
        ? {
            message: `Embed code copied, but it is long: the diagram is in its address.${account.state.status === 'signed-out' ? ' Signed in, it uses a short link.' : ''}`,
            tone: 'warning',
          }
        : { message: 'Embed code copied: paste the <iframe> into a page, a wiki or a blog post.' },
    );
  };

  const exportAll = () => {
    downloadBlob(new Blob([buildBackup(docState, loadProgress())], { type: 'application/zip' }), backupFileName());
  };

  const importBackup = async (file: File | undefined) => {
    if (!file) return;
    try {
      const backup = readBackup(new Uint8Array(await file.arrayBuffer()));
      const plan = planMerge(docState, backup.docs);
      const agreed = new Set<(typeof plan.conflicts)[number]>();
      for (const conflict of plan.conflicts) {
        const { existing } = conflict;
        const yes = await confirm({ title: `Replace "${titleOf(existing.source)}" with the backup's version?`, body: `${fileNameOf(existing)} differs from the copy in the backup.`, confirmLabel: 'Replace' });
        if (yes) agreed.add(conflict);
      }
      const replaced = agreed.size;
      const next = applyMerge(docState, plan, (conflict) => agreed.has(conflict));
      openDoc(() => next);
      saveProgress(mergeProgress(loadProgress(), backup.progress));
      setBanner({ message: mergeSummary(plan, replaced, Object.keys(backup.progress).length) });
    } catch (error) {
      setBanner({ message: `Could not import ${file.name}: ${error instanceof Error ? error.message : String(error)}`, tone: 'warning' });
    }
  };

  const startPlaying = () => {
    setPlaying(true);
    setView('diagram');
    setMobilePane('diagram');
  };

  /** An image of the diagram asked for in the Export menu; the canvas makes it once it is on screen. */
  const [imageRequest, setImageRequest] = useState<ImageRequest | null>(null);
  const requestImage = (format: ImageRequest['format'], scale?: ImageRequest['scale']) => {
    stopPlaying();
    setView('diagram');
    setMobilePane('diagram');
    setImageRequest({ format, scale });
  };

  /** The branches the Flows view shows: Play plays that scenario when it starts. */
  const showScenario = (id: string | undefined) => {
    setSelectedScenarioId(id);
    setInitialStep(undefined);
  };
  const pickScenario = (id: string) => {
    setSelectedScenarioId(id);
    setInitialStep(undefined);
    if (!playing) startPlaying();
  };

  /** Names a node; its id follows the name while it is the generated one (addFlow.ts). Returns the id after. */
  const renameFromCanvas = (id: string, name: string) => {
    const file = importedNodes.get(id);
    if (file) {
      setNotice(`'${id}' is declared in ${file}; rename it there.`);
      return undefined;
    }
    const result = nameNode(source, id, name, { taken: importedNodes.keys(), keepId: namedElsewhere(shown, id) });
    if (result.source !== source) editSource(() => result.source);
    return result.id;
  };

  /**
   * Adds a catalog component and returns its id; one dropped on the canvas is pinned where it fell, a clicked one
   * is laid out, connected from `from` (the selection) when given.
   */
  const addFromCanvas = (tech: string, position?: { x: number; y: number }, from?: string) => {
    if (systems.focusFile) {
      setNotice(`This is the design in ${systems.focusFile}; add components there.`);
      return undefined;
    }
    // The id is picked here, against imported nodes too, so the canvas can select the new node.
    // A connection from an imported node is written in its file (connectNodes), so the new one comes alone.
    const result = addComponent(source, tech, { from: from && !importedNodes.has(from) ? from : undefined, taken: importedNodes.keys(), position });
    editSource(() => result.source);
    return result.id;
  };
  const canvasEdits = useCanvasEdits({ source, diagram: shown, apply: editSource, imported: importedNodes, onNotice: setNotice, lockedIn: systems.focusFile });
  const locOf = (id: string) => shown.nodes.find((n) => n.id === id)?.loc ?? shown.edges.find((e) => e.id === id)?.loc;
  /** Selects a node's or a connection's text in the code pane (on a phone, switching to it). */
  const jumpToCode = (id: string) => {
    const loc = locOf(id);
    if (!loc) return;
    if (visual && (loc.file === undefined || loc.file === team?.path)) return viewCode(loc);
    setMobilePane('code');
    if (loc.file !== undefined || team) return selectDiagnostic(loc);
    // After the code pane is shown, so the editor can take the focus.
    requestAnimationFrame(() => editorRef.current?.select(loc.line, loc.col, loc.length, true));
  };
  /** The cursor's line in the code pane, once it rests; its file is the team file when that is shown. */
  const [cursorAt, setCursorAt] = useState<{ file?: string; line: number } | null>(null);
  const cursorTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const followCursor = (file: string | undefined, line: number) => {
    clearTimeout(cursorTimer.current);
    cursorTimer.current = setTimeout(() => setCursorAt((prev) => (prev && prev.file === file && prev.line === line ? prev : { file, line })), CURSOR_DELAY_MS);
  };
  useEffect(() => () => clearTimeout(cursorTimer.current), []);
  /** What the cursor's line declares, marked on the canvas; nothing while playing, or until the text typed is parsed. */
  const linkedIds = useMemo(() => {
    if (!cursorAt || playing || cursorAt.file !== team?.path || (!team && source !== parsedSource)) return NO_IDS;
    const here = (loc: SourceLoc) => loc.file === cursorAt.file && loc.line === cursorAt.line;
    const ids = [...shown.nodes.filter((n) => here(n.loc)).map((n) => n.id), ...shown.edges.filter((e) => here(e.loc)).map((e) => e.id)];
    return ids.length > 0 ? ids : NO_IDS;
  }, [cursorAt, playing, team, source, parsedSource, shown]);
  /**
   * A canvas selection shown in the code pane: one item's declaration is selected and scrolled to,
   * several are shaded. The canvas keeps the focus (and its keys), and the pane stays as it is on a phone.
   */
  const linkSelection = (ids: string[]) => {
    // Visual mode has no code pane to show it in.
    if (visual) return;
    const editor = team ? teamEditorRef.current : editorRef.current;
    // While the reader is in the code, the canvas follows it, not the other way round.
    if (!editor || editor.hasFocus()) return;
    if (ids.length > 0) setCursorAt(null);
    const locs = ids.flatMap((id) => {
      const loc = locOf(id);
      return loc && loc.file === team?.path ? [loc] : [];
    });
    editor.linkLines(locs.map((l) => l.line));
    if (ids.length === 1 && locs.length === 1) editor.select(locs[0].line, locs[0].col, locs[0].length, false);
  };
  useLayoutEffect(() => {
    linkSelectionRef.current = linkSelection;
    cursorIdsRef.current = linkedIds;
    // The code shown: a team file's when one is open (the root's editor is hidden then).
    focusCodeRef.current = () => (team ? teamEditorRef : editorRef).current?.focus();
  });
  const undoCanvas = useCallback(() => void editorRef.current?.undo(), []);
  const redoCanvas = useCallback(() => void editorRef.current?.redo(), []);

  const connectNodes = (from: string, to: string) => {
    if (systems.focusFile || importedNodes.has(from) || importedNodes.has(to)) return setNotice(`Declared in ${systems.focusFile ?? importedNodes.get(from) ?? importedNodes.get(to)}; connect it there.`);
    // The connection may already exist in an imported file.
    const { error, label } = newConnection(diagram, from, to);
    if (error !== undefined) return setNotice(error);
    editSource((src) => addConnection(src, from, to, label));
  };

  /** A problem (or test) in an imported file opens that file, if it is saved in this browser. */
  const selectDiagnostic = (d: SourceLoc) => {
    // Visual mode shows it in View code, the text it would be in.
    if (visual && (d.file === undefined || d.file === team?.path)) {
      if (team && d.file === undefined) systems.goTo('');
      viewCode(d);
      return;
    }
    if (team && d.file === team.path) {
      teamEditorRef.current?.goTo(d.line, d.col);
      return;
    }
    if (d.file === undefined) {
      if (team) systems.goTo('');
      editorRef.current?.goTo(d.line, d.col);
      return;
    }
    const target = docState.docs.find((doc) => doc.id !== current.id && fileNameOf(doc) === d.file);
    if (target && !current.imports?.[d.file]) openDoc((s) => selectDoc(s, target.id));
  };

  const selectInEditor = useCallback((line: number, col: number, length: number, focus: boolean) => editorRef.current?.select(line, col, length, focus), []);
  const diagramKey = useMemo(() => `${diagram.nodes.map((n) => `${n.id}:${n.name}`).join('|')}#${diagram.edges.length}`, [diagram]);
  /** Opens a diagram as a new document, with the files it imports (`files`, path → source) saved beside it. */
  const openExample = (exampleSource: string, files?: Readonly<Record<string, string>>) =>
    openDoc((s) => {
      // An example picked while the current diagram is still empty takes its place instead of piling up "Untitled".
      // It keeps that diagram's folder, as a folder made with "New folder" holds a blank diagram.
      const blank = currentDoc(s);
      const next = isBlank(blank.source) ? removeDoc(addDocIn(s, exampleSource, folderOf(fileNameOf(blank))), s.currentId) : addDoc(s, exampleSource);
      return files ? addFiles(next, files) : next;
    });
  const openHldExample = () => {
    const example = examples.find((e) => e.id === 'url-shortener');
    if (!example) return;
    openExample(example.source);
    setView('results');
    setMobilePane('diagram');
  };

  /** Why this diagram has no versions (they live in the account), with what to do; null when it can have them. */
  const versionsHint = ((): { message: string; actions: { label: string; run: () => void }[] } | null => {
    const state = cloud.state;
    if (state.kind === 'unavailable') return { message: 'Versions are saved in a Proschi account, which this copy of the editor does not have.', actions: [] };
    if (state.kind === 'signed-out') {
      return {
        message: 'Versions live in your Proschi account. Sign in, and this diagram syncs there; then you can save versions of it and use them in other diagrams.',
        actions: state.providers.map((p) => ({ label: `Sign in with ${p === 'github' ? 'GitHub' : 'Google'}`, run: () => cloud.signIn(p) })),
      };
    }
    if (state.kind === 'off' || !cloud.enabled) return { message: 'Versions live in your account, and cloud sync is off in this browser.', actions: [{ label: 'Turn on cloud sync', run: () => cloud.setEnabled(true) }] };
    if (cloud.local.has(current.id)) {
      return {
        message: 'This diagram stays in this browser only, so it has no versions. Keep it in your account to save versions of it.',
        actions: cloud.canKeep ? [{ label: 'Keep in cloud', run: () => cloud.keepInCloud(current.id) }] : [],
      };
    }
    if (state.kind === 'loading') return { message: 'Connecting to your account…', actions: [] };
    if (state.kind === 'offline') return { message: 'Offline: versions are in your account, so they need a connection.', actions: [] };
    return null;
  })();
  /** Why this diagram cannot have a live share link yet (it is not in the account), with what to do; null when it can. */
  const shareHint = ((): { message: string; actions: { label: string; run: () => void }[] } | null => {
    if (cloud.state.kind === 'off' || !cloud.enabled) return { message: 'A share link shows the diagram kept in your account, and cloud sync is off in this browser.', actions: [{ label: 'Turn on cloud sync', run: () => cloud.setEnabled(true) }] };
    if (cloud.local.has(current.id)) {
      return {
        message: 'This diagram stays in this browser only. Keep it in your account to share a link to it.',
        actions: cloud.canKeep ? [{ label: 'Keep in cloud', run: () => cloud.keepInCloud(current.id) }] : [],
      };
    }
    if (cloud.state.kind === 'loading') return { message: 'Connecting to your account…', actions: [] };
    if (cloud.state.kind === 'offline') return { message: 'Offline: share links are made in your account, so they need a connection.', actions: [] };
    return null;
  })();
  const versionDraft = useMemo(() => ({ source, files: JSON.parse(importableKey) as Record<string, string> }), [source, importableKey]);
  /** "Restore into draft": the version's text replaces the draft's; the version stays as it is, and Undo puts the draft back. */
  const restoreVersion = (text: string, tag: string) => {
    const before = source;
    setSource(text);
    setVersionView(null);
    setBanner({
      message: `Restored version ${tag} into the draft. The version itself is unchanged.`,
      action: {
        label: 'Undo',
        run: () => {
          setSource(before);
          setBanner(null);
        },
      },
    });
  };

  const canPlay = !!scenario && scenario.steps.length > 0;
  const problemCount = diagnostics.length;

  const page = (
    <div
      className="h-[100dvh] flex flex-col bg-paper text-ink"
      style={keyboard.style}
      data-zen={zen.zen || undefined}
      data-keyboard={keyboard.open || undefined}
    >
      <ZenCollapse zen={zen.zen}>
        <Header base="../" current="editor" compact siteNav={false} actions={<AccountMenu account={account} />}>
        <div className="flex items-center gap-1 min-w-0 flex-1 sm:flex-initial">
          <button
            type="button"
            aria-label="Diagrams"
            aria-pressed={filesDocked || filesPeek}
            title="Show or hide the diagrams list (Ctrl+P to jump to one)"
            onClick={toggleFiles}
            className={`${toolButton} min-w-0 aria-pressed:md:bg-ink/10`}
          >
            <PanelLeft size={16} className="shrink-0" />
            <span className="max-w-[7.5rem] sm:max-w-[14rem] truncate">{titleOf(source)}</span>
            <CloudIcon state={cloud.state} />
          </button>
          <Menu
            label="File"
            trigger={
              <>
                <span className="max-sm:hidden">File</span>
                <ChevronDown size={14} />
              </>
            }
          >
            {(close) => (
              <>
                <MenuItem
                  icon={<FilePlus size={14} />}
                  onSelect={() => {
                    fileActions.create(current ? folderOf(fileNameOf(current)) : '');
                    close();
                  }}
                >
                  New diagram
                </MenuItem>
                <MenuItem
                  icon={<Search size={14} />}
                  onSelect={() => {
                    setQuickOpen(true);
                    close();
                  }}
                >
                  Go to diagram… <span className="ml-auto text-xs text-muted">{MOD_KEY}+P</span>
                </MenuItem>
                <MenuItem
                  icon={<BookOpen size={14} />}
                  onSelect={() => {
                    setShowExamples(true);
                    close();
                  }}
                >
                  Examples…
                </MenuItem>
                <MenuItem
                  icon={<Upload size={14} />}
                  onSelect={() => {
                    fileInputRef.current?.click();
                    close();
                  }}
                >
                  Open .proschi file…
                </MenuItem>
                <MenuItem
                  icon={<Import size={14} />}
                  onSelect={() => {
                    setShowImport(true);
                    close();
                  }}
                >
                  Import Mermaid or OpenAPI…
                </MenuItem>
                <MenuItem
                  icon={<AlignLeft size={14} />}
                  onSelect={() => {
                    close();
                    editorRef.current?.format();
                  }}
                >
                  Format code <span className="ml-auto text-xs text-muted">Shift+Alt+F</span>
                </MenuItem>
                {cloudRefs.any && (
                  <MenuItem
                    icon={<RefreshCw size={14} />}
                    onSelect={() => {
                      cloudRefs.refresh();
                      close();
                    }}
                  >
                    Refresh cloud references
                  </MenuItem>
                )}
                <MenuItem
                  icon={<History size={14} />}
                  onSelect={() => {
                    setShowVersions(true);
                    close();
                  }}
                >
                  Versions…
                </MenuItem>
                {/* Pro only; others see it (with an upgrade hint) only when paid plans are on. */}
                {(shareLinks.ok || showsUpgrade(shareLinks)) && (
                  <MenuItem
                    icon={<Link2 size={14} />}
                    onSelect={() => {
                      setShowShareLink(true);
                      close();
                    }}
                  >
                    Share link…
                  </MenuItem>
                )}
                <div className="my-1 border-t border-ink/10" />
                <MenuItem
                  icon={<ArchiveRestore size={14} />}
                  onSelect={() => {
                    backupInputRef.current?.click();
                    close();
                  }}
                >
                  Import backup…
                </MenuItem>
                <CloudSection cloud={cloud} close={close} />
              </>
            )}
          </Menu>
        </div>
        {/* Phones have the switch in the bar under the header. */}
        {!phone && (
          <div className="flex items-center gap-1">
            <ModeSwitch problems={problemCount} />
            {visual && <ViewCodeButton open={!!codeView} onToggle={() => (codeView ? closeCodeView() : viewCode())} />}
          </div>
        )}
        <HelpMenu
          className="sm:order-last"
          onTour={() => {
            setTourRun((n) => n + 1);
            setTour('tour');
          }}
          onShortcuts={() => setShowShortcuts(true)}
        />
        <input
          ref={fileInputRef}
          type="file"
          accept=".proschi,.txt,text/plain"
          className="hidden"
          onChange={(e) => {
            importFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <input
          ref={backupInputRef}
          type="file"
          accept=".zip,application/zip"
          className="hidden"
          aria-label="Import backup"
          onChange={(e) => {
            importBackup(e.target.files?.[0]);
            e.target.value = '';
          }}
        />

        <div className="ps-header__wrap flex items-center gap-2 w-full sm:w-auto sm:min-w-0 sm:flex-wrap xl:flex-nowrap sm:ml-auto">
          <Select
            aria-label="Use case"
            title={`Use case: the flow Play runs${useCase ? `. Now: ${useCase.name}` : ''}`}
            prefix={
              <>
                <Route size={16} aria-hidden="true" className="shrink-0" />
                <span className="hidden sm:inline shrink-0 text-xs font-bold uppercase tracking-[0.08em] text-muted">Use case</span>
              </>
            }
            value={useCase?.id ?? ''}
            onChange={chooseUseCase}
            options={useCaseOptions}
            placeholder="No use cases"
            disabled={shown.useCases.length === 0}
            className="h-9 flex-1 min-w-0 sm:flex-none sm:w-[17rem]"
          />

          {playing ? (
            <button
              onClick={stopPlaying}
              aria-label="Back to diagram"
              className={outlineButton}
            >
              <LayoutGrid size={16} />
              <span className="hidden sm:inline">Diagram</span>
            </button>
          ) : (
            <button
              onClick={startPlaying}
              disabled={!canPlay}
              data-tour="play"
              aria-label="Play"
              title={canPlay ? 'Play this use case' : 'Add a usecase with steps to play it'}
              className={primaryButton}
            >
              <Play size={16} />
              <span className="hidden sm:inline">Play</span>
            </button>
          )}

          <ZenButton zen={zen} className={iconButton} />

          <div data-tour="export">
            <ExportMenu
              canImage={nodes.length > 0}
              exporting={imageRequest !== null}
              onImage={requestImage}
              mermaid={{ diagram, useCaseId: useCase?.id, scenarioId: scenario?.id }}
              onDownloadSource={() => downloadText(source, rootPath)}
              onExportAll={exportAll}
            />
          </div>

          <div data-tour="share">
            <Menu
              label={copied ? 'Copied' : 'Share'}
              title="Share: a link, a short link or an embed"
              align="right"
              buttonClassName={outlineButton}
              trigger={
                <>
                  {copied ? <Check size={16} className="text-pass-ink" /> : <Link size={16} />}
                  <span className="hidden xl:inline">{copied ? 'Copied' : shortening ? 'Sharing…' : 'Share'}</span>
                </>
              }
            >
              {(close) => (
                <>
                  <MenuItem
                    icon={<Link size={16} />}
                    onSelect={() => {
                      close();
                      void copyShareLink();
                    }}
                  >
                    {playing ? 'Copy link to this step' : 'Copy link'}
                  </MenuItem>
                  {signedIn && (
                    <MenuItem
                      icon={<Link2 size={16} />}
                      disabled={shortening}
                      onSelect={() => {
                        close();
                        void copyShortLink();
                      }}
                    >
                      Short link with preview
                    </MenuItem>
                  )}
                  <MenuItem
                    icon={<Code size={16} />}
                    disabled={shortening}
                    onSelect={() => {
                      close();
                      void copyEmbed();
                    }}
                  >
                    Embed
                  </MenuItem>
                  {signedIn && (
                    <MenuItem
                      icon={<List size={16} />}
                      onSelect={() => {
                        close();
                        setShowShortLinks(true);
                      }}
                    >
                      Your short links…
                    </MenuItem>
                  )}
                  {account.state.status === 'signed-out' && account.state.providers.length > 0 && (
                    <>
                      <p className="mt-1 border-t border-ink/15 px-3 pt-2 pb-1 text-xs text-muted">Sign in for short links with a preview of the diagram.</p>
                      {account.state.providers.map((provider) => (
                        <MenuItem key={provider} icon={<LogIn size={16} />} onSelect={() => account.signIn(provider)}>
                          Sign in with {provider === 'github' ? 'GitHub' : 'Google'}
                        </MenuItem>
                      ))}
                    </>
                  )}
                </>
              )}
            </Menu>
          </div>
        </div>
        </Header>
        {banner && <Banner banner={banner} onClose={() => setBanner(null)} />}
        {cloud.ask > 0 && (
          <Banner
            banner={{
              message:
                `Add ${cloud.ask} ${cloud.ask === 1 ? 'diagram' : 'diagrams'} from this browser to your account?` +
                (cloud.limit !== null ? ` Your account keeps up to ${cloud.limit}; the most recently edited go first, any others stay here.` : ''),
              action: { label: 'Add to my account', run: () => cloud.answer(true) },
              secondary: { label: 'Keep in this browser only', run: () => cloud.answer(false) },
            }}
            onClose={() => cloud.answer(false)}
          />
        )}

        {phone && (
          <div data-tour="panes" className={`flex items-center gap-1 pl-2 ${subBar}`}>
            <ModeSwitch problems={problemCount} />
            <div className="flex min-w-0 flex-1 justify-end py-1">
              {visual ? (
                <ViewCodeButton open={!!codeView} onToggle={() => (codeView ? closeCodeView() : viewCode())} />
              ) : (
                // A peek at the diagram the code draws; not named after the pane's own Diagram, Results and HLD tabs.
                (nodes.length > 0 || playing || mobilePane === 'diagram') && (
                  <button type="button" aria-pressed={mobilePane === 'diagram'} onClick={() => setMobilePane(mobilePane === 'diagram' ? 'code' : 'diagram')} className={toolButton}>
                    <Network size={16} aria-hidden="true" />
                    {playing ? 'Playback' : 'Preview'}
                  </button>
                )
              )}
            </div>
            {/* Phones: in the bar, not floating over the panes. */}
            {hasPartner && <PartnerButton bar open={partnerOpen} onToggle={togglePartner} />}
          </div>
        )}
      </ZenCollapse>

      <div className="relative flex flex-1 min-h-0">
      {!zen.zen &&
        (filesDocked ? (
          <div className="max-md:hidden w-60 shrink-0 border-r-bw-1 border-ink">
            <FileSidebar docs={docState.docs} currentId={docState.currentId} actions={fileActions} cloud={cloud} onCollapse={() => pinFiles(false)} />
          </div>
        ) : (
          <FilesRail
            title={titleOf(source)}
            cloud={cloud}
            onShow={() => setFilesPeek(true)}
            onQuickOpen={() => setQuickOpen(true)}
            onCreate={() => fileActions.create(current ? folderOf(fileNameOf(current)) : '')}
          />
        ))}
      {!zen.zen && !filesDocked && filesPeek && (
        // Opened from the rail, over the panes: a click beside it or Escape folds it again.
        <div className="max-md:hidden absolute inset-0 z-30" onMouseDown={() => setFilesPeek(false)}>
          <div className="h-full w-60 border-r-bw-1 border-ink shadow-brutal-lg" onMouseDown={(e) => e.stopPropagation()}>
            <FileSidebar docs={docState.docs} currentId={docState.currentId} actions={fileActions} cloud={cloud} onPin={() => pinFiles(true)} onClose={() => setFilesPeek(false)} />
          </div>
        </div>
      )}
      {/* Side by side on wider screens, with a splitter between; phones show one pane at a time (the tabs above). */}
      <Group
        id="playground-split"
        // Visual mode hides the code pane, still mounted: the canvas's undo and redo are its editor's history.
        className="flex-1 min-h-0 min-w-0 [&>[data-mode-hidden]]:!hidden max-md:[&>[data-mobile-hidden]]:!hidden"
        defaultLayout={splitLayout}
        onLayoutChanged={(layout, meta) => {
          if (!meta.isUserInteraction) return;
          saveJson(SPLIT_KEY, layout);
          setSplitMoves((n) => n + 1);
        }}
      >
        <SplitPanel id="code" defaultSize="42%" minSize="240px" maxSize="75%" data-mode-hidden={visual || undefined} data-mobile-hidden={phonePane !== 'code' || undefined} className="flex">
          <EditorZone
            id="pane-panel-code"
            data-tour="code"
            className="flex flex-1 min-h-0 min-w-0 flex-col"
          >
            {team && <TeamFileBar team={team} up={systems.crumbs[systems.crumbs.length - 2]} onBack={systems.goTo} />}
            {/* Hidden, not unmounted, while a team file is shown, so the document keeps its cursor and undo history. */}
            <div className="flex-1 min-h-0" hidden={!!team}>
              <CodeEditor ref={editorRef} value={source} onChange={onSourceChange} diagnostics={rootDiagnostics} nodeIds={nodeIds} diagram={diagram} extensions={codeHints} onCursor={(line) => followCursor(undefined, line)} />
            </div>
            {team && (
              <div className="flex-1 min-h-0">
                <CodeEditor
                  key={team.path}
                  ref={teamEditorRef}
                  value={team.source}
                  onChange={editTeam}
                  readOnly={!!team.readOnly}
                  diagnostics={teamDiagnostics}
                  nodeIds={shown.nodes.map((n) => n.id)}
                  diagram={shown}
                  onCursor={(line) => followCursor(team.path, line)}
                />
              </div>
            )}
            <DiagnosticsPanel diagnostics={diagnostics} onSelect={selectDiagnostic} />
          </EditorZone>
        </SplitPanel>
        <Separator
          data-mode-hidden={visual || undefined}
          aria-label="Resize the code and diagram panes"
          className="hidden md:block w-[2px] bg-ink outline-hidden transition-colors hover:bg-pop-pink focus-visible:bg-pop-pink data-[separator=active]:bg-pop-pink"
        />
        <SplitPanel id="diagram" minSize="320px" data-mobile-hidden={phonePane !== 'diagram' || undefined} className="flex">
          <section id="pane-panel-diagram" className="relative flex flex-col flex-1 min-h-0 min-w-0">
            <ZenCollapse zen={zen.zen}>
              {!playing && <ViewTabs view={view} onChange={setView} results={simulation.results} />}
              {/* The Flows view shows the scenarios itself: its bar names the one shown, its frames' tabs pick one. */}
              {hasScenarios && useCase && scenario && (view === 'diagram' || playing) && (playing || !flowsShown) && (
                <ScenarioBar useCase={useCase} current={scenario.id} onPick={pickScenario} />
              )}
            </ZenCollapse>
            <div id={playing ? undefined : `view-panel-${view}`} className="flex-1 min-h-0 relative">
              <Suspense fallback={<PaneLoading />}>
                {view === 'results' && !playing ? (
                  <ResultsPanel
                    diagram={diagram}
                    analysis={simulation.analysis}
                    results={simulation.results}
                    onSelect={selectDiagnostic}
                    onFocusNode={focusOnCanvas}
                    whatIf={whatIfOptions && <WhatIfImpact label={whatIfLabel(diagram, whatIf)} base={baseSimulation} now={simulation} onReset={() => setWhatIf(NO_WHATIF)} />}
                    edgeTab={hasPartner && !phone}
                    whatIfs={<SavedWhatIfs diagram={diagram} previewing={whatIf.saved} onPreview={previewWhatIf} useCaseId={selectedUseCaseId} />}
                    fixPlan={<FixPlanPanel source={source} read={readWithImports} onApply={applyPartner} onFocusNode={focusOnCanvas} onCopy={(text) => void copyText(text, 'Copy the fix plan:')} />}
                    review={
                      <ReviewPanel
                        source={source}
                        input={() => editorReviewInput(parsedSource, parsed, baseSimulation.analysis, baseSimulation.results, { path: rootPath, imports })}
                        onSelect={selectDiagnostic}
                        onOpenPartner={hasPartner ? () => setPartnerOpen(true) : undefined}
                      />
                    }
                  />
                ) : view === 'hld' && !playing ? (
                  <HldView
                    diagram={diagram}
                    nodes={nodes}
                    edges={edges}
                    analysis={baseSimulation.analysis}
                    results={baseSimulation.results}
                    onOpenResults={() => setView('results')}
                  />
                ) : (
                  // Playback restyles this same canvas, so pressing Play does not swap, re-lay-out or re-fit it.
                  <UseCasePlayback
                    useCase={playing ? playedUseCase : undefined}
                    nodes={shownNodes}
                    edges={shownEdges}
                    onBack={stopPlaying}
                    initialStep={initialStep}
                    onStepChange={setPlayStep}
                    showHeader={false}
                  >
                    {(pv) => (
                      <ReactFlowProvider>
                        <SystemActionsContext.Provider value={systemActions}>
                        <DiagramView
                          docKey={docState.currentId ?? undefined}
                          nodes={pv.nodes}
                          playback={pv}
                          overlay={overlay}
                          canOverlay={canOverlay}
                          onToggleOverlay={toggleOverlay}
                          whatIfControl={
                            systems.crumbs.length === 1 && (
                              <WhatIfControl diagram={diagram} whatIf={whatIf} onChange={setWhatIf} onSave={saveWhatIf} onWriteTraffic={writeTraffic} phone={phone} />
                            )
                          }
                          onSimulateDown={canOverlay ? simulateDown : undefined}
                          downIds={whatIf.failed}
                          focusRequest={focusRequest}
                          edges={pv.edges}
                          onNodesChange={setNodes}
                          onEdgesChange={setEdges}
                          title={shown.title}
                          hasPinnedNodes={!systems.focusFile && shown.nodes.some((n) => n.position)}
                          importedNodes={importedNodes}
                          onMoveNodes={canvasEdits.move}
                          onConnectNodes={connectNodes}
                          onRenameNode={renameFromCanvas}
                          onAddNode={addFromCanvas}
                          onEdit={editSource}
                          onUndo={undoCanvas}
                          onRedo={redoCanvas}
                          phone={phone}
                          diagram={shown}
                          crumbs={systems.crumbs}
                          focusFile={systems.focusFile}
                          focusReadOnly={!team || !!team.readOnly}
                          focusInbound={systems.focusInbound}
                          onCrumb={systems.goTo}
                          onOpenSystem={(id) => (summaries.get(id)?.linked ? systems.open(id) : setNotice(`'${id}' is declared without a design; add from "file" to its block to open it.`))}
                          onResetLayout={canvasEdits.resetLayout}
                          onDelete={canvasEdits.remove}
                          onCopyNodes={canvasEdits.copy}
                          onPasteNodes={canvasEdits.paste}
                          onDuplicateNodes={canvasEdits.duplicate}
                          onReconnect={canvasEdits.reconnect}
                          onUnpinNode={canvasEdits.unpin}
                          menuEdits={canvasEdits}
                          flows={systems.focusFile ? undefined : { source, diagram, onChange: (next) => editSource(() => next), useCase: useCase?.id, onUseCase: chooseUseCase, scenario: scenario?.id, onScenario: showScenario, onShown: setFlowsShown }}
                          viewOnly={!visual}
                          onJumpToCode={jumpToCode}
                          onSelectionLink={linkSelection}
                          linked={visual ? NO_IDS : linkedIds}
                          fitKey={`${phonePane}:${layoutSettled}`}
                          layoutBusy={layoutBusy}
                          // A mode switch widens or narrows the canvas in place, as the splitter does.
                          glideKey={`${splitMoves}:${mode}:${zen.zen ? 'zen' : ''}`}
                          imageRequest={imageRequest}
                          onImageDone={() => setImageRequest(null)}
                          notice={notice}
                          onNotice={setNotice}
                          cover={tour === 'tour' ? tourCover : null}
                          empty={
                            nodes.length === 0 &&
                            !playing &&
                            (!visual ? (
                              <EmptyCanvas viewOnly />
                            ) : isBlank(source) ? (
                              // Click-through, so the canvas under it (and its Add component button) still works.
                              <div className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-y-auto p-4">
                                <Suspense fallback={null}>
                                  <StarterCard onTemplate={setSource} onExamples={() => setShowExamples(true)} onStarter={(starter) => editSource((src) => addStarter(src, starter))} />
                                </Suspense>
                              </div>
                            ) : (
                              <EmptyCanvas />
                            ))
                          }
                        />
                        </SystemActionsContext.Provider>
                      </ReactFlowProvider>
                    )}
                  </UseCasePlayback>
                )}
              </Suspense>
            </div>
            {visual && codeView && (
              <CodeDrawer
                source={team ? team.source : source}
                file={team ? team.path : rootPath}
                diagnostics={team ? teamDiagnostics : rootDiagnostics}
                nodeIds={team ? shown.nodes.map((n) => n.id) : nodeIds}
                diagram={team ? shown : diagram}
                at={codeView.at}
                onClose={closeCodeView}
              />
            )}
          </section>
        </SplitPanel>
      </Group>
      {hasPartner && !phone && <PartnerButton open={partnerOpen} onToggle={togglePartner} />}
      {hasPartner && (
        <PartnerDock open={partnerOpen} phone={phone} onClose={closePartner}>
          <Suspense fallback={<PaneLoading />}>
            <PartnerPanel
              storeKey={`editor:${current.id}`}
              context={EDITOR_CONTEXT}
              account={account}
              source={source}
              getSource={partnerSource}
              getFiles={partnerFiles}
              apply={applyPartner}
              undo={undoPartner}
              onClose={closePartner}
              diagramOf={partnerDiagram}
              view={mode}
            />
          </Suspense>
        </PartnerDock>
      )}
      </div>

      {drawer && (
        <div className="md:hidden fixed inset-0 z-40 bg-black/40" onMouseDown={() => setDrawer(false)}>
          <div className="h-full w-[min(20rem,85vw)] border-r-bw-2 border-ink shadow-brutal-lg" onMouseDown={(e) => e.stopPropagation()}>
            <FileSidebar docs={docState.docs} currentId={docState.currentId} actions={fileActions} cloud={cloud} onClose={() => setDrawer(false)} />
          </div>
        </div>
      )}

      {quickOpen && (
        <QuickOpen
          docs={docState.docs}
          currentId={docState.currentId}
          onOpen={(id) => fileActions.open(id)}
          onClose={() => setQuickOpen(false)}
        />
      )}

      {showShortcuts && <ShortcutsDialog partner={hasPartner} onClose={closeShortcuts} />}

      {showExamples && (
        <Suspense fallback={<PaneLoading overlay />}>
          <ExamplesGallery
            onClose={() => setShowExamples(false)}
            onPick={(picked, files) => {
              openExample(picked, files);
              setShowExamples(false);
            }}
          />
        </Suspense>
      )}

      {showShortLinks && (
        <Suspense fallback={<PaneLoading overlay />}>
          <ShortLinksDialog
            onClose={() => setShowShortLinks(false)}
            onDeleted={(id) => {
              if (shortLinkRef.current?.id === id) shortLinkRef.current = null;
            }}
          />
        </Suspense>
      )}

      {showShareLink && (
        <Suspense fallback={<PaneLoading overlay />}>
          <ShareLinkDialog docId={current.id} title={titleOf(source)} hint={shareHint} pushedVersion={cloud.pushedVersion} onClose={() => setShowShareLink(false)} />
        </Suspense>
      )}

      {showVersions && (
        <Suspense fallback={<PaneLoading overlay />}>
          <VersionsDialog
            docId={current.id}
            fileName={rootPath}
            hint={versionsHint}
            pushedVersion={cloud.pushedVersion}
            pull={cloud.pull}
            onView={(tag, listing) => {
              setShowVersions(false);
              setVersionView({ mode: { kind: 'view', tag }, versions: listing.versions });
            }}
            onCompare={(tag, listing) => {
              setShowVersions(false);
              setVersionView({ mode: { kind: 'compare', base: tag, target: '' }, versions: listing.versions });
            }}
            onCopy={(text, message) => {
              void copyText(text, 'Copy this:');
              setBanner({ message });
            }}
            onClose={() => setShowVersions(false)}
          />
        </Suspense>
      )}

      {versionView && (
        <Suspense fallback={<PaneLoading overlay />}>
          <VersionViewer
            docId={current.id}
            fileName={rootPath}
            versions={versionView.versions}
            mode={versionView.mode}
            onMode={(mode) => setVersionView((v) => (v ? { ...v, mode } : v))}
            draft={versionDraft}
            cloudFiles={cloudRefs.files}
            onClose={() => setVersionView(null)}
            onRestore={restoreVersion}
          />
        </Suspense>
      )}

      {showImport && (
        <Suspense fallback={<PaneLoading overlay />}>
          <ImportDialog
            onClose={() => setShowImport(false)}
            onOpen={(imported) => {
              openExample(imported);
              setShowImport(false);
            }}
          />
        </Suspense>
      )}

      {tour === 'tour' && (
        <Suspense fallback={null}>
          <EditorTour
            key={tourRun}
            source={source}
            nodes={diagram.nodes}
            diagramKey={diagramKey}
            canPlay={canPlay}
            playing={playing}
            view={view}
            mode={mode}
            hasTraffic={(diagram.traffic ?? []).length > 0}
            overloaded={overloaded}
            setTraffic={setTraffic}
            copied={copied}
            setMobilePane={setMobilePane}
            stopPlaying={stopPlaying}
            edit={editSource}
            selectInEditor={selectInEditor}
            openHldExample={openHldExample}
            onClose={() => setTour(null)}
            onCover={setTourCover}
          />
        </Suspense>
      )}
      <ZenStatus zen={zen} />
      {tour === 'hint' && (
        <Suspense fallback={null}>
          <TourHint
            onStart={() => setTour('tour')}
            onDismiss={() => {
              markSeen('editor');
              setTour(null);
            }}
          />
        </Suspense>
      )}
    </div>
  );
  // The paid features (components/Feature.tsx) for everything below: the review panel, the share link dialog.
  return <FeaturesContext.Provider value={features}>{page}</FeaturesContext.Provider>;
}

/** Visual mode's View code: the Proschi behind the canvas, read-only (CodeDrawer). */
function ViewCodeButton({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button type="button" aria-pressed={open} onClick={onToggle} className={`${toolButton} shrink-0 whitespace-nowrap aria-pressed:border-ink aria-pressed:bg-pop-yellow aria-pressed:text-on-accent`} title="The Proschi code behind the canvas, read-only">
      <Eye size={16} aria-hidden="true" />
      View code
    </button>
  );
}

interface ScenarioBarProps {
  useCase: DiagramUseCase;
  /** The scenario Play plays (the one the Flows view shows). */
  current?: string;
  onPick: (id: string) => void;
}

/** One tab per scenario of the selected use case, the one Play plays selected; picking one plays it. */
function ScenarioBar({ useCase, current, onPick }: ScenarioBarProps) {
  const activeRef = useRef<HTMLButtonElement>(null);
  // On narrow screens the bar scrolls sideways; keep the playing scenario in view.
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [current]);

  return (
    <div
      role="tablist"
      aria-label={`Scenarios of ${useCase.name}`}
      className={`flex items-center gap-1.5 px-2 py-1.5 overflow-x-auto ${subBar}`}
    >
      <span className={`hidden sm:inline px-1.5 shrink-0 ${eyebrow}`}>Scenarios</span>
      {useCase.scenarios.map((s: DiagramScenario) => {
        const active = s.id === current;
        const error = s.outcome === 'error';
        const status = s.steps[0]?.failed ? 'failed' : s.steps[0]?.statusCode;
        return (
          <button
            key={s.id}
            ref={active ? activeRef : undefined}
            role="tab"
            aria-selected={active}
            onClick={() => onPick(s.id)}
            title={s.condition ? `Play “${s.name}” — when ${s.condition}` : `Play “${s.name}”`}
            className={`shrink-0 inline-flex items-center gap-1.5 rounded-full border-bw-1 px-3 py-1.5 sm:py-1 text-sm font-semibold whitespace-nowrap transition-[translate,transform,box-shadow] duration-d1 ${
              active
                ? `border-ink text-on-accent shadow-brutal-sm ${error ? 'bg-fail' : 'bg-pop-pink'}`
                : 'border-ink/25 text-ink/85 hover:border-ink hover:bg-surface'
            }`}
          >
            <span aria-hidden="true" className={`h-2 w-2 rounded-[2px] border border-current ${error ? 'bg-fail' : 'bg-pass'}`} />
            {s.name}
            {status !== undefined && <span className={`font-mono text-xs tabular-nums ${active ? '' : error ? 'text-fail-ink' : 'text-muted'}`}>{status}</span>}
            <span className="sr-only">{error ? '(error path)' : '(success path)'}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Above the code pane while it shows a team file: which file, whether it can be edited here, and the way back. */
function TeamFileBar({ team, up, onBack }: { team: TeamFile; up: Crumb; onBack: (path: string) => void }) {
  return (
    <div className="border-b border-ink/15 bg-surface py-1 pl-1 pr-3 text-xs" aria-label="Team file" role="group">
      <div className="flex min-w-0 items-center gap-2">
        <button type="button" onClick={() => onBack(up.path)} title={`Back to ${up.name}`} className={`${iconButton} !h-7 !w-auto flex-none gap-1 !px-2 text-xs font-semibold`}>
          <ArrowLeft size={14} aria-hidden="true" />
          <span className="max-w-[8rem] truncate">{up.name}</span>
        </button>
        <span className="min-w-0 truncate font-mono text-ink" title={team.path}>
          {team.path}
        </span>
        <span className={`ml-auto flex-none ${team.readOnly ? 'font-bold text-ink' : 'text-muted'}`}>{team.readOnly ? 'Read-only' : 'Saved in this browser'}</span>
      </div>
      {team.readOnly && <p className="pb-0.5 pl-2 pt-0.5 text-ink/75">{team.readOnly}</p>}
    </div>
  );
}

interface DiagnosticsPanelProps {
  diagnostics: Diagnostic[];
  onSelect: (diagnostic: Diagnostic) => void;
}

function DiagnosticsPanel({ diagnostics, onSelect }: DiagnosticsPanelProps) {
  if (diagnostics.length === 0) {
    return (
      <div className="flex items-center gap-2 px-3 py-2 text-xs text-pass-ink border-t border-ink/15">
        <CheckCircle2 size={14} />
        No problems
      </div>
    );
  }

  return (
    <ul data-testid="diagnostics" className="max-h-36 overflow-y-auto border-t border-ink/15 text-xs font-mono">
      {diagnostics.map((d, i) => (
        <li key={i}>
          <button onClick={() => onSelect(d)} className="w-full flex items-start gap-2 px-3 py-1.5 text-left hover:bg-ink/10">
            {d.severity === 'error' ? (
              <AlertCircle size={14} className="text-fail-ink shrink-0 mt-px" />
            ) : d.severity === 'info' ? (
              <Info size={14} className="text-muted shrink-0 mt-px" />
            ) : (
              <AlertTriangle size={14} className="text-pop-yellow shrink-0 mt-px" />
            )}
            <span className="text-muted tabular-nums shrink-0">
              {d.file ? `${d.file}:` : ''}
              {d.line}:{d.col}
            </span>
            <span className="text-ink font-sans">{d.message}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
