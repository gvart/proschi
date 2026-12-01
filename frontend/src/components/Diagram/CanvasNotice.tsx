import { MOD_KEY } from '../Playground/modKey';

const UNDO_HINT = `; ${MOD_KEY}+Z undoes.`;

/**
 * A canvas notice ("Deleted …; ⌘+Z undoes."). One about an edit that can be undone has an Undo button beside it: on a
 * touch screen, with no keys to press, the button stands in for the hint.
 */
export function CanvasNotice({ text, onUndo }: { text: string; onUndo?: () => void }) {
  const hinted = text.endsWith(UNDO_HINT);
  const undoable = !!onUndo && hinted;
  // No keys on a touch screen: the hint goes (the button, when there is one, stands in for it).
  const touch = hinted && window.matchMedia('(pointer: coarse)').matches;
  return (
    <div className="flex items-center overflow-hidden rounded-sm border-bw-1 border-ink bg-ink text-xs font-semibold text-paper shadow-brutal-sm">
      <p role="status" className="px-3 py-1.5">
        {touch ? `${text.slice(0, -UNDO_HINT.length)}.` : text}
      </p>
      {undoable && (
        <button
          type="button"
          onClick={(e) => {
            // The button goes with the notice: the canvas keeps the keys.
            e.currentTarget.closest<HTMLElement>('[data-canvas-focus]')?.focus({ preventScroll: true });
            onUndo();
          }}
          className="self-stretch border-l-bw-1 border-paper/40 px-3 underline-offset-2 hover:underline [@media(pointer:coarse)]:min-h-11">
          Undo
        </button>
      )}
    </div>
  );
}
