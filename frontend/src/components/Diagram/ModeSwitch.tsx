import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { Code2, Shapes } from 'lucide-react';
import { MOD_KEY } from '../Playground/modKey';
import { isModeShortcut, useEditorMode, type EditorMode } from './editorMode';

const MODES: { id: EditorMode; label: string; title: string; Icon: typeof Code2 }[] = [
  { id: 'code', label: 'Code', title: 'Code: write Proschi, with the diagram beside it to look at', Icon: Code2 },
  { id: 'visual', label: 'Visual', title: 'Visual: build on the canvas; the code is there to look at', Icon: Shapes },
];

interface ModeSwitchProps {
  /** Icons only (phones, a crowded bar); the names stay for screen readers. */
  compact?: boolean;
  /** Problems in the code, counted on Code while Visual hides them. */
  problems?: number;
  className?: string;
}

/**
 * The Code | Visual switch (editorMode.ts). It also answers Ctrl/Cmd+\, so a
 * page shows one at a time.
 */
/** Gives the canvas shown the keys, unless something else (not the switch, not the code going away) has them. */
function canvasTakesKeys() {
  // The code's text selection stays behind in the hidden editor, and Safari types into it even with the focus
  // elsewhere: a key the canvas doesn't use would edit the code. Let it go.
  const selection = window.getSelection();
  const anchor = selection?.anchorNode;
  const at = anchor && (anchor instanceof Element ? anchor : anchor.parentElement);
  if (at && at.getClientRects().length === 0) selection.removeAllRanges();
  // Unless something else took the focus meanwhile (the command bar the canvas's A opened); the code editor,
  // which a switch to Code just before may have focused, is going away.
  const active = document.activeElement as HTMLElement | null;
  if (active && active !== document.body && !active.closest('[data-mode-switch], .cm-editor') && active.getClientRects().length > 0) return;
  const canvas = [...document.querySelectorAll<HTMLElement>('[data-canvas-focus]')].find((el) => el.getClientRects().length > 0);
  canvas?.focus({ preventScroll: true });
}

export default function ModeSwitch({ compact = false, problems = 0, className = '' }: ModeSwitchProps) {
  const [mode, setEditorMode] = useEditorMode();
  /** A switch to Visual made here, whose canvas is to take the keys once it is drawn. */
  const toVisual = useRef(false);
  /** Switches, and in Visual gives the canvas the keys: the button or the hidden code would keep them otherwise. */
  const setMode = useCallback(
    (next: EditorMode) => {
      // Already there (Visual clicked in Visual): nothing is drawn anew, so the canvas takes the keys now.
      if (next === mode) {
        toVisual.current = false;
        if (next === 'visual') canvasTakesKeys();
        return;
      }
      toVisual.current = next === 'visual';
      setEditorMode(next);
    },
    [mode, setEditorMode],
  );
  // As Visual's render is committed, before the next key: not a frame after the click, which may come before it and
  // focus the canvas Code mode shows, about to be replaced.
  useLayoutEffect(() => {
    if (mode !== 'visual' || !toVisual.current) return;
    toVisual.current = false;
    canvasTakesKeys();
  }, [mode]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isModeShortcut(e)) return;
      e.preventDefault();
      setMode(mode === 'code' ? 'visual' : 'code');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, setMode]);

  return (
    <div role="radiogroup" aria-label="Editor mode" data-tour="mode" data-mode-switch className={`inline-flex shrink-0 rounded-sm border-bw-1 border-ink bg-paper p-0.5 ${className}`}>
      {MODES.map(({ id, label, title, Icon }) => {
        const badge = id === 'code' && mode === 'visual' && problems > 0;
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={mode === id}
            onClick={() => setMode(id)}
            title={`${title} (${MOD_KEY}+\\ switches)`}
            className={`relative inline-flex items-center gap-1 rounded-[2px] px-2 py-1 text-xs font-semibold ${mode === id ? 'bg-ink text-paper' : 'text-ink hover:bg-ink/5'}`}
          >
            <Icon size={14} aria-hidden="true" />
            <span className={compact ? 'sr-only' : ''}>{label}</span>
            {badge && (
              <span className="rounded-full bg-fail px-1 font-mono text-[10px] leading-4 text-on-accent" aria-label={`${problems} ${problems === 1 ? 'problem' : 'problems'}`}>
                {problems}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
