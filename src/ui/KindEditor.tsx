import { adjustKind, removeKind } from '../actions';
import { secondaryOutsidePrimaryMs } from '../core/sessions';
import { fmtDuration, fmtTime, MIN } from '../core/time';
import { useData, useNow } from './hooks';
import { Icon } from './icons';

/**
 * A small inline editor for a context or a secondary activity: nudge when it began or ended, or remove it. It never
 * opens a form or a date picker, and nothing here can change primary time.
 */
export function KindEditor({ id, onClose }: { id: string; onClose: () => void }) {
  const s = useData();
  const now = useNow(15_000);
  const e = s.snap.entries[id];
  if (!e || e.deleted || !e.kind) return null;
  const running = e.end === null;
  const label = e.kind === 'context' ? 'Context' : 'Alongside';
  const outside = e.kind === 'secondary' ? secondaryOutsidePrimaryMs(e, s.entries(), now) : 0;
  const nudge = (which: 'start' | 'end', by: number) => {
    const start = which === 'start' ? e.start + by * MIN : e.start;
    adjustKind(id, start, which === 'end' ? (e.end as number) + by * MIN : e.end);
  };
  return (
    <section class="card kind-edit panel" aria-label={`${label}: ${e.title}`}>
      <header class="cu-head">
        <h3 class="eyebrow">{label}</h3>
        <button type="button" class="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" /></button>
      </header>
      <p><strong>{e.title}</strong> <span class="sub small">{e.kind === 'context' ? 'Not counted as time.' : 'Adds no time.'}</span></p>
      <p class="mono">{fmtTime(e.start)}–{running ? 'now' : fmtTime(e.end as number)} · {fmtDuration((e.end ?? now) - e.start)}</p>
      <div class="cu-controls">
        <span class="cu-step" role="group" aria-label="Start time">
          <span class="sub small">Start</span>
          {[-10, -5, 5, 10].map((d) => <button key={d} type="button" class="mini" onClick={() => nudge('start', d)}>{d > 0 ? `+${d}` : `−${-d}`}m</button>)}
        </span>
        {!running && (
          <span class="cu-step" role="group" aria-label="End time">
            <span class="sub small">End</span>
            {[-10, -5, 5, 10].map((d) => <button key={d} type="button" class="mini" onClick={() => nudge('end', d)}>{d > 0 ? `+${d}` : `−${-d}`}m</button>)}
          </span>
        )}
      </div>
      {outside >= 5 * MIN && <p class="sub small">{fmtDuration(outside)} of this has no main activity beside it.</p>}
      <footer class="cu-foot">
        <button type="button" class="btn ghost" onClick={() => { removeKind(id); onClose(); }}><Icon name="trash" size={14} /> Remove</button>
        <span class="spacer" />
        <button type="button" class="btn primary" onClick={onClose}>Done</button>
      </footer>
    </section>
  );
}
