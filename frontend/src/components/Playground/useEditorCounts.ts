import { useCallback, useEffect, useState } from 'react';
import type { AccountState } from '../../practice/useAccount';
import { track } from '../../services/metrics';
import type { EditorMode } from '../Diagram/editorMode';

/**
 * The editor's anonymous usage counts (services/metrics.ts, docs/PRIVACY.md
 * "Usage counts"): that it was opened and edited, whether signed in or as a
 * guest, and in which mode. Who is only one of two words and only once it is
 * known; each session counts for the one it was first. Returns what to call
 * on each edit.
 */
export function useEditorCounts(status: AccountState['status'], mode: EditorMode): () => void {
  const [edited, setEdited] = useState(false);
  const who = status === 'signed-in' ? 'member' : status === 'signed-out' ? 'guest' : null;

  useEffect(() => track('editor_open', { once: 'session' }), []);
  useEffect(() => {
    if (who) track(`editor_open_${who}`, { once: 'session', key: 'editor_open:who' });
  }, [who]);
  useEffect(() => {
    if (who && edited) track(`editor_edit_${who}`, { once: 'session', key: 'editor_edit:who' });
  }, [who, edited]);

  return useCallback(() => {
    track('editor_first_edit', { once: 'browser' });
    track(`editor_edit_${mode}`, { once: 'session' });
    setEdited(true);
  }, [mode]);
}
