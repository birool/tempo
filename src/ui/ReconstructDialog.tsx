import { T, t, tn } from '../i18n';
import { useState } from 'preact/hooks';
import { saveReconstruction } from '../actions';
import { findOverlaps, fmtDayLong, fmtDuration, MIN } from '../core/time';
import { isFirm, reconstruct, type Basis, type Proposed } from '../core/reconstruct';
import { useModal } from './dialog';
import { entryName } from './helpers';
import { useData, useNow, useUi } from './hooks';
import { Icon } from './icons';
import { MOD } from './TimerCard';
import { ui } from './ui-state';

const pad = (n: number) => String(n).padStart(2, '0');
const clockOf = (ts: number) => `${pad(new Date(ts).getHours())}:${pad(new Date(ts).getMinutes())}`;
const withClock = (ref: number, v: string): number | null => {
  const m = /^(\d{2}):(\d{2})$/.exec(v);
  if (!m) return null;
  const d = new Date(ref);
  d.setHours(Number(m[1]), Number(m[2]), 0, 0);
  return d.getTime();
};
const BASIS: Record<Basis, string> = { stated: T('you said'), approx: T('about'), suggested: T('suggested') };

interface Row extends Proposed { include: boolean; sure: boolean }

export function ReconstructDialog() {
  const { reconstruct: target } = useUi();
  if (!target) return null;
  return <Dialog key={target.n} day={target.day} text={target.text ?? ''} />;
}

function Dialog({ day, text: initial }: { day: number; text: string }) {
  const s = useData();
  const now = useNow(60_000);
  const close = () => ui.set({ reconstruct: null });
  const m = useModal(close);
  const [text, setText] = useState(initial);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [notes, setNotes] = useState<string[]>([]);

  const build = () => {
    const r = reconstruct(text, { day, now, categories: s.categories(), entries: s.entries() });
    setNotes(r.notes);
    setRows(r.items.map((p) => ({
      ...p,
      // Rows that would collide with something already recorded start switched off: nothing is overwritten by default.
      include: findOverlaps(s.entries(), { id: '', start: p.start, end: p.end }, now).every((o) => o.ms < 5 * MIN),
      sure: isFirm(p),
    })));
  };
  const patch = (id: string, p: Partial<Row>) => setRows((list) => (list ?? []).map((r) => (r.id === id ? { ...r, ...p } : r)));
  const chosen = (rows ?? []).filter((r) => r.include);
  const guessed = chosen.filter((r) => !r.sure).length;

  const save = () => {
    if (!chosen.length) return;
    saveReconstruction(chosen.map((r) => ({ p: r, sure: r.sure })));
    close();
  };

  return (
    <dialog class="sheet wide" ref={m.ref} onCancel={m.onCancel} onClick={m.onClick} aria-labelledby="rc-title">
      <div class="dlg" onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); rows ? save() : build(); } }}>
        <header class="dlg-head">
          <h2 id="rc-title">{t('Recall your day')}</h2>
          <button type="button" class="icon-btn" aria-label={t('Close')} onClick={close}><Icon name="x" /></button>
        </header>
        <p class="sub">{t('{fmtDayLong}. Say what you did, in order, with a time or two. Tempo spaces out the rest, marks every guess, and saves nothing until you confirm.', { fmtDayLong: fmtDayLong(day) })}</p>
        <div class="field">
          <label for="rc-text">{t('What happened')}</label>
          <textarea
            id="rc-text" class="ctl" rows={5} maxLength={3000} value={text} autoFocus
            placeholder={t('Left home around 11:30, went to the mosque, visited the hospital, had breakfast, then the dentist. Got home about 17:30.')}
            onInput={(e) => setText(e.currentTarget.value)}
          />
          <div class="rc-actions">
            <button type="button" class="btn primary" onClick={build} disabled={!text.trim()}>{rows ? t('Update the timeline') : t('Build a timeline')} <kbd class="on-accent">{MOD} ↵</kbd></button>
          </div>
        </div>

        {notes.length > 0 && <ul class="rc-notes">{notes.map((n) => <li key={n}>{n}</li>)}</ul>}

        {rows && rows.length > 0 && (
          <>
            <h3 class="eyebrow">{t('Proposed timeline · check it, change anything')}</h3>
            <ul class="rc-rows">
              {rows.map((r) => {
                const over = findOverlaps(s.entries(), { id: '', start: r.start, end: r.end }, now).filter((o) => o.ms >= 5 * MIN)[0];
                return (
                  <li key={r.id} class={`rc-row${r.include ? '' : ' off'}`}>
                    <label class="check-inline rc-inc"><input type="checkbox" checked={r.include} aria-label={t('Include {title}', { title: r.title })} onChange={(e) => patch(r.id, { include: e.currentTarget.checked })} /></label>
                    <div class="rc-main">
                      <input class="ctl rc-title" type="text" aria-label={t('Activity')} maxLength={80} value={r.title} onInput={(e) => patch(r.id, { title: e.currentTarget.value })} />
                      <select class="ctl select-ctl" aria-label={t('Category')} value={r.categoryId ?? ''} onChange={(e) => patch(r.id, { categoryId: e.currentTarget.value || null })}>
                        <option value="">{t('No category')}</option>
                        {s.categories().map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    </div>
                    <div class="rc-times">
                      <input class="ctl mono" type="time" aria-label={t('{title} start', { title: r.title })} value={clockOf(r.start)} onInput={(e) => { const tsk = withClock(r.start, e.currentTarget.value); if (tsk !== null) patch(r.id, { start: tsk, startBasis: 'stated', sure: false }); }} />
                      <span class="dash">{t('to')}</span>
                      <input class="ctl mono" type="time" aria-label={t('{title} end', { title: r.title })} value={clockOf(r.end)} onInput={(e) => { const tsk = withClock(r.end, e.currentTarget.value); if (tsk !== null) patch(r.id, { end: tsk, endBasis: 'stated', sure: false }); }} />
                      <span class="sub mono">{r.end > r.start ? fmtDuration(r.end - r.start) : t('check times')}</span>
                    </div>
                    <div class="rc-meta">
                      <span class={`basis ${r.startBasis}`} title={t('Where the start time came from')}>{t('start {v}', { v: t(BASIS[r.startBasis]) })}</span>
                      <span class={`basis ${r.endBasis}`} title={t('Where the end time came from')}>{t('end {v}', { v: t(BASIS[r.endBasis]) })}</span>
                      <label class="check-inline"><input type="checkbox" checked={r.sure} onChange={(e) => patch(r.id, { sure: e.currentTarget.checked })} /> <span>{t('I’m sure of these times')}</span></label>
                      {over && <span class="warn-text"><Icon name="alert" size={12} /> {t('Overlaps {entryName}, so it is off', { entryName: entryName(over.entry) })}</span>}
                    </div>
                  </li>
                );
              })}
            </ul>
            <footer class="dlg-foot">
              <span class="sub small">{guessed ? t('{guessed} of {total} will be saved as estimates (≈).', { guessed, total: chosen.length }) : t('All will be saved as confirmed.')}</span>
              <span class="spacer" />
              <button type="button" class="btn ghost" onClick={close}>{t('Cancel')}</button>
              <button type="button" class="btn primary" disabled={!chosen.length} onClick={save}>{tn(chosen.length, 'Add {n} entry', 'Add {n} entries')}</button>
            </footer>
          </>
        )}
      </div>
    </dialog>
  );
}

