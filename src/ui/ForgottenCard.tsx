import { useEffect } from 'preact/hooks';
import { detectForgotten } from '../core/forgotten';
import { lastSeen } from '../core/persist';
import { useData, useNow, useUi } from './hooks';
import { isSnoozed, useQuiet } from './quiet';
import { ui } from './ui-state';

/**
 * A timer that looks forgotten opens the catch-up right where it is, already inline: no extra button, no window.
 * The question itself ("Still going?", "Yes, still on it") lives in the catch-up card (CatchUpInline). Nothing
 * changes until something is chosen; "Yes, still on it" hides it for 90 minutes.
 */
export function ForgottenCard() {
  const s = useData();
  const now = useNow(60_000);
  const { catchUp } = useUi();
  useQuiet();
  const f = detectForgotten(s.entries(), s.running(), now, lastSeen(), s.categories());
  const id = f && !isSnoozed(f.entry.id, now) ? f.entry.id : null;
  useEffect(() => {
    if (id && !catchUp) ui.openCatchUp(id, null, true);
  }, [id, !!catchUp]);
  return null;
}
