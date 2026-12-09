import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { confirmCatchUp, finishAndSwitch } from '../actions';
import { store } from '../app';
import { addItem, catchUpPlan, changeMinutes, fromWords, layout, lengthOptions, moveItem, removeItem, setOriginMinutes, setItemMinutes, shiftStart, startCatchUp, summaryLines, type CatchUpState, type NewItem, type Row } from '../core/catchup';
import { pickerItems, type PickItem } from '../core/picker';
import { guessCategory, reconstruct } from '../core/reconstruct';
import { todayKey } from '../core/tasks';
import { MIN, fmtDuration, fmtTime, startOfDay } from '../core/time';
import type { Task } from '../core/types';
import { pickerLang } from './ActivityPicker';
import { useModal } from './dialog';
import { catColor } from './helpers';
import { useData, useUi } from './hooks';
import { Icon } from './icons';
import { ui } from './ui-state';
import { dictate, voiceSupported } from './voice';

export function CatchUpSheet() {
  const { catchUp } = useUi();
  if (!catchUp) return null;
  const origin = store.snap.entries[catchUp.entryId];
  if (!origin || origin.end !== null) return null;
  return <Sheet key={catchUp.n} entryId={catchUp.entryId} pending={catchUp.pending} />;
}

/** A clock time, with the weekday when it is not the same calendar day as `ref` (a catch-up can cross midnight). */
const clock = (ts: number, ref: number): string =>
  new Date(ts).toDateString() === new Date(ref).toDateString() ? fmtTime(ts) : `${fmtTime(ts)} ${new Date(ts).toLocaleDateString([], { weekday: 'short' })}`;

const nudges = [-10, -5, 5, 10];

function Sheet({ entryId, pending }: { entryId: string; pending: NonNullable<ReturnType<typeof useUi>['catchUp']>['pending'] }) {
  const s = useData();
  const close = () => ui.set({ catchUp: null });
  const m = useModal(close);
  const origin = store.snap.entries[entryId];
  // The period is fixed when the sheet opens, so nothing slides under your finger.
  const now0 = useRef(Date.now()).current;
  const [st, setSt] = useState<CatchUpState>(() => startCatchUp(s.entries(), origin, s.categories(), now0));
  const [custom, setCustom] = useState(false);
  const [startOpen, setStartOpen] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [notes, setNotes] = useState<string[]>([]);
  const [listening, setListening] = useState(false);
  const [micError, setMicError] = useState('');
  const stopMic = useRef<(() => void) | null>(null);
  useEffect(() => () => stopMic.current?.(), []);

  const lay = layout(st);
  const plan = catchUpPlan(st);
  const lines = summaryLines(st);
  const room = Math.floor((st.limit - origin.start) / MIN);
  const cat = s.category(origin.categoryId);
  const edit = (f: (x: CatchUpState) => CatchUpState) => setSt((x) => f(x));
  const add = (n: NewItem) => edit((x) => addItem(x, n, s.entries(), s.categories()));

  const place = (words = text) => {
    if (!words.trim()) return;
    const r = reconstruct(words, { day: startOfDay(origin.start), now: now0, categories: s.categories(), entries: s.entries() });
    const out = fromWords(st, r.items, s.categories(), s.entries());
    setSt(out.st);
    setNotes([...r.notes.filter((n) => !/spaced out/.test(n)), ...out.notes]);
  };
  const talk = () => {
    if (listening) {
      stopMic.current?.();
      return;
    }
    setMicError('');
    let heard = '';
    setListening(true);
    stopMic.current = dictate(
      (t) => { heard = t; setText(t); },
      (problem) => {
        setListening(false);
        stopMic.current = null;
        if (problem) setMicError(problem);
        else if (heard) place(heard);
      },
    );
  };

  const usualMin = st.usual ? Math.round(st.usual.ms / MIN) : null;
  const slide = room > 180 ? 5 : 1;

  return (
    <dialog class="sheet catchup" ref={m.ref} onCancel={m.onCancel} onClick={m.onClick} aria-labelledby="cu-title">
      <div class="dlg">
        <header class="dlg-head">
          <h2 id="cu-title">Smart catch-up</h2>
          <button type="button" class="icon-btn" aria-label="Close without saving" onClick={close}><Icon name="x" /></button>
        </header>

        {pending && (
          <div class="cu-pending">
            <span>You were about to start <strong>{pending.title || 'something new'}</strong>.</span>
            <button type="button" class="btn sm primary-soft" onClick={() => finishAndSwitch(entryId, pending)}>I just finished it. Switch now</button>
          </div>
        )}

        {/* 1. the activity that was left running */}
        <section class="cu-card" aria-labelledby="cu-q">
          <div class="cu-who">
            <span class="swatch lg" style={{ background: catColor(cat) }} />
            <strong>{origin.title || 'This timer'}</strong>
            <span class="sub small">started {clock(origin.start, now0)} · recorded {fmtDuration(now0 - origin.start)}</span>
          </div>
          <h3 id="cu-q" class="cu-q">When did this activity actually end?</h3>
          <div class="tr-chips cu-lengths" role="group" aria-label="How long it really lasted">
            {lengthOptions(st).map((min) => (
              <button key={min} type="button" class={`chip${st.originMinutes === min ? ' on' : ''}${usualMin === min ? ' usual' : ''}`} aria-pressed={st.originMinutes === min} onClick={() => { edit((x) => setOriginMinutes(x, min)); setCustom(false); }}>
                {min < 60 ? `${min} min` : `${min / 60} h`}{usualMin === min ? ' · usual' : ''}
              </button>
            ))}
            <button type="button" class={`chip${custom ? ' on' : ''}`} aria-pressed={custom} onClick={() => setCustom(!custom)}>Other…</button>
          </div>
          {custom && (
            <div class="cu-custom">
              <label for="cu-min" class="sub small">Minutes</label>
              <input id="cu-min" class="ctl mono" type="number" inputMode="numeric" min={1} max={room} value={st.originMinutes} onInput={(e) => { const v = Number(e.currentTarget.value); if (v > 0) edit((x) => setOriginMinutes(x, v)); }} />
            </div>
          )}
          <p class="cu-end" aria-live="polite">
            Ended at <strong class="mono">{clock(lay.originEnd, now0)}</strong> · {fmtDuration(st.originMinutes * MIN)}
            {!st.originFirm && <span class="est-tag" title="Tempo’s guess. Tap a length to set it yourself.">{st.usual ? (st.usual.from === 'history' ? 'your usual' : 'typical') : 'a guess'}</span>}
          </p>
          <div class="cu-fine">
            <label class="sr" for="cu-slide">Fine-tune how long it lasted</label>
            <span class="sub small">Fine-tune</span>
            <input id="cu-slide" class="cu-slider" type="range" min={1} max={room} step={slide} value={st.originMinutes} onInput={(e) => edit((x) => setOriginMinutes(x, Number(e.currentTarget.value)))} aria-valuetext={`${st.originMinutes} minutes, ending ${fmtTime(lay.originEnd)}`} />
          </div>
          {st.limit < now0 && <p class="sub small">Another entry starts at {clock(st.limit, now0)}, so catching up stops there and that entry stays as it is.</p>}
        </section>

        {/* 2. what happened afterwards */}
        <section class="cu-card" aria-labelledby="cu-after">
          <h3 id="cu-after" class="cu-q">What did you do afterwards?</h3>
          <Suggestions st={st} onAdd={add} counts={st.items} />
        </section>

        {/* 3. the timeline they make */}
        {(lay.rows.length > 0) && (
          <ol class="cu-rows" aria-label="Reconstructed timeline">
            {lay.rows.map((r) => <RowView key={r.id} r={r} ref0={now0} open={startOpen === r.id} onToggle={() => setStartOpen(startOpen === r.id ? null : r.id)} edit={edit} count={st.items.length} index={st.items.findIndex((x) => x.id === r.item?.id)} />)}
          </ol>
        )}
        {lay.problems.map((p) => <p key={p} class="cu-problem" role="alert">{p}</p>)}

        <details class="cu-words">
          <summary>Or say what happened</summary>
          <label for="cu-text" class="sr">Tell me what happened</label>
          <textarea id="cu-text" class="ctl" rows={2} value={text} placeholder="Transport 20 minutes, then lunch, shopping for about 40 minutes, prayer at 13:30" onInput={(e) => setText(e.currentTarget.value)} />
          <div class="cu-say-row">
            {voiceSupported() && (
              <button type="button" class={`btn sm${listening ? ' primary' : ''}`} aria-pressed={listening} onClick={talk}>
                <Icon name="mic" size={14} /> {listening ? 'Listening… tap to finish' : 'Say it'}
              </button>
            )}
            <button type="button" class="btn sm primary-soft" disabled={!text.trim()} onClick={() => place()}>Add to the timeline</button>
          </div>
          {micError && <p class="sub small" role="alert">{micError}</p>}
          {notes.map((n) => <p key={n} class="sub small">{n}</p>)}
        </details>

        {/* 4. review, then one save */}
        <section class="cu-summary" aria-label="Summary of the period">
          <ul>
            {lines.map((l, i) => (
              <li key={i} class={l.unclassified ? 'unclassified' : ''}><span>{l.label}</span><span class="mono">{fmtDuration(l.ms)}</span></li>
            ))}
          </ul>
          <p class="cu-total">Total reconstructed period: <strong>{fmtDuration(plan.total)}</strong>{(plan.originEstimated || plan.create.some((c) => c.estimated)) ? ' · estimated times are marked as estimates' : ''}</p>
        </section>

        <footer class="dlg-foot">
          <button type="button" class="btn ghost" onClick={close}>Cancel</button>
          <span class="spacer" />
          <button type="button" class="btn primary" disabled={!lay.ok} onClick={() => confirmCatchUp(st, pending)}>
            {pending ? 'Save all and start' : 'Save all changes'}
          </button>
        </footer>
      </div>
    </dialog>
  );
}

/** One-tap choices: recent and usual for the hour first, then your open tasks, then a way to name something new. */
function Suggestions({ st, onAdd, counts }: { st: CatchUpState; onAdd: (n: NewItem) => void; counts: CatchUpState['items'] }) {
  const s = useData();
  const [q, setQ] = useState('');
  const at = st.origin.start + st.originMinutes * MIN;
  const after = counts.at(-1)?.title ?? st.origin.title;
  const r = useMemo(() => pickerItems(s.entries(), s.categories(), at, { lang: pickerLang(), after, query: q }), [at, after, q, store.getVersion()]);
  const tasks = useMemo(() => {
    const today = todayKey(st.now);
    const k = q.trim().toLowerCase();
    return s.tasks()
      .filter((t) => !t.done && (k ? t.title.toLowerCase().includes(k) : !t.day || t.day <= today))
      .sort((a, b) => Number(b.day === today) - Number(a.day === today) || a.order - b.order)
      .slice(0, k ? 4 : 3);
  }, [q, store.getVersion()]);
  const used = (title: string) => counts.filter((x) => x.title.toLowerCase() === title.toLowerCase()).length;
  const fromPick = (x: PickItem): NewItem => ({
    title: x.title,
    categoryId: x.categoryId ?? s.categories().find((c) => c.name === x.categoryName)?.id ?? null,
    ...(x.projectId ? { projectId: x.projectId } : {}),
    ...(x.typicalMin && x.source !== 'yours' ? { minutes: x.typicalMin } : {}),
  });
  const fromTask = (t: Task): NewItem => ({ title: t.title, categoryId: t.categoryId, taskId: t.id, ...(t.projectId ? { projectId: t.projectId } : {}), ...(t.estimate ? { minutes: t.estimate } : {}) });
  const custom = (text: string) => {
    const g = guessCategory(text, s.categories(), s.entries());
    onAdd({ title: text, categoryId: g.categoryId, ...(g.projectId ? { projectId: g.projectId } : {}) });
    setQ('');
  };
  const list = q.trim() ? [...r.matches] : r.suggested.slice(0, 7);
  const exact = !!q.trim() && list.some((x) => x.title.toLowerCase() === q.trim().toLowerCase());
  const c = (x: PickItem) => (x.categoryId ? s.category(x.categoryId) : s.categories().find((k) => k.name === x.categoryName));

  return (
    <div class="cu-choices">
      <div class="pk-chips" role="group" aria-label="Pick everything that happened, in order">
        {list.map((x) => {
          const n = used(x.title);
          const next = x.reason.startsWith('After');
          return (
            <button key={x.key} type="button" class={`pill pk-chip ${x.source}${next ? ' next' : ''}${n ? ' picked' : ''}`} title={x.reason} onClick={() => onAdd(fromPick(x))}>
              <span class="swatch" style={{ background: catColor(c(x)) }} />
              <span class="pill-main">{x.title}</span>
              {n > 0 ? <span class="pill-sub">× {n}</span> : next ? <span class="pill-sub">usually next</span> : null}
            </button>
          );
        })}
        {tasks.map((t) => (
          <button key={t.id} type="button" class="pill pk-chip task" title="Your task: the time is linked to it" onClick={() => onAdd(fromTask(t))}>
            <Icon name="check" size={13} />
            <span class="pill-main">{t.title}</span>
            <span class="pill-sub">task{counts.some((x) => x.taskId === t.id) ? ' ✓' : ''}</span>
          </button>
        ))}
      </div>
      <div class="cu-custom">
        <label class="sr" for="cu-search">Search or add a new activity</label>
        <input
          id="cu-search" class="ctl" type="text" maxLength={80} placeholder="Search, or + New activity" value={q} autocomplete="off"
          onInput={(e) => setQ(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && q.trim()) { e.preventDefault(); const hit = list.find((x) => x.title.toLowerCase() === q.trim().toLowerCase()); if (hit) { onAdd(fromPick(hit)); setQ(''); } else custom(q.trim()); } }}
        />
        {q.trim() && !exact && <button type="button" class="btn sm primary-soft" onClick={() => custom(q.trim())}><Icon name="plus" size={13} /> New: “{q.trim()}”</button>}
      </div>
    </div>
  );
}

function RowView({ r, ref0, open, onToggle, edit, count, index }: { r: Row; ref0: number; open: boolean; onToggle: () => void; edit: (f: (x: CatchUpState) => CatchUpState) => void; count: number; index: number }) {
  const s = useData();
  if (r.kind === 'gap') {
    return (
      <li class="cu-row gap">
        <span class="cu-when mono">{clock(r.start, ref0)}–{fmtTime(r.end)}</span>
        <span class="cu-name">Unclassified</span>
        <span class="sub small">{fmtDuration(r.end - r.start)}</span>
      </li>
    );
  }
  const it = r.item as NonNullable<Row['item']>;
  const project = it.projectId ? s.project(it.projectId) : undefined;
  return (
    <li class={`cu-row${r.fits ? '' : ' nofit'}`}>
      <div class="cu-row-main">
        <button type="button" class="cu-when mono linklike" aria-expanded={open} title="Tap to move the start time" onClick={onToggle}>
          {clock(r.start, ref0)}–{fmtTime(r.end)}
        </button>
        <span class="swatch lg" style={{ background: catColor(it.categoryId ? s.category(it.categoryId) : undefined) }} />
        <span class="cu-name">{it.title}
          {it.taskId && <span class="tag">task</span>}
          {project && <span class="tag">{project.name}</span>}
          {r.estimated && r.fits && <span class="est-tag" title="Worked out by Tempo; saved as an estimate">estimate</span>}
        </span>
        <span class="cu-dur mono">{fmtDuration(r.end - r.start)}</span>
      </div>
      <div class="cu-controls">
        <span class="cu-step" role="group" aria-label={`Length of ${it.title}`}>
          {nudges.map((d) => (
            <button key={d} type="button" class="mini" aria-label={`${d > 0 ? 'Add' : 'Take off'} ${Math.abs(d)} minutes`} disabled={d < 0 && it.minutes <= 5} onClick={() => edit((x) => changeMinutes(x, it.id, d))}>{d > 0 ? `+${d}` : `−${-d}`}m</button>
          ))}
        </span>
        <span class="cu-ops">
          <button type="button" class="mini" aria-label="Move earlier in the order" disabled={index <= 0} onClick={() => edit((x) => moveItem(x, it.id, -1))}><Icon name="up" size={14} /></button>
          <button type="button" class="mini" aria-label="Move later in the order" disabled={index >= count - 1} onClick={() => edit((x) => moveItem(x, it.id, 1))}><Icon name="down" size={14} /></button>
          <button type="button" class="mini" aria-label={`Remove ${it.title}`} onClick={() => edit((x) => removeItem(x, it.id))}><Icon name="x" size={14} /></button>
        </span>
      </div>
      {open && (
        <div class="cu-start" role="group" aria-label={`Start time of ${it.title}`}>
          <span class="sub small">Starts {clock(r.start, ref0)}</span>
          {[-10, -5, 5, 10].map((d) => <button key={d} type="button" class="mini" onClick={() => edit((x) => shiftStart(x, it.id, d * MIN))}>{d > 0 ? `+${d}` : `−${-d}`}m</button>)}
          <label class="sr" for={`cu-len-${it.id}`}>Minutes</label>
          <input id={`cu-len-${it.id}`} class="ctl mono cu-len" type="number" inputMode="numeric" min={1} value={it.minutes} onInput={(e) => { const v = Number(e.currentTarget.value); if (v > 0) edit((x) => setItemMinutes(x, it.id, v)); }} />
          <span class="sub small">min</span>
        </div>
      )}
      {!r.fits && <p class="cu-problem">No room before the next recorded entry.</p>}
    </li>
  );
}
