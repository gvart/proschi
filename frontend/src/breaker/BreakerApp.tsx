import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, Check, ClipboardPaste, PenLine, RotateCcw, Share2, Wrench, Zap } from 'lucide-react';
import { eyebrow, field, outlineButton, primaryButton } from '../components/Playground/ui';
import Footer from '../design/Footer';
import Header from '../design/Header';
import { encodeShareHash, readShareLink } from '../playground/share';
import { titleOf } from '../playground/documents';
import AccountMenu from '../practice/AccountMenu';
import { useAccount } from '../practice/useAccount';
import { billingEnabled } from '../services/billing';
import { track } from '../services/metrics';
import { analyze } from '../sim';
import { formatUsd } from '../sim/format';
import { fixFor, fromSlider, limits, load, optionsAt, shareText, shortRps, toSlider, type Loaded } from './breaker';
import { SYSTEMS } from './systems';

// React Flow and the layout come after the words and the controls.
const BreakerCanvas = lazy(() => import('./BreakerCanvas'));

/** Where every design starts: an easy load, so there is somewhere to go. */
const START_RPS = 500;
/** How long "Send traffic until it breaks" takes to get there. */
const RAMP_MS = 2600;

const noop = () => undefined;
const card = 'rounded-brutal border-bw-2 border-ink bg-surface p-4 shadow-brutal-md sm:p-5';

const PLACEHOLDER = `flowchart LR
  user[User] --> api[REST API]
  api --> cache[Redis]
  api --> db[PostgreSQL]`;

type Design = Extract<Loaded, { ok: true }> & {
  /** The built-in system it is, or was before a fix; none for a pasted or shared one. */
  system?: string;
  /** Still as written in SYSTEMS, so a link can name it. */
  asWritten?: boolean;
};

function builtIn(id: string): Design | undefined {
  const system = SYSTEMS.find((s) => s.id === id);
  const loaded = system && load(system.source);
  return loaded?.ok ? { ...loaded, system: id, asWritten: true } : undefined;
}

/** The design in the address: `#system=<id>`, or a shared one in `#code=…`; the first system without either. */
function fromAddress(hash: string): { design: Design; message?: string } {
  const first = builtIn(SYSTEMS[0].id)!;
  const named = /^#system=([a-z-]+)$/.exec(hash);
  if (named) return { design: builtIn(named[1]) ?? first };
  const link = readShareLink(hash);
  if (!link) return { design: first };
  const loaded = 'source' in link ? load(link.source) : undefined;
  return loaded?.ok ? { design: loaded } : { design: first, message: 'That link holds no diagram this page can read, so here is another one.' };
}

const reducedMotion = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * "What breaks first?" (/break/): pick a system or paste a diagram, turn the
 * traffic up until a component gives out, lift that limit, and go again. No
 * account, nothing uploaded: the simulation runs here, and a shared design
 * travels in the link's hash.
 */
export default function BreakerApp() {
  const account = useAccount(noop);
  const [opened] = useState(() => fromAddress(window.location.hash));
  const [design, setDesign] = useState<Design>(opened.design);
  const [rps, setRps] = useState(START_RPS);
  const [ramping, setRamping] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [message, setMessage] = useState(opened.message);
  const [fixes, setFixes] = useState(0);
  /** The component said to go first, before any traffic was sent. */
  const [guess, setGuess] = useState<string>();
  /** It has broken once, so the limits are no longer a secret. */
  const [revealed, setRevealed] = useState(false);

  useEffect(() => track('break_open', { once: 'session' }), []);

  const title = titleOf(design.source);
  const order = useMemo(() => limits(design.diagram), [design]);
  const first = order[0];
  // In the diagram's order, which gives nothing away.
  const guesses = useMemo(() => design.diagram.nodes.filter((n) => order.some((l) => l.id === n.id)), [design, order]);
  const analysis = useMemo(() => analyze(design.diagram, optionsAt(design.diagram, rps)), [design, rps]);
  const broken = !!first && rps >= first.rps;
  const fix = useMemo(() => (first ? fixFor(design.source, first) : undefined), [design, first]);

  useEffect(() => {
    if (!broken) return;
    setRevealed(true);
    track('break_broken', { once: 'session' });
  }, [broken]);

  // The ramp: evenly over the slider, which is a log scale, so it slows into the limit as a dial would.
  const frame = useRef(0);
  const stop = useCallback(() => {
    cancelAnimationFrame(frame.current);
    setRamping(false);
  }, []);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const drawing = useRef<HTMLElement>(null);
  const rampTo = (target: number, from: number) => {
    cancelAnimationFrame(frame.current);
    // On a phone the button can be reached with the design scrolled away, and the design is the show.
    drawing.current?.scrollIntoView({ block: 'nearest' });
    if (reducedMotion()) {
      setRps(target);
      return;
    }
    const [a, b] = [toSlider(from), toSlider(target)];
    const started = performance.now();
    setRamping(true);
    const tick = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - started) / RAMP_MS));
      setRps(t < 1 ? fromSlider(a + (b - a) * t) : target);
      if (t < 1) frame.current = requestAnimationFrame(tick);
      else setRamping(false);
    };
    frame.current = requestAnimationFrame(tick);
  };

  const show = (next: Design, hash: string) => {
    stop();
    setDesign(next);
    setRps(START_RPS);
    setFixes(0);
    setGuess(undefined);
    setRevealed(false);
    setMessage(undefined);
    setPasting(false);
    window.history.replaceState(null, '', hash);
  };

  const applyFix = () => {
    if (!fix) return;
    const loaded = load(fix.source);
    if (!loaded.ok) return;
    stop();
    // The traffic stays where it is: the design now holds it, or the next component gives out.
    setDesign({ ...loaded, system: design.system });
    setFixes(fixes + 1);
    window.history.replaceState(null, '', encodeShareHash(loaded.source));
  };

  const editorHref = `../app/${encodeShareHash(design.source)}`;
  /** The same, on its Results, where the fix plan is (src/fixplan). */
  const planHref = `../app/?view=results${encodeShareHash(design.source)}`;

  return (
    <div className="flex min-h-[100dvh] flex-col bg-paper">
      <Header base="../" actions={<AccountMenu account={account} />} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:py-12">
        <h1 className="font-display text-[clamp(2rem,5vw,3.25rem)] font-extrabold leading-[1.05] tracking-[-0.02em] text-ink">What breaks first?</h1>
        <p className="mt-3 max-w-2xl text-ink/80">
          Every system has one part that gives out before the rest. Pick one, or paste your own diagram, and turn up the traffic until you find it.
        </p>

        <div role="group" aria-label="Systems" className="mt-6 flex flex-wrap gap-2">
          {SYSTEMS.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-pressed={design.system === s.id && !pasting}
              onClick={() => show(builtIn(s.id)!, `#system=${s.id}`)}
              className={`${outlineButton} aria-pressed:bg-ink aria-pressed:text-paper`}
            >
              {s.name}
            </button>
          ))}
          <button type="button" aria-pressed={pasting} aria-expanded={pasting} onClick={() => setPasting(!pasting)} className={`${outlineButton} aria-pressed:bg-ink aria-pressed:text-paper`}>
            <ClipboardPaste size={15} aria-hidden="true" />
            Paste your own
          </button>
        </div>

        {pasting && (
          <PasteForm
            onLoad={(loaded) => {
              track('break_own');
              show(loaded, encodeShareHash(loaded.source));
            }}
          />
        )}
        {message && (
          <p role="status" className="mt-3 text-sm text-muted">
            {message}
          </p>
        )}

        <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
          <section ref={drawing} aria-label="The design" className="scroll-mt-20 overflow-hidden rounded-brutal border-bw-2 border-ink bg-paper shadow-brutal-md">
            <h2 className="border-b-bw-1 border-ink bg-surface px-4 py-2 text-sm font-bold text-ink">{title}</h2>
            <div className="h-[300px] sm:h-[520px]">
              <Suspense fallback={<p className="p-4 text-sm text-muted">Drawing the design…</p>}>
                <BreakerCanvas diagram={design.diagram} analysis={analysis} />
              </Suspense>
            </div>
          </section>

          <div className="grid content-start gap-5">
            <section aria-label="Traffic" className={card}>
              <label className="block">
                <span className={eyebrow}>Requests a second</span>
                <output className="block font-display text-4xl font-extrabold tabular-nums text-ink" data-testid="break-rps">
                  {shortRps(rps)}
                </output>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.002}
                  value={toSlider(rps)}
                  aria-valuetext={`${shortRps(rps)} requests a second`}
                  onChange={(e) => {
                    stop();
                    setRps(fromSlider(Number(e.target.value)));
                  }}
                  className="mt-2 w-full accent-ink"
                />
              </label>
              <Verdict broken={broken} first={first} rps={rps} title={title} guess={fixes === 0 ? order.find((l) => l.id === guess) : undefined} />
              <div className="mt-4 grid gap-2">
                {!broken && first && (
                  <button type="button" disabled={ramping} onClick={() => rampTo(first.rps * 1.04, rps)} className={`${primaryButton} justify-center`}>
                    <Zap size={15} aria-hidden="true" />
                    {ramping ? 'Sending traffic…' : 'Send traffic until it breaks'}
                  </button>
                )}
                {broken && fix && (
                  <button type="button" onClick={applyFix} className={`${primaryButton} justify-center`}>
                    <Wrench size={15} className="shrink-0" aria-hidden="true" />
                    {fix.label}
                  </button>
                )}
                {broken && first && <ShareResult text={shareText(title, first)} hash={design.asWritten ? `#system=${design.system}` : encodeShareHash(design.source)} />}
                {(fixes > 0 || broken) && (
                  <button
                    type="button"
                    onClick={() => {
                      const back = design.system ? builtIn(design.system) : undefined;
                      if (back) show(back, `#system=${back.system}`);
                      else {
                        stop();
                        setRps(START_RPS);
                        setGuess(undefined);
                        setRevealed(false);
                      }
                    }}
                    className={`${outlineButton} justify-center`}
                  >
                    <RotateCcw size={15} aria-hidden="true" />
                    Start over
                  </button>
                )}
              </div>
              <p className="mt-3 text-sm text-muted" data-testid="break-cost">
                {formatUsd(analysis.totalCostUsd)}{fixes > 0 ? `, after ${fixes} ${fixes === 1 ? 'change' : 'changes'}` : ''}
              </p>
            </section>

            {order.length > 1 && !revealed && (
              <section aria-labelledby="break-guess" className={card}>
                <h2 id="break-guess" className="text-sm font-bold text-ink">
                  Which one goes first? Take a guess
                </h2>
                <div className="mt-2 flex flex-wrap gap-2">
                  {guesses.map((n) => (
                    <button key={n.id} type="button" aria-pressed={guess === n.id} onClick={() => setGuess(n.id)} className={`${outlineButton} max-w-full aria-pressed:bg-pop-yellow aria-pressed:text-on-accent`}>
                      <span className="truncate">{n.name}</span>
                    </button>
                  ))}
                </div>
              </section>
            )}
            {order.length > 0 && revealed && (
              <section aria-labelledby="break-order" className={card}>
                <h2 id="break-order" className="text-sm font-bold text-ink">
                  What gives out, in order
                </h2>
                <ol className="mt-2 grid gap-1.5 text-sm">
                  {order.slice(0, 5).map((l, i) => (
                    <li key={l.id} className="flex items-baseline justify-between gap-3">
                      <span className={`min-w-0 truncate ${rps >= l.rps ? 'font-bold text-red-700 dark:text-red-300' : 'text-ink'}`}>
                        {i + 1}. {l.name}
                      </span>
                      <span className="shrink-0 tabular-nums text-muted">{shortRps(l.rps)}/s</span>
                    </li>
                  ))}
                </ol>
              </section>
            )}
          </div>
        </div>

        <section aria-label="Next" className={`mt-10 grid gap-5 sm:grid-cols-2 ${billingEnabled ? 'lg:grid-cols-3' : ''}`}>
          {billingEnabled && (
            <a href={planHref} data-testid="break-plan" className="group rounded-brutal border-bw-2 border-ink bg-pop-lilac/20 p-5 shadow-brutal-md">
              <span className="flex items-center gap-2 font-display text-xl font-bold text-ink">
                <Wrench size={18} aria-hidden="true" /> Get its fix plan <ArrowRight size={18} aria-hidden="true" />
              </span>
              <span className="mt-1 block text-sm text-ink/80">Everything to change to hold up to ×10 the traffic, with what each change costs and risks. The first fix is free to see.</span>
            </a>
          )}
          <a href={editorHref} className="group rounded-brutal border-bw-2 border-ink bg-pop-yellow/20 p-5 shadow-brutal-md">
            <span className="flex items-center gap-2 font-display text-xl font-bold text-ink">
              <PenLine size={18} aria-hidden="true" /> Redesign it in the editor <ArrowRight size={18} aria-hidden="true" />
            </span>
            <span className="mt-1 block text-sm text-ink/80">Add a cache, a queue or a second region, and set the latency and cost it must hold.</span>
          </a>
          <a href="../practice/" className="group rounded-brutal border-bw-2 border-ink bg-pop-pink/15 p-5 shadow-brutal-md">
            <span className="flex items-center gap-2 font-display text-xl font-bold text-ink">
              Practise on real problems <ArrowRight size={18} aria-hidden="true" />
            </span>
            <span className="mt-1 block text-sm text-ink/80">System design problems with tests that tell you whether your design holds.</span>
          </a>
        </section>

        <p className="mt-8 max-w-3xl text-sm text-muted">
          These are estimates from what each kind of component typically handles, not a load test of a real system. A component is broken when it reaches 100% of what it can
          take.{' '}
          <a href="../docs/model/" className="font-semibold underline underline-offset-2">
            How the simulation works
          </a>
          . Diagrams you paste stay in your browser.
        </p>
      </main>
      <Footer base="../" />
    </div>
  );
}

/** Whether the design holds, in a sentence; announced when that changes, not on every step of the slider. */
function Verdict({ broken, first, rps, title, guess }: { broken: boolean; first?: { name: string; rps: number }; rps: number; title: string; guess?: { name: string } }) {
  if (!first)
    return (
      <p className="mt-3 text-sm text-ink">
        Nothing here has a limit the simulation knows. Name the components by what they run on, such as PostgreSQL, Redis or a REST API.
      </p>
    );
  return (
    <div className="mt-3">
      <p role="status" data-testid="break-verdict" className={`font-bold ${broken ? 'text-red-700 dark:text-red-300' : 'text-ink'}`}>
        {broken ? `${first.name} broke first.${guess ? (guess.name === first.name ? ' You called it.' : ` You said ${guess.name}.`) : ''}` : `${title} is holding.`}
      </p>
      <p className="mt-0.5 text-sm text-ink/80">
        {broken
          ? `It reaches its limit at ${shortRps(first.rps)} requests a second.`
          : `Every component keeps up with ${shortRps(rps)} requests a second.`}
      </p>
    </div>
  );
}

function PasteForm({ onLoad }: { onLoad: (loaded: Extract<Loaded, { ok: true }>) => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const loaded = load(text);
    if (loaded.ok) onLoad(loaded);
    else setError(loaded.message);
  };
  return (
    <form onSubmit={submit} className={`mt-4 ${card}`}>
      <label htmlFor="break-paste" className="block text-sm font-bold text-ink">
        A Mermaid flowchart or sequence diagram, or Proschi text
      </label>
      <textarea
        id="break-paste"
        rows={8}
        spellCheck={false}
        autoFocus
        value={text}
        placeholder={PLACEHOLDER}
        aria-describedby="break-paste-help"
        aria-invalid={error ? true : undefined}
        onChange={(e) => {
          setText(e.target.value);
          setError(undefined);
        }}
        className={`${field} mt-2 w-full font-mono`}
      />
      <p id="break-paste-help" className="mt-1 text-xs text-muted">
        Name components by what they run on (PostgreSQL, Redis, Kafka). Without traffic in the diagram, every connection gets each request once.
      </p>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
      <button type="submit" className={`${primaryButton} mt-3`}>
        Load it
      </button>
    </form>
  );
}

/** The device's share sheet where there is one, else the result and its link on the clipboard. */
function ShareResult({ text, hash }: { text: string; hash: string }) {
  const [copied, setCopied] = useState(false);
  const [link, setLink] = useState<string>();
  useEffect(() => setCopied(false), [text]);
  const share = async () => {
    track('break_share');
    const url = `${window.location.origin}${window.location.pathname}${hash}`;
    if (typeof navigator.share === 'function' && window.matchMedia('(pointer: coarse)').matches) {
      // Closed without sharing: nothing to say.
      await navigator.share({ text, url }).catch(noop);
      return;
    }
    try {
      await navigator.clipboard.writeText(`${text} ${url}`);
      setCopied(true);
    } catch {
      setLink(`${text} ${url}`);
    }
  };
  return (
    <>
      <button type="button" onClick={() => void share()} className={`${outlineButton} justify-center`}>
        {copied ? <Check size={15} aria-hidden="true" /> : <Share2 size={15} aria-hidden="true" />}
        {copied ? 'Copied: paste it anywhere' : 'Share the result'}
      </button>
      {/* Outside the button: a status inside it would take away the button's name. */}
      <span role="status" className="sr-only">
        {copied ? 'Copied the result and its link' : ''}
      </span>
      {link && <textarea readOnly aria-label="The result to copy" rows={3} value={link} onFocus={(e) => e.target.select()} className={`${field} w-full text-xs`} />}
    </>
  );
}
