import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Cat, Code2, FastForward, FileCode2, LayoutGrid, SquareTerminal, FlaskConical, Pause, Play, Redo2, Rocket, SkipForward, Undo2, Volume2, VolumeX } from 'lucide-react';
import { celebrate } from '../../design/celebrate';
import { prefersReducedMotion } from '../../design/motion';
import { eyebrow, outlineButton, primaryButton } from '../../components/Playground/ui';
import { canWire, cloneBoard, roleOf } from '../engine/board';
import { compile } from '../engine/compile';
import { twistsOpen } from '../engine/meta';
import { Game, GameError, type TickResult } from '../engine/run';
import { LIVE_CHANGES_PER_WAVE, LOADTEST_COST, ONCALL_ACTS, SLOTS, WAVES, WIDE_SLOTS } from '../engine/rules';
import type { Action, Board, GameContent, RunSetup } from '../engine/types';
import GameCanvas from './GameCanvas';
import { boardToDsl, dslToBoard } from '../engine/boardDsl';
import { flashChanges, lockedLines } from './codeExtensions';
import { breachDiagnostics, exportSource } from './exportSource';
import type { Diagnostic } from '../../dsl/types';
import { IconTile } from './gameIcons';
import { RARITY_TILE } from './visual';

const CodeEditor = lazy(() => import('../../components/Playground/CodeEditor'));
import { placeComponent, removeNode, rowOf, toggleWire, updateNode, type Row } from './layout';
import { BreachCard, Contracts, Draft, ForecastPanel, Hud, Inspector, Palette, WaveResult, type PaletteItem } from './Panels';
import Report from './Report';
import { ChangesPanel, DiagnosisPanel, TicketCard } from './Modes';
import { MascotBriefing, MascotCoach, MASCOT, TwistsIntro } from './Mascot';
import { hasSeen, markSeen } from '../../onboarding/seen';
import { TUTORIAL_SCENARIO, tutorialStep, twistsIntro } from './tutorial';
import { BountyChoice, BountyLine, BountyResult, MutatorChip, MutatorPicker } from './Twists';
import { HotfixBar } from './Hotfixes';
import { briefing } from './briefing';
import { buzz, play, setSound } from './sound';
import { saveRun, type Settings } from './store';
import type { Arcade, RunResult } from './useArcade';

/**
 * One run: plan the board (tap or drag components from the palette, tap a
 * node to scale it, wire it or remove it), deploy, watch the wave's eight
 * ticks (requests flowing, nodes heating up, a hotfix to reach for), then the
 * wave's result and debrief, the card draft and the contracts, until the run
 * is won or lost. The engine does every rule; this only shows it.
 */

const TICK_MS = 2800;
const noop = () => {};

export interface RunScreenProps {
  content: GameContent;
  setup: RunSetup;
  runId?: string;
  /** Actions of a saved run to carry on from. */
  resume?: Action[];
  arcade: Arcade;
  settings: Settings;
  onSettings: (s: Settings) => void;
  onExit: () => void;
  onAgain: () => void;
}

/** Below the desktop layout's breakpoint: the phone layout, with the dock. */
function useNarrow(): boolean {
  const query = '(max-width: 1023px)';
  const [narrow, setNarrow] = useState(() => typeof matchMedia === 'function' && matchMedia(query).matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const m = matchMedia(query);
    const on = () => setNarrow(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return narrow;
}

/** The window's height, for a board that fits it with the HUD and the action bar. */
function useWindowHeight(): number {
  const [height, setHeight] = useState(() => (typeof window === 'undefined' ? 900 : window.innerHeight));
  useEffect(() => {
    const on = () => setHeight(window.innerHeight);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return height;
}

/** Room the desktop layout needs around the board: the site header, the run's title, the HUD, the board's tabs and the action bar. */
const BOARD_CHROME = 440;

export default function RunScreen(props: RunScreenProps) {
  const { content, setup, runId, arcade, settings } = props;
  const [game] = useState(() => (props.resume?.length ? Game.replay(content, setup, props.resume) : new Game(content, setup)));
  const [, setRev] = useState(0);
  const rerender = useCallback(() => setRev((r) => r + 1), []);
  const s = game.state;
  const components = useMemo(() => new Map(content.components.map((c) => [c.id, c])), [content]);
  const events = useMemo(() => new Map(content.events.map((e) => [e.id, e])), [content]);
  const unlocked = useMemo(() => new Set([...setup.loadout.unlocked, ...game.scenario.grants]), [setup, game]);
  const wide = unlocked.has('wide-lanes');
  const reduced = useMemo(() => prefersReducedMotion(), []);

  // Planning state.
  const [plan, setPlan] = useState<Board>(() => cloneBoard(s.board));
  const [undo, setUndo] = useState<Board[]>([]);
  const [redo, setRedo] = useState<Board[]>([]);
  const [selected, setSelected] = useState<string>();
  const [placing, setPlacing] = useState<string>();
  const [wiring, setWiring] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: 'info' | 'error' }>();
  const [shake, setShake] = useState<string>();
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<TickResult>();
  // Run state.
  const [playing, setPlaying] = useState(true);
  const [last, setLast] = useState<TickResult>();
  const [callout, setCallout] = useState<TickResult['breaches'][number]>();
  const [showResult, setShowResult] = useState(false);
  const [stamp, setStamp] = useState<string>();
  /** The wave whose briefing was put away. */
  const [briefedWave, setBriefedWave] = useState(-1);
  const [result, setResult] = useState<RunResult>();
  /** Kernel's first-wave tutorial: a first run of Shortly under the basic rules, until it is done or skipped. */
  const [tutorial, setTutorial] = useState(() => setup.scenario === TUTORIAL_SCENARIO && !game.twists && !hasSeen('arcade'));
  /** The one-time intro to the twists, the first time a Scale or Fail run has them. */
  const [intro, setIntro] = useState(() => game.twists && game.scenario.mode === 'scale' && !hasSeen('arcade-twists'));
  const finished = useRef(false);
  const calloutShown = useRef(-1);
  const dropRow = useRef<(x: number, y: number) => Row | undefined>(undefined);
  const [drag, setDrag] = useState<{ id: string; x: number; y: number; moved: boolean }>();
  const hold = useRef<number | undefined>(undefined);
  const narrow = useNarrow();
  const windowHeight = useWindowHeight();
  /** The board as Proschi text: a second way to edit the plan, for those who would rather type. */
  const [pane, setPane] = useState<'board' | 'code' | 'compiled'>('board');
  const [code, setCode] = useState('');
  const [codeProblems, setCodeProblems] = useState<Diagnostic[]>([]);
  const typed = useRef<Board | undefined>(undefined);
  /** Hold the line: the player changed the board during the run and has not shipped it yet. */
  const [liveDirty, setLiveDirty] = useState(false);
  /** On a phone during the run: the palette instead of the hotfixes. */
  const [building, setBuilding] = useState(false);
  /** When the player last typed a change: a burst of typing is one undo step. */
  const lastTyped = useRef(0);
  const codeLevel = game.codeLevel();
  /** New components are typed, not placed: the scenario's last act, or the player's own choice (never on a phone). */
  const codeOnly = !narrow && (codeLevel === 'only' || !!settings.codeOnly);
  const fixedIds = useMemo(() => s.board.nodes.filter((n) => !components.has(n.component)).map((n) => n.id), [s.board, components]);
  const codeExtensions = useMemo(() => [lockedLines(fixedIds, 'Fixed by the scenario: it stays on the board. Wire it below.'), flashChanges()], [fixedIds]);
  const techs = useMemo(() => content.components.filter((c) => c.unlock === 0 || unlocked.has(c.id)).map((c) => ({ tech: c.tech, detail: c.name })), [content, unlocked]);

  useEffect(() => setSound(settings.sound), [settings.sound]);

  // On a phone the inspector is a sheet over the bottom of the screen: keep the node it is about above it.
  useEffect(() => {
    if (!narrow || !selected) return;
    const el = document.querySelector(`.react-flow__node[data-id="${CSS.escape(selected)}"]`);
    if (!el) return;
    const top = el.getBoundingClientRect().top;
    const want = window.innerHeight * 0.2;
    if (Math.abs(top - want) > 40) window.scrollBy({ top: top - want, behavior: reduced ? 'auto' : 'smooth' });
  }, [selected, narrow, reduced]);

  const save = useCallback(() => saveRun(s.phase === 'over' ? undefined : { setup, actions: s.log, ...(runId ? { runId } : {}) }), [s, setup, runId]);

  const apply = useCallback(
    (action: Action): TickResult | undefined => {
      try {
        const r = game.apply(action);
        save();
        rerender();
        return r;
      } catch (e) {
        if (e instanceof GameError) {
          setMessage({ text: e.message, tone: 'error' });
          play('error');
          return undefined;
        }
        throw e;
      }
    },
    [game, save, rerender],
  );

  // A run starts (or resumes) with the page at the top, wherever the scenario list was scrolled to.
  // In braces: scrolling returns a promise in newer browsers, which React would call as the effect's cleanup.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, []);

  // A new wave: a fresh plan from the deployed board, its stamp, and the page back at the top (the forecast).
  const waveKey = `${s.wave}:${s.phase === 'plan'}`;
  useEffect(() => {
    if (s.phase !== 'plan') return;
    window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
    setPlan(cloneBoard(s.board));
    setUndo([]);
    setRedo([]);
    setPreview(undefined);
    setFresh(new Set());
    setSelected(undefined);
    setPlacing(undefined);
    setWiring(false);
    setLiveDirty(false);
    setBuilding(false);
    if (codeOnly) setPane('code');
    const w = game.waveDef();
    setStamp(`Wave ${s.wave + 1}${w.name ? ` · ${w.name}` : w.ticket ? ' · new ticket' : ''}`);
    if (w.boss) {
      play('boss');
      buzz(80);
    }
    const t = setTimeout(() => setStamp(undefined), 1400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waveKey]);

  const edit = useCallback(
    (next: Board, typing = false) => {
      const now = Date.now();
      const burst = typing && now - lastTyped.current < 1200;
      lastTyped.current = typing ? now : 0;
      if (!burst) setUndo((u) => [...u.slice(-40), plan]);
      if (game.state.phase === 'run') setLiveDirty(true);
      setRedo([]);
      setPlan(next);
      setPreview(undefined);
    },
    [plan, game],
  );

  // During the run, until the player changes something, the plan follows the board (and a change still provisioning).
  const liveKey = `${s.phase}:${s.wave}:${s.tick}:${s.changes}:${s.paged}`;
  useEffect(() => {
    if (s.phase !== 'run' || liveDirty) return;
    setPlan(cloneBoard(s.rollout?.board ?? s.board));
    setUndo([]);
    setRedo([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveKey, liveDirty]);

  const ctx = useMemo(() => ({ components, scenario: game.scenario }), [components, game]);

  // The text follows the plan, except right after the player typed it (their formatting stays).
  const shownBoard = s.phase === 'plan' || liveDirty ? plan : s.board;
  useEffect(() => {
    if (pane !== 'code') return;
    if (typed.current === shownBoard) return;
    setCode(boardToDsl(shownBoard, ctx));
    setCodeProblems([]);
  }, [pane, shownBoard, ctx]);

  const onCode = (text: string) => {
    setCode(text);
    if ((s.phase !== 'plan' && s.phase !== 'run') || codeLevel === 'watch') return;
    const r = dslToBoard(text, { ...ctx, previous: plan, unlocked });
    setCodeProblems(r.diagnostics);
    if (r.board) {
      typed.current = r.board;
      edit(r.board, true);
    }
  };
  const slots = wide ? WIDE_SLOTS : SLOTS;
  const placeOf = (id: string) => components.get(id)?.lane;

  const place = useCallback(
    (componentId: string) => {
      const lane = placeOf(componentId);
      if (!lane) return;
      const inLane = plan.nodes.filter((n) => rowOf(n, components, game.scenario) === lane).length;
      if (inLane >= slots) {
        setMessage({ text: `The ${lane} row is full (${slots} components).`, tone: 'error' });
        return;
      }
      const { board, id } = placeComponent(plan, componentId, ctx);
      edit(board);
      setFresh((f) => new Set([...f, id]));
      setSelected(id);
      setPlacing(undefined);
      const wires = board.edges.filter(([a, b]) => a === id || b === id).length;
      setMessage({ text: `${components.get(componentId)?.name} placed${wires ? ` and wired (${wires} wire${wires === 1 ? '' : 's'})` : ''}. Undo if that is not what you want.`, tone: 'info' });
      play('place');
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [plan, ctx, edit, components, game, slots],
  );

  const wire = (from: string, to: string) => {
    if ((s.phase !== 'plan' && s.phase !== 'run') || plan.edges.some(([a, b]) => a === from && b === to)) return;
    const r = toggleWire(plan, from, to, ctx);
    if ('error' in r) {
      setMessage({ text: r.error, tone: 'error' });
      setShake(to);
      setTimeout(() => setShake(undefined), 400);
      play('error');
    } else {
      edit(r.board);
      play('wire');
    }
  };

  const onNode = (id: string) => {
    if ((s.phase === 'plan' || s.phase === 'run') && wiring && selected && selected !== id) {
      const r = toggleWire(plan, selected, id, ctx);
      if ('error' in r) {
        setMessage({ text: r.error, tone: 'error' });
        setShake(id);
        setTimeout(() => setShake(undefined), 400);
        play('error');
      } else {
        edit(r.board);
        play('wire');
      }
      return;
    }
    setWiring(false);
    setPlacing(undefined);
    setSelected((cur) => (cur === id ? undefined : id));
  };

  // Valid wiring targets of the selected node.
  const validTargets = useMemo(() => {
    if (!wiring || !selected) return undefined;
    const from = plan.nodes.find((n) => n.id === selected);
    const fr = from && roleOf(from, components, game.scenario);
    if (!fr) return undefined;
    return new Set(
      plan.nodes
        .filter((n) => n.id !== selected)
        .filter((n) => {
          const tr = roleOf(n, components, game.scenario);
          return tr && canWire(fr, tr).ok;
        })
        .map((n) => n.id),
    );
  }, [wiring, selected, plan, components, game]);

  // Planning feedback: what the plan breaks, what it costs a month.
  const needsDiagnosis = s.phase === 'plan' && !!game.waveDef().diagnosis && !s.diagnosis;
  const problems = useMemo(
    () => (s.phase === 'plan' || liveDirty ? [...(needsDiagnosis ? ['Name the root cause first: the fix depends on it.'] : []), ...game.problems(plan)] : []),
    [s.phase, plan, game, needsDiagnosis, liveDirty],
  );
  const broken = useMemo(() => {
    if (s.phase !== 'plan' || problems.length) return [];
    try {
      return Object.values(compile(game.scenario, plan, components, s.useCases).broken);
    } catch {
      return [];
    }
  }, [s.phase, problems, plan, game, components, s.useCases]);
  const monthly = useMemo(() => {
    if (s.phase !== 'plan' || problems.length) return undefined;
    try {
      return game.monthlyCost(plan);
    } catch {
      return undefined;
    }
  }, [s.phase, problems, plan, game]);

  // ---- The run ----
  const tickNow = useCallback(() => {
    if (game.state.phase !== 'run') return;
    const r = game.advance();
    setLast(r);
    rerender();
    if (r.breaches.length) {
      play('breach');
      buzz();
      if (calloutShown.current !== r.wave) {
        calloutShown.current = r.wave;
        setCallout(r.breaches.slice().sort((a, b) => b.trust - a.trust)[0]);
      }
    } else play('tick');
    if (game.state.phase !== 'run') {
      setShowResult(true);
      setCallout(undefined);
      save();
    }
  }, [game, rerender, save]);

  useEffect(() => {
    if (s.phase !== 'run' || !playing || showResult) return;
    const pause = callout ? 1800 : 0;
    const t = setTimeout(
      () => {
        setCallout(undefined);
        tickNow();
      },
      TICK_MS / settings.speed + pause,
    );
    return () => clearTimeout(t);
  }, [s.phase, s.tick, playing, settings.speed, tickNow, callout, showResult]);

  const deploy = () => {
    if (problems.length) {
      setMessage({ text: problems[0], tone: 'error' });
      play('error');
      return;
    }
    apply({ t: 'deploy', board: plan });
    if (tutorial) {
      markSeen('arcade');
      setTutorial(false);
    }
    setSelected(undefined);
    setWiring(false);
    setPlacing(undefined);
    setPlaying(true);
    setLast(undefined);
    calloutShown.current = -1;
    play('deploy');
  };

  const skip = () => {
    while (game.state.phase === 'run') tickNow();
  };

  const loadTest = () => {
    const r = apply({ t: 'loadtest', board: plan });
    if (r) {
      setPreview(r);
      setMessage({ text: r.breaches.length ? `At the peak: ${r.breaches[0].message}` : 'At the forecast peak this plan holds every requirement.', tone: r.breaches.length ? 'error' : 'info' });
    }
  };

  // The end of the run.
  useEffect(() => {
    if (s.phase !== 'over' || finished.current) return;
    finished.current = true;
    saveRun(undefined);
    play(s.cleared ? 'win' : 'lose');
    void arcade.finish(game, runId).then(setResult);
  }, [s.phase, s.cleared, arcade, game, runId]);

  useEffect(() => {
    if (s.phase === 'cleared') play('win');
  }, [s.phase]);

  // Drag a chip from the palette onto a row.
  useEffect(() => {
    if (!drag) return;
    const move = (e: PointerEvent) => setDrag((d) => d && { ...d, x: e.clientX, y: e.clientY, moved: d.moved || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8 });
    const up = (e: PointerEvent) => {
      const d = drag;
      setDrag(undefined);
      if (!d.moved) return;
      const row = dropRow.current?.(e.clientX, e.clientY);
      if (row && row === placeOf(d.id)) place(d.id);
      else if (row) setMessage({ text: `${components.get(d.id)?.name} goes in the ${placeOf(d.id)} row.`, tone: 'error' });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag?.id, place]);

  // The whole document the simulation reads, with what broke on its lines.
  const compiledTick = s.phase === 'plan' ? preview : (last ?? s.ticks[s.ticks.length - 1]);
  const compiled = useMemo(() => {
    if (pane !== 'compiled' || (s.phase !== 'plan' && s.phase !== 'run')) return { source: '', diagnostics: [] };
    try {
      const source = exportSource(game, content, shownBoard, `# ${game.scenario.title}, wave ${s.wave + 1}: what the simulation runs. Read-only: change the board or the Code tab.`);
      return { source, diagnostics: breachDiagnostics(source, compiledTick?.breaches ?? [], (key) => game.scenario.useCases[key]?.name) };
    } catch {
      return { source: '# Fix the problems listed below the board first.', diagnostics: [] };
    }
  }, [pane, s.phase, s.wave, game, content, shownBoard, compiledTick]);

  const ended = s.phase === 'over' || s.phase === 'cleared';
  // A run is a focused screen: the practice hub's tabs, streak and footer hide while it is on (arcade.css).
  useEffect(() => {
    if (ended) return;
    document.documentElement.classList.add('sf-run');
    return () => document.documentElement.classList.remove('sf-run');
  }, [ended]);
  if (ended) {
    return (
      <Report
        game={game}
        content={content}
        result={result}
        onEndless={() => apply({ t: 'endless' })}
        onRetire={() => apply({ t: 'retire' })}
        onAgain={props.onAgain}
        onExit={props.onExit}
        signedIn={arcade.signedIn}
        day={arcade.daily.day}
      />
    );
  }

  const onGhost = () => placing && place(placing);
  const onBackground = () => {
    setSelected(undefined);
    setWiring(false);
  };
  const forecast = game.forecast();
  const planning = s.phase === 'plan';
  /** The board can be changed: planning, or holding the line during the run (a twist: the basic rules have no live changes). */
  const editing = planning || (s.phase === 'run' && game.twists);
  const coaching = tutorial && planning && s.wave === 0 && settings.mascot && briefedWave === 0 ? tutorialStep(plan, s.tested, components) : undefined;
  const introOpen = intro && planning && s.wave === 0 && s.history.length === 0;
  const drafting = planning || liveDirty;
  const codeHint =
    codeLevel === 'watch'
      ? `Watch: this is your board in Proschi, and each change you make on the board lights up its line. You can type here from wave ${game.scenario.code.edit}.`
      : codeOnly
        ? 'Code only: add components by typing them, e.g. cache "Cache" [Cache], then wire them: api -> cache. Ctrl+Space lists what you can place.'
        : 'Type to change the board: a line per component, a line per wire, sizes and shards in capacity. Ctrl+Space lists what you can place.';
  const shown = drafting ? plan : s.board;
  const shownTick = planning ? preview : (last ?? s.ticks[s.ticks.length - 1]);
  const node = selected ? shown.nodes.find((n) => n.id === selected) : undefined;
  const mods = game.mods;
  const paletteItems: PaletteItem[] = content.components.map((def) => ({
    def,
    available: def.unlock === 0 || unlocked.has(def.id),
    full: plan.nodes.filter((n) => n.component !== 'users' && components.get(n.component)?.lane === def.lane).length >= slots,
  }));
  const act = s.wave % 4 === 0 && s.wave < WAVES ? game.scenario.sections[`Act ${s.wave / 4 + 1}`] : undefined;
  const lastSummary = s.history[s.history.length - 1];

  const hud = (
    <Hud
      compact={narrow}
      wave={s.wave}
      waves={game.scenario.waves.length}
      endless={s.endless}
      cash={s.cash}
      monthly={planning ? monthly : undefined}
      trust={s.trust}
      maxTrust={s.maxTrust}
      score={s.score}
      streak={s.streak}
      streakStep={mods.streakStep}
      tick={planning ? undefined : s.tick}
    />
  );
  const undoRedo = (
    <>
      <button type="button" className={outlineButton} aria-label="Undo" disabled={!undo.length} onClick={() => { setRedo((r) => [...r, plan]); setPlan(undo[undo.length - 1]); setUndo((u) => u.slice(0, -1)); setPreview(undefined); }}>
        <Undo2 size={14} aria-hidden="true" /> {!narrow && 'Undo'}
      </button>
      <button type="button" className={outlineButton} aria-label="Redo" disabled={!redo.length} onClick={() => { setUndo((u) => [...u, plan]); setPlan(redo[redo.length - 1]); setRedo((r) => r.slice(0, -1)); setPreview(undefined); }}>
        <Redo2 size={14} aria-hidden="true" /> {!narrow && 'Redo'}
      </button>
    </>
  );
  const loadTestButton = (
    <button type="button" data-coach="loadtest" className={`${outlineButton} justify-center`} aria-label={`Load test the peak (${s.loadtestsFree > 0 ? `${s.loadtestsFree} free` : `$${LOADTEST_COST}`})`} disabled={problems.length > 0 || (s.loadtestsFree === 0 && s.cash < LOADTEST_COST)} onClick={loadTest}>
      <FlaskConical size={14} aria-hidden="true" /> {narrow ? 'Test' : `Load test the peak (${s.loadtestsFree > 0 ? `${s.loadtestsFree} free` : `$${LOADTEST_COST}`})`}
    </button>
  );
  const deployButton = (
    <button type="button" data-coach="deploy" className={`${primaryButton} justify-center ${narrow ? '' : 'text-base py-3'}`} onClick={deploy} disabled={problems.length > 0}>
      <Rocket size={16} aria-hidden="true" /> Deploy wave {s.wave + 1}
    </button>
  );
  const palette = (
    <Palette
      items={paletteItems}
      placing={placing}
      onPick={(id) => {
        setPlacing((p) => (p === id ? undefined : id));
        setSelected(undefined);
        setWiring(false);
      }}
      onDragStart={(id, e) => {
        // A finger drags after a short hold, so a swipe still scrolls the palette.
        if (e.pointerType === 'mouse') setDrag({ id, x: e.clientX, y: e.clientY, moved: false });
        else {
          const { clientX: x, clientY: y } = e;
          window.clearTimeout(hold.current);
          hold.current = window.setTimeout(() => {
            setDrag({ id, x, y, moved: true });
            buzz(15);
          }, 260);
        }
      }}
      onPointerEnd={() => window.clearTimeout(hold.current)}
    />
  );
  /** Code only: the palette's place, pointing at the code pane. */
  const typeInstead = (
    <div className="flex flex-wrap items-center gap-2 rounded-brutal border-bw-1 border-dashed border-ink/50 p-2 text-sm text-muted">
      <SquareTerminal size={16} aria-hidden="true" />
      <span className="flex-1">{codeLevel === 'only' ? 'From this wave new components are typed, not placed.' : 'Code only is on: type new components in the code pane.'}</span>
      {pane !== 'code' && (
        <button type="button" className={outlineButton} onClick={() => setPane('code')}>
          <Code2 size={14} aria-hidden="true" /> Open the code
        </button>
      )}
    </div>
  );
  const controls = (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={outlineButton} onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause' : 'Play'}>
        {playing ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
      </button>
      {([1, 2, 4] as const).map((sp) => (
        <button key={sp} type="button" className={settings.speed === sp ? primaryButton : outlineButton} aria-pressed={settings.speed === sp} aria-label={`Speed ×${sp}`} onClick={() => props.onSettings({ ...settings, speed: sp })}>
          {!narrow && <FastForward size={14} aria-hidden="true" />}×{sp}
        </button>
      ))}
      <button type="button" className={outlineButton} onClick={skip}>
        <SkipForward size={14} aria-hidden="true" /> Skip
      </button>
    </div>
  );
  const delay = liveDirty ? game.provisioning(plan) : undefined;
  const ship = () => {
    if (problems.length) {
      setMessage({ text: problems[0], tone: 'error' });
      play('error');
      return;
    }
    apply({ t: 'change', tick: s.tick, board: plan });
    setLiveDirty(false);
    setBuilding(false);
    setSelected(undefined);
    setWiring(false);
    setPlacing(undefined);
    play('deploy');
  };
  const left = LIVE_CHANGES_PER_WAVE - s.changes;
  /** Hold the line: ship a change to the board while the wave runs. */
  const shipBar = !planning && game.twists && (
    <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm" role="group" aria-label="Live change">
      {liveDirty ? (
        <>
          <button type="button" className={primaryButton} disabled={delay === undefined || problems.length > 0 || left <= 0} onClick={ship}>
            <Rocket size={14} aria-hidden="true" /> Ship it{delay !== undefined ? ` (live at tick ${s.tick + delay + 1})` : ''}
          </button>
          <button type="button" className={outlineButton} onClick={() => setLiveDirty(false)}>
            Discard
          </button>
        </>
      ) : (
        <span className="text-muted">{left > 0 ? `Hold the line: change the board and ship it live (${left} left this wave). Scaling lands next tick, new parts in two.` : 'No live changes left this wave.'}</span>
      )}
      {s.rollout && (
        <span className="font-semibold" role="status">
          Provisioning: live at tick {s.rollout.at + 1}
        </span>
      )}
      {narrow && (
        <button type="button" className={outlineButton} aria-pressed={building} onClick={() => setBuilding((b) => !b)}>
          {building ? 'Hotfixes' : 'Build'}
        </button>
      )}
    </div>
  );
  const oncallBar = !planning && (
    <HotfixBar
      game={game}
      compact={narrow}
      onAct={(act, useCase) => {
        apply({ t: 'oncall', tick: s.tick, act, ...(useCase ? { useCase } : {}) });
        play('cash');
      }}
    />
  );
  const feedback = (
    <>
      {callout && !planning && (
        <div className="sf-stamp" role="alert">
          <BreachCard breach={callout} during={last?.events.map((id) => events.get(id)).filter((d) => d !== undefined)} />
        </div>
      )}
      {message && drafting && (
        <p role="status" className={`text-sm ${message.tone === 'error' ? 'text-fail-ink' : 'text-muted'}`}>
          {message.text}
        </p>
      )}
      {editing && placing && <p className="text-sm text-muted">Tap the + in the {placeOf(placing)} row{narrow ? ', or hold the chip and drag it there' : ', or drag the chip onto the board'}.</p>}
      {drafting && (problems.length > 0 || broken.length > 0) && (
        <ul className="text-sm text-fail-ink list-disc pl-5">
          {[...problems, ...broken].slice(0, narrow ? 2 : 4).map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
    </>
  );
  const inspector = node && (
    <Inspector
      node={node}
      board={shown}
      content={content}
      scenario={game.scenario}
      components={components}
      unlocked={unlocked}
      useCases={s.useCases}
      stats={shownTick?.nodes.find((n) => n.id === node.id)}
      editable={editing}
      wiring={wiring}
      compact={narrow}
      onChange={(patch) => edit(updateNode(plan, node.id, patch))}
      onWire={() => setWiring((w) => !w)}
      onUnwire={(to) => edit({ ...plan, edges: plan.edges.filter(([a, b]) => !(a === node.id && b === to)) })}
      onRemove={() => {
        edit(removeNode(plan, node.id, ctx));
        setSelected(undefined);
        play('remove');
      }}
      onClose={() => {
        setSelected(undefined);
        setWiring(false);
      }}
      oncall={
        !planning && components.has(node.component)
          ? [
              {
                label: `Hotfix: +1 replica ($${ONCALL_ACTS.replica.cash})`,
                disabled: s.oncallLeft < ONCALL_ACTS.replica.attention || s.cash < ONCALL_ACTS.replica.cash,
                onClick: () => {
                  apply({ t: 'oncall', tick: s.tick, node: node.id, act: 'replica' });
                  play('cash');
                },
              },
              ...(shownTick?.nodes.find((n) => n.id === node.id)?.down && s.mitigation.reboot[node.id] === undefined
                ? [
                    {
                      label: `Hotfix: bring it back ($${ONCALL_ACTS.reboot.cash})`,
                      disabled: s.oncallLeft < ONCALL_ACTS.reboot.attention || s.cash < ONCALL_ACTS.reboot.cash,
                      onClick: () => {
                        apply({ t: 'oncall', tick: s.tick, node: node.id, act: 'reboot' });
                        play('cash');
                      },
                    },
                  ]
                : []),
            ]
          : undefined
      }
    />
  );
  const hand = s.hand.length > 0 && (
    <>
      <p className={`${eyebrow} mt-3`}>Your cards</p>
      <ul className="mt-1 flex flex-wrap gap-1">
        {s.hand.map((id) => {
          const c = content.cards.find((x) => x.id === id);
          return (
            <li key={id} className="inline-flex items-center gap-1 rounded-sm border-bw-1 border-ink/40 bg-surface py-0.5 pl-0.5 pr-1.5 text-xs text-ink" title={c?.text}>
              {c && <IconTile name={c.icon} tone={RARITY_TILE[c.rarity]} size="sm" />}
              {c?.name ?? id}
            </li>
          );
        })}
      </ul>
      {mods.sets.length > 0 && (
        <p className="mt-1 text-xs text-muted">
          Sets: {mods.sets.join(', ')}: points ×{Number(mods.setBonus.toFixed(2))}
        </p>
      )}
      {game.twists && mods.sets.length === 0 && s.hand.length >= 2 && <p className="mt-1 text-xs text-muted">Three cards of one topic make a set: points ×1.1.</p>}
    </>
  );
  const tabs = (
    <div role="tablist" aria-label="Board view" className="flex gap-1">
      {(
        [
          ['board', 'Board', LayoutGrid],
          ['code', 'Code', Code2],
          ['compiled', 'Compiled', FileCode2],
        ] as const
      ).map(([id, label, Icon]) => (
        <button key={id} type="button" role="tab" aria-selected={pane === id} className={pane === id ? primaryButton : outlineButton} onClick={() => setPane(id)}>
          <Icon size={14} aria-hidden="true" /> {label}
        </button>
      ))}
    </div>
  );
  const boardView = (
    <div className="space-y-2">
      {tabs}
      <div className="rounded-brutal border-bw-2 border-ink bg-paper shadow-brutal-md overflow-hidden">
        {pane === 'board' ? (
          <GameCanvas
            board={shown}
            components={components}
            scenario={game.scenario}
            wide={wide}
            compact={narrow}
            maxHeight={narrow ? undefined : windowHeight - BOARD_CHROME}
            tick={shownTick}
            animate={!planning && !reduced && playing}
            speed={settings.speed}
            selected={selected}
            wiringFrom={wiring ? selected : undefined}
            validTargets={validTargets}
            placingRow={editing && placing ? placeOf(placing) : undefined}
            fresh={fresh}
            shake={shake}
            editable={editing}
            onNode={onNode}
            onGhost={onGhost}
            onBackground={onBackground}
            onWire={wire}
            rowAt={(fn) => (dropRow.current = fn)}
          />
        ) : pane === 'code' ? (
          <div className="h-[min(60vh,480px)] flex flex-col">
            <p className="border-b border-ink/15 px-3 py-1.5 text-xs text-muted" data-testid="code-hint">
              {codeHint}
            </p>
            <Suspense fallback={<p className="p-3 text-sm text-muted">Loading the editor…</p>}>
              <CodeEditor value={code} onChange={onCode} diagnostics={codeProblems} nodeIds={shown.nodes.map((n) => n.id)} techs={techs} extensions={codeExtensions} readOnly={!editing || codeLevel === 'watch'} />
            </Suspense>
            {codeProblems.length > 0 && (
              <ul className="border-t border-ink/15 px-3 py-1.5 text-xs text-fail-ink">
                {codeProblems.slice(0, 3).map((d) => (
                  <li key={`${d.line}:${d.message}`}>
                    Line {d.line}: {d.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <div className="h-[min(60vh,480px)] flex flex-col">
            <p className="border-b border-ink/15 px-3 py-1.5 text-xs text-muted">
              What the simulation runs: your {planning ? 'plan' : 'board'}, the scenario's use cases, the traffic at the forecast peak and the requirements. {shownTick?.breaches.length ? 'Lines with a warning are what broke' : planning ? 'Load test the peak to see what breaks' : 'Nothing broke this tick'}.
            </p>
            <Suspense fallback={<p className="p-3 text-sm text-muted">Loading the editor…</p>}>
              <CodeEditor value={compiled.source} onChange={noop} diagnostics={compiled.diagnostics} nodeIds={[]} readOnly />
            </Suspense>
          </div>
        )}
      </div>
    </div>
  );
  const top = (
    <div className="flex items-center justify-between gap-2">
      <button type="button" className={outlineButton} onClick={props.onExit} aria-label="Back to the Arcade">
        <ArrowLeft size={14} aria-hidden="true" /> {!narrow && 'Arcade'}
      </button>
      <h1 className="font-display font-extrabold truncate">
        {game.scenario.title}
        {setup.ascension > 0 && <span className="ml-1 text-sm text-pop-pink">A{setup.ascension}</span>}
        {setup.mode === 'daily' && <span className="ml-1 text-sm text-muted">daily</span>}
      </h1>
      <div className="flex gap-1">
        <button
          type="button"
          className={outlineButton}
          aria-pressed={settings.mascot}
          aria-label={`${MASCOT}'s briefings`}
          title={settings.mascot ? `Hide ${MASCOT}'s briefings` : `Show ${MASCOT}'s briefings`}
          onClick={() => {
            if (!settings.mascot) setBriefedWave(-1);
            props.onSettings({ ...settings, mascot: !settings.mascot });
          }}
        >
          <Cat size={14} aria-hidden="true" className={settings.mascot ? '' : 'opacity-40'} />
        </button>
        {!narrow && (
          <button
            type="button"
            className={outlineButton}
            aria-pressed={!!settings.codeOnly}
            aria-label="Code only"
            title={settings.codeOnly ? 'Place components from the palette again' : 'Code only: type new components instead of placing them'}
            onClick={() => {
              props.onSettings({ ...settings, codeOnly: !settings.codeOnly });
              if (!settings.codeOnly) setPane('code');
            }}
          >
            <SquareTerminal size={14} aria-hidden="true" className={settings.codeOnly ? '' : 'opacity-40'} />
          </button>
        )}
        <button type="button" className={outlineButton} aria-pressed={settings.sound} aria-label={settings.sound ? 'Sound on' : 'Sound off'} onClick={() => props.onSettings({ ...settings, sound: !settings.sound })}>
          {settings.sound ? <Volume2 size={14} aria-hidden="true" /> : <VolumeX size={14} aria-hidden="true" />}
        </button>
      </div>
    </div>
  );
  const stampEl = stamp && (
    <div className="pointer-events-none fixed inset-x-0 top-1/3 z-40 flex justify-center px-3" aria-hidden="true">
      <p className={`sf-stamp rounded-brutal border-bw-3 border-ink px-5 py-3 text-center font-display text-3xl sm:text-5xl font-extrabold shadow-brutal-lg ${forecast.boss ? 'bg-fail text-on-accent' : 'bg-pop-yellow text-on-accent'}`}>
        {stamp.toUpperCase()}
      </p>
    </div>
  );

  /** The wave's briefing, forecast and changes: above the board on a phone, beside it on a desktop. */
  const side = (
    <>
      {planning && settings.mascot && briefedWave !== s.wave && (
        <MascotBriefing key={`brief-${s.wave}`} briefing={briefing(game.scenario, game.waveDef(), forecast)} boss={forecast.boss} onClose={() => setBriefedWave(s.wave)} />
      )}
      {coaching && (
        <MascotCoach
          step={coaching}
          onSkip={() => {
            markSeen('arcade');
            setTutorial(false);
          }}
        />
      )}
      {planning && forecast.ticket && <TicketCard ticket={forecast.ticket} key={`ticket-${s.wave}`} />}
      {planning && game.waveDef().diagnosis && (
        <DiagnosisPanel key={`diagnosis-${s.wave}`} diagnosis={game.waveDef().diagnosis!} picked={s.diagnosis} onPick={(pick) => apply({ t: 'diagnose', pick })} />
      )}
      {planning && (
        <ForecastPanel forecast={forecast} scenario={game.scenario} events={events} act={act} collapsible={narrow} key={`forecast-${s.wave}`}>
          {forecast.mutator && (
            <p className="mt-2">
              <MutatorChip mutator={forecast.mutator} />
            </p>
          )}
          {forecast.bounty && <BountyLine bounty={forecast.bounty} />}
          {forecast.bountyOffer.length > 0 && <BountyChoice offer={forecast.bountyOffer} onPick={(i) => apply({ t: 'bounty', pick: i })} />}
        </ForecastPanel>
      )}
      {planning && (
        <ChangesPanel
          game={game}
          planning={planning}
          onMigrate={(id, to) => {
            apply({ t: 'migrate', id, to });
            setPreview(undefined);
          }}
          onSunset={(useCase) => {
            apply({ t: 'sunset', useCase });
            setPreview(undefined);
          }}
        />
      )}
    </>
  );

  return (
    <div className={`max-w-6xl mx-auto px-3 sm:px-4 pt-4 space-y-3 ${narrow ? 'pb-56' : ''}`} data-coach-step={coaching}>
      {top}
      {!narrow && hud}
      {stampEl}
      {narrow && side}
      {narrow ? (
        <>
          {boardView}
          {hand && <div className="text-sm">{hand}</div>}
          {/* The dock: what a thumb needs, always on screen. */}
          <div className="fixed inset-x-0 bottom-0 z-30 border-t-bw-2 border-ink bg-paper shadow-[0_-4px_0_rgb(var(--c-shadow)/0.15)]" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
            <div className="mx-auto max-w-5xl space-y-2 px-3 py-2">
              {inspector && <div className="max-h-[40dvh] overflow-y-auto overscroll-contain">{inspector}</div>}
              {!inspector && feedback}
              {hud}
              {inspector ? null : planning ? (
                <>
                  {palette}
                  <div className="grid grid-cols-[auto_auto_auto_1fr] gap-2">
                    {undoRedo}
                    {loadTestButton}
                    {deployButton}
                  </div>
                </>
              ) : (
                <>
                  {controls}
                  {shipBar}
                  {building ? palette : oncallBar}
                </>
              )}
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div className="min-w-0 space-y-2">
              {boardView}
              {feedback}
            </div>
            <div className="min-w-0 space-y-3">
              {side}
              {inspector ?? (
                <div className="rounded-brutal border-bw-1 border-dashed border-ink/50 p-3 text-sm text-muted">
                  <p className={eyebrow}>How to play</p>
                  <p className="mt-1">
                    {planning && codeOnly
                      ? 'Type new components in the Code tab, and wire them there or on the board. Tap a node to scale it, size it or remove it. Deploy when the forecast looks covered.'
                      : planning
                      ? 'Pick a component in the bar below and tap the + in its row (or drag it there). Tap a node to scale it, size it, wire it or remove it. Deploy when the forecast looks covered.'
                      : game.twists
                      ? 'Hold the line: hot nodes turn yellow, then pink, then red. Change the board while it runs and ship it (scaling lands next tick, new parts in two, and a new cache starts cold), or reach for a hotfix below: it acts at once.'
                      : 'Watch it run: hot nodes turn yellow, then pink, then red. If something is about to break, reach for a hotfix below: it acts at once. Changing the board during the run unlocks after your first clear.'}
                  </p>
                  {hand}
                </div>
              )}
            </div>
          </div>
          {/* The action bar: the palette and Deploy (or the run's controls and hotfixes), always on screen. */}
          <div className="sticky bottom-0 z-30 -mx-3 sm:-mx-4 border-t-bw-2 border-ink bg-paper px-3 sm:px-4 py-2 shadow-[0_-4px_0_rgb(var(--c-shadow)/0.15)]" role="region" aria-label="Actions">
            {planning ? (
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">{codeOnly ? typeInstead : palette}</div>
                {undoRedo}
                {loadTestButton}
                {deployButton}
              </div>
            ) : (
              <div className="space-y-2">
                {controls}
                {shipBar}
                {oncallBar}
                {game.twists && (codeOnly ? typeInstead : palette)}
              </div>
            )}
          </div>
        </>
      )}

      {drag?.moved && (
        <div className="pointer-events-none fixed z-50 rounded-brutal border-bw-1 border-ink bg-pop-yellow px-2.5 py-1.5 text-sm font-semibold text-on-accent shadow-brutal-md" style={{ left: drag.x + 8, top: drag.y + 8 }} aria-hidden="true">
          {components.get(drag.id)?.name}
        </div>
      )}

      {showResult && lastSummary && (
        <WaveResult
          summary={lastSummary}
          trustFull={s.trust >= s.maxTrust ? s.maxTrust : undefined}
          scenario={game.scenario}
          events={events}
          onContinue={() => {
            setShowResult(false);
            if (lastSummary.clean) play('cash');
          }}
        >
          {lastSummary.bounty && <BountyResult result={lastSummary.bounty} def={content.bounties.find((b) => b.id === lastSummary.bounty!.id)} />}
        </WaveResult>
      )}
      {!showResult && introOpen && (
        <TwistsIntro
          briefing={twistsIntro(setup.mode === 'daily' && !twistsOpen(content, arcade.meta))}
          onClose={() => {
            markSeen('arcade-twists');
            setIntro(false);
          }}
        />
      )}
      {!showResult && !introOpen && planning && s.mutatorOffer.length > 0 && (
        <MutatorPicker
          offer={s.mutatorOffer.map((id) => content.mutators.find((m) => m.id === id)!).filter(Boolean)}
          daily={setup.mode === 'daily'}
          onPick={(i) => {
            apply({ t: 'mutator', pick: i });
            if (i !== null) play('card');
          }}
        />
      )}
      {!showResult && s.phase === 'draft' && (
        <Draft
          offer={s.offer.map((id) => content.cards.find((c) => c.id === id)!).filter(Boolean)}
          cash={s.cash}
          rerollCost={game.rerollCost()}
          onPick={(i) => {
            apply({ t: 'pick', card: i });
            if (i !== null) {
              play('card');
              const el = document.querySelector('[role="status"]');
              if (el) void celebrate(el, { count: 10 });
            }
          }}
          onReroll={() => apply({ t: 'reroll' })}
        />
      )}
      {!showResult && s.phase === 'contract' && (
        <Contracts offer={s.contractOffer.map((id) => game.scenario.contracts.find((c) => c.id === id)!).filter(Boolean)} scenario={game.scenario} onPick={(i) => apply({ t: 'contract', pick: i })} />
      )}
      <p className="sr-only" aria-live="polite">
        {last && !planning ? `Tick ${last.tick + 1}: ${last.breaches.length ? last.breaches[0].message : 'all good'}` : ''}
      </p>
    </div>
  );
}
