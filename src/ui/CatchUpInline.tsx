import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { applyCatchUp, catchUpApplied, closeCatchUp, finishAndSwitch, resumeTimer, undoCatchUp } from '../actions';
import { store } from '../app';
import { canRunLast, setAlso, setRunning, addItem, catchUpPlan, fromWords, layout, lengthOptions, moveItem, removeItem, setOriginMinutes, setItemMinutes, shiftStart, startCatchUp, summaryLines, type CatchUpState, type NewItem, type Row } from '../core/catchup';
import { cleanCtx, contextChoices } from '../core/layers';
import { pickerItems, type PickItem } from '../core/picker';
import { guessCategory, reconstruct } from '../core/reconstruct';
import { todayKey } from '../core/tasks';
import { MIN, fmtDuration, fmtTime, startOfDay } from '../core/time';
import type { Task } from '../core/types';
import { pickerLang } from './ActivityPicker';
import { catColor } from './helpers';
import { useData, useUi } from './hooks';
import { Icon } from './icons';
import { dictate, voiceSupported } from './voice';
import { snooze } from './quiet';
import { ui } from './ui-state';

export function CatchUpInline() {
  const { catchUp } = useUi();
  if (!catchUp) return null;
  const origin = store.snap.entries[catchUp.entryId];
  if (!origin || (origin.end !== null && !catchUpApplied(origin.id))) return null;
  return <Sheet key={catchUp.n} entryId={catchUp.entryId} pending={catchUp.pending} auto={!!catchUp.auto} />;
}

/** A clock time, with the weekday when it is not the same calendar day as `ref` (a catch-up can cross midnight). */
const clock = (ts: number, ref: number): string =>
  new Date(ts).toDateString() === new Date(ref).toDateString() ? fmtTime(ts) : `${fmtTime(ts)} ${new Date(ts).toLocaleDateString([], { weekday: 'short' })}`;

/** 5 -> "5m", 60 -> "1h", 90 -> "1h 30m". */
const lenLabel = (min: number): string => (min < 60 ? `${min}m` : min % 60 === 0 ? `${min / 60}h` : `${Math.floor(min / 60)}h ${min % 60}m`);

function Sheet({ entryId, pending, auto }: { entryId: string; pending: NonNullable<ReturnType<typeof useUi>['catchUp']>['pending']; auto: boolean }) {
  const s = useData();
  const box = useRef<HTMLElement>(null);
  const [applied, setApplied] = useState(false);
  // Undo (the card's or the toast's) keeps this card open and puts it back to "nothing applied yet"; what you chose stays.
  /** "End here" (or picking an activity) settles the end time: the question folds into one line, and "Change" reopens it. */
  const [settled, setSettled] = useState(false);
  const [reopen, setReopen] = useState(false);
  useEffect(() => { if (applied && !catchUpApplied(entryId)) { setApplied(false); setSettled(false); setReopen(false); } });
  const [ctx, setCtx] = useState<string | null>(null);
  useEffect(() => { if (!auto) box.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }); }, []);
  const origin = store.snap.entries[entryId];
  // The period is fixed when the sheet opens, so nothing slides under your finger.
  const now0 = useRef(Date.now()).current;
  const [st, setSt] = useState<CatchUpState>(() => startCatchUp(s.entries(), origin, s.categories(), now0));
  /** The one activity whose timing editor is open (a new one opens right away, so its length is one drag away). */
  const [editing, setEditing] = useState<string | null>(null);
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
  /** Every change is applied right away (the first one ends the forgotten timer); nothing is written before that. */
  const edit = (f: (x: CatchUpState) => CatchUpState) => {
    const next = f(st);
    setSt(next);
    if (layout(next).ok && applyCatchUp(next, pending, ctx)) setApplied(true);
  };
  /** The slider only moves the proposal until "End here"; once applied, it updates as you drag. */
  const scrub = (min: number) => { if (applied) edit((x) => setOriginMinutes(x, min)); else setSt((x) => setOriginMinutes(x, min)); };
  const confirm = () => { if (lay.ok && applyCatchUp(st, pending, ctx)) { setApplied(true); setSettled(true); } };
  const chooseCtx = (name: string | null) => {
    const v = name ? cleanCtx(name) || null : null;
    setCtx(v);
    if (applied && lay.ok) applyCatchUp(st, pending, v);
  };
  const add = (n: NewItem) => {
    const next = addItem(st, n, s.entries(), s.categories());
    setEditing(next.items.at(-1)?.id ?? null);
    setSettled(true);
    edit(() => next);
  };

  const place = (words = text) => {
    if (!words.trim()) return;
    const r = reconstruct(words, { day: startOfDay(origin.start), now: now0, categories: s.categories(), entries: s.entries() });
    const out = fromWords(st, r.items, s.categories(), s.entries());
    setSt(out.st);
    if (layout(out.st).ok && applyCatchUp(out.st, pending, ctx)) setApplied(true);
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
  const presets = lengthOptions(st);
  const blocker = st.limit < now0 ? s.entries().find((e) => !e.deleted && e.id !== origin.id && e.start === st.limit) : undefined;
  const folded = applied && settled && !reopen;
  const prompt = !pending && !applied;
  /** "Yes, still on it" / "Not now": hide the question for a while (a switch you started is cancelled). */
  const dismiss = () => { snooze(entryId, Date.now() + 90 * 60_000); closeCatchUp(); };

  return (
    <section class={`card panel cu-inline${prompt ? ' forgot' : ''}${auto ? ' still' : ''}`} ref={box} aria-labelledby="cu-title">
      <div class="cu-body">
        
        <header class="cu-head">
          {prompt ? (
            <div class="cu-ask">
                <h3 id="cu-title" class="eyebrow"><Icon name="alert" size={13} /> Still going?</h3>
              </div>
          ) : (
            <h3 id="cu-title" class="eyebrow">{applied ? 'Caught up' : 'Catch up'}</h3>
          )}
          {!applied && (prompt
            ? <button type="button" class="btn sm" onClick={dismiss}>Yes, still on it</button>
            : <button type="button" class="icon-btn" aria-label="Not now" onClick={dismiss}><Icon name="x" /></button>)}

             <p class="forgot-q"><strong>{origin.title || 'This timer'}</strong> has been running for {fmtDuration(now0 - origin.start)}, since {clock(origin.start, now0)}.</p>
              <p class="sub small">{usualMin ? `It usually takes you about ${fmtDuration(usualMin * MIN)}. ` : ''}Nothing changes unless you choose.</p>
            
        </header>



        {pending && !applied && (
          <div class="cu-pending">
            <span>You were about to start <strong>{pending.title || 'something new'}</strong>.</span>
            <button type="button" class="btn sm primary-soft" onClick={() => finishAndSwitch(entryId, pending)}>I just finished it. Switch now</button>
          </div>
        )}

        {/* 1. the activity that was left running */}
        {folded ? (
          <section class="cu-card cu-ended" aria-label="The activity that was left running">
            <div class="cu-row compact">
              <button type="button" class="cu-compact" onClick={() => setReopen(true)} aria-label={`${origin.title || 'This timer'} ended at ${clock(lay.originEnd, now0)}, ${fmtDuration(st.originMinutes * MIN)}. Change.`}>
                <span class="swatch lg" style={{ background: catColor(cat) }} />
                <span class="cu-name">{origin.title || 'This timer'}<span class="sub small">ended {clock(lay.originEnd, now0)}</span></span>
                <span class="cu-dur mono">{fmtDuration(st.originMinutes * MIN)}</span>
                <span class="cu-change">Change</span>
              </button>
            </div>
          </section>
        ) : (
        <section class="cu-card" aria-labelledby="cu-q">
          {!prompt && <div class="cu-who">
            <span class="swatch lg" style={{ background: catColor(cat) }} />
            <strong>{origin.title || 'This timer'}</strong>
            <span class="sub small">started {clock(origin.start, now0)} · recorded {fmtDuration(now0 - origin.start)}</span>
          </div>}
          <h3 id="cu-q" class="cu-q">When did this actually end?</h3>

          {/* The answer sits above every control, so a thumb on the slider never covers it. */}
          <p class="cu-end" aria-live="polite">
            <span class="cu-end-lbl">Ended at</span>
            <strong class="cu-end-time mono">{clock(lay.originEnd, now0)}</strong>
            <span class="cu-end-dur">· {fmtDuration(st.originMinutes * MIN)}</span>
            {!st.originFirm && <span class="est-tag" title="Tempo’s guess. Tap a length to set it yourself.">{st.usual ? (st.usual.from === 'history' ? 'your usual' : 'typical') : 'a guess'}</span>}
          </p>

          {st.limit < now0 && (
            <p class="cu-limit" role="note">
              <span>You already recorded {blocker ? <>“{blocker.title || 'another entry'}”</> : 'another entry'} from <strong class="mono">{clock(st.limit, now0)}</strong>, so this timer can end at the latest then. Everything after that stays as it is.</span>
              <span class="cu-limit-acts">
                {blocker && <button type="button" class="btn sm ghost" onClick={() => { ui.set({ day: startOfDay(blocker.start) }); ui.openEntry(blocker); }}>Show that entry</button>}
                {st.originMinutes !== room && <button type="button" class="btn sm" onClick={() => edit((x) => setOriginMinutes(x, room))}>End at {clock(st.limit, now0)}</button>}
              </span>
            </p>
          )}

          <LengthPicker
            id="cu-slide" label="Drag to the time it ended" value={st.originMinutes} max={room} step={slide} presets={presets} usualMin={usualMin}
            valueText={`${st.originMinutes} minutes, ending ${fmtTime(lay.originEnd)}`}
            onPick={(min) => edit((x) => setOriginMinutes(x, min))} onSlide={scrub}
          >
            {!applied && (
              <button type="button" class="btn primary cu-endbtn" disabled={!lay.ok} onClick={confirm}>
                {pending ? 'End here & switch' : 'End here'}
              </button>
            )}
            {applied && reopen && <button type="button" class="btn primary cu-endbtn" onClick={() => setReopen(false)}>Done</button>}
          </LengthPicker>
        </section>
        )}

        {/* 2. what happened afterwards */}
        <section class="cu-card" aria-labelledby="cu-after">
          <h3 id="cu-after" class="cu-q">What did you do afterwards?</h3>
          {!applied && <p class="sub small cu-hint">Picking one ends {origin.title || 'the timer'} at <strong class="mono">{clock(lay.originEnd, now0)}</strong>{st.originFirm ? '' : ', the time above (a guess)'}, then starts it from there.</p>}
          {st.items.length > 0 && (
            <ol class="cu-rows" aria-label="What you did afterwards, in order">
              {lay.rows.map((r) => (r.kind === 'gap' ? <GapRow key={r.id} r={r} ref0={now0} /> : r.item?.id === editing
                ? <ItemEditor key={r.id} r={r} st={st} ref0={now0} canRun={!pending && canRunLast(st)} edit={edit} onDone={() => setEditing(null)} index={st.items.findIndex((x) => x.id === r.item?.id)} count={st.items.length} />
                : <CompactRow key={r.id} r={r} ref0={now0} onOpen={() => setEditing(r.item?.id ?? null)} />))}
            </ol>
          )}
          {lay.problems.map((p) => <p key={p} class="cu-problem" role="alert">{p}</p>)}
          {!editing || !st.items.some((x) => x.id === editing) ? (
            <>
              {st.items.length > 0 && <p class="sub small cu-hint">Add another</p>}
              <Suggestions st={st} onAdd={add} counts={st.items} />
            </>
          ) : null}
        </section>

        {/* where you were: asked once for the whole period */}
        <ContextPick value={ctx} onChange={chooseCtx} at={now0} />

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
        {applied && <section class="cu-summary" aria-label="Summary of the period">
          <ul>
            {lines.map((l, i) => (
              <li key={i} class={l.unclassified ? 'unclassified' : ''}><span>{l.label}</span><span class="mono">{fmtDuration(l.ms)}</span></li>
            ))}
          </ul>
          <p class="cu-total">Total reconstructed period: <strong>{fmtDuration(plan.total)}</strong>{(plan.originEstimated || plan.create.some((c) => c.estimated)) ? ' · estimated times are marked as estimates' : ''}</p>
        </section>}

        <footer class="cu-foot">
          {!applied ? (
            <>
              {pending && <button type="button" class="btn ghost" onClick={dismiss}>Not now</button>}
            </>
          ) : (
            <>
              <span class="cu-saved" role="status">Saved as you go{(plan.originEstimated || plan.create.some((c) => c.estimated)) ? ' · estimates are marked' : ''}</span>
              <span class="spacer" />
              <button type="button" class="btn ghost" onClick={resumeTimer} title="It was still going: put it back and keep it running">Resume {origin.title || 'timer'}</button>
              <button type="button" class="btn ghost" onClick={undoCatchUp}>Undo all</button>
              <button type="button" class="btn primary" onClick={closeCatchUp}>Done</button>
            </>
          )}
        </footer>
      </div>
    </section>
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

/** Length chips + a slider, shared by the forgotten timer and every activity, so both look and behave the same. */
function LengthPicker({ id, label, value, max, step, presets, usualMin, valueText, onPick, onSlide, children }: {
  id: string; label: string; value: number; max: number; step: number; presets: number[]; usualMin?: number | null; valueText: string;
  onPick: (min: number) => void; onSlide: (min: number) => void; children?: preact.ComponentChildren;
}) {
  const slider = useRef<HTMLInputElement>(null);
  const onPreset = presets.includes(value);
  const pct = max > step ? Math.max(0, Math.min(100, ((value - step) / (max - step)) * 100)) : 100;
  return (
    <>
      <div class="tr-chips cu-lengths" role="group" aria-label="Quick lengths">
        {presets.map((min) => (
          <button key={min} type="button" class={`chip sm${value === min ? ' on' : ''}${usualMin === min ? ' usual' : ''}`} aria-pressed={value === min} onClick={() => onPick(min)}>
            {lenLabel(min)}{usualMin === min ? ' · usual' : ''}
          </button>
        ))}
        {/* Mirrors the slider: shows the exact length when it is not one of the buttons. */}
        <button type="button" class={`chip sm cu-custom-chip${onPreset ? '' : ' on'}`} aria-pressed={!onPreset} aria-label={onPreset ? 'Custom length: use the slider' : `Custom length ${lenLabel(value)}`} onClick={() => { if (onPreset) slider.current?.focus(); else onPick(value); }}>
          {onPreset ? 'Custom' : lenLabel(value)}
        </button>
      </div>
      <div class="cu-endrow">
        <label class="sr" for={id}>{label}</label>
        <input id={id} ref={slider} class="cu-slider" type="range" min={step} max={Math.max(max, step)} step={step} value={value} style={{ '--p': `${pct}%` }} onInput={(e) => onSlide(Number(e.currentTarget.value))} aria-valuetext={valueText} />
        {children}
      </div>
    </>
  );
}

function GapRow({ r, ref0 }: { r: Row; ref0: number }) {
  return (
    <li class="cu-row gap">
      <span class="cu-when mono">{clock(r.start, ref0)}–{fmtTime(r.end)}</span>
      <span class="cu-name">Not tracked</span>
      <span class="sub small">{fmtDuration(r.end - r.start)}</span>
    </li>
  );
}

/** A finished activity, one line. Tap it to reopen its timing. */
function CompactRow({ r, ref0, onOpen }: { r: Row; ref0: number; onOpen: () => void }) {
  const s = useData();
  const it = r.item as NonNullable<Row['item']>;
  return (
    <li class={`cu-row compact${r.fits ? '' : ' nofit'}`}>
      <button type="button" class="cu-compact" onClick={onOpen} aria-label={`${it.title}, ${clock(r.start, ref0)} to ${fmtTime(r.end)}, ${fmtDuration(r.end - r.start)}. Edit timing.`}>
        <span class="swatch lg" style={{ background: catColor(it.categoryId ? s.category(it.categoryId) : undefined) }} />
        <span class="cu-name">{it.title}{r.estimated && r.fits && <span class="est-tag" title="Worked out by Tempo; saved as an estimate">estimate</span>}</span>
        <span class="cu-when mono">{clock(r.start, ref0)}–{r.running ? 'now' : fmtTime(r.end)}</span>
        <span class="cu-dur mono">{r.running ? 'running' : fmtDuration(r.end - r.start)}</span>
      </button>
      {!r.fits && <p class="cu-problem">No room before the next recorded entry.</p>}
    </li>
  );
}

/** The timing of one activity, open in the place where its chip was: range on top, then the same chips and slider as above. */
function ItemEditor({ r, st, ref0, canRun, edit, onDone, index, count }: { r: Row; st: CatchUpState; ref0: number; canRun: boolean; edit: (f: (x: CatchUpState) => CatchUpState) => void; onDone: () => void; index: number; count: number }) {
  const s = useData();
  const box = useRef<HTMLLIElement>(null);
  useEffect(() => { box.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }); }, []);
  const it = r.item as NonNullable<Row['item']>;
  const project = it.projectId ? s.project(it.projectId) : undefined;
  const later = st.items.slice(index + 1).reduce((n, x) => n + x.minutes, 0);
  const cap = Math.floor((st.limit - r.start) / MIN) - later;
  const max = Math.max(it.minutes, cap, 5);
  const step = max > 180 ? 5 : 1;
  const presets = [5, 10, 15, 20, 30, 45, 60].filter((m) => m <= max);
  const set = (min: number) => edit((x) => setItemMinutes(x, it.id, min));
  return (
    <li class="cu-row cu-editor" ref={box}>
      <div class="cu-ed-head">
        <span class="swatch lg" style={{ background: catColor(it.categoryId ? s.category(it.categoryId) : undefined) }} />
        <strong class="cu-name">{it.title}</strong>
        {it.taskId && <span class="tag">task</span>}
        {project && <span class="tag">{project.name}</span>}
        {it.also && <span class="tag" title="Also going on; not added to the time">+ {it.also}</span>}
      </div>
      <p class="cu-end" aria-live="polite">
        <strong class="cu-end-time mono">{clock(r.start, ref0)} → {r.running ? 'now' : fmtTime(r.end)}</strong>
        <span class="cu-end-dur">· {fmtDuration(r.end - r.start)}{r.running ? ' and counting' : ''}</span>
        {r.estimated && r.fits && <span class="est-tag" title="Worked out by Tempo; saved as an estimate">estimate</span>}
      </p>
      {canRun && index === count - 1 && (
        <button type="button" class={`chip cu-now${r.running ? ' on' : ''}`} aria-pressed={!!r.running} onClick={() => edit((x) => setRunning(x, it.id, !r.running))}>
          {r.running ? '● Running now. Tap to give it an end time' : 'Still doing this now'}
        </button>
      )}
      {!r.running && <LengthPicker id={`cu-len-${it.id}`} label={`How long ${it.title} lasted`} value={it.minutes} max={max} step={step} presets={presets} valueText={`${it.minutes} minutes, ${clock(r.start, ref0)} to ${fmtTime(r.end)}`} onPick={set} onSlide={set} />}
      {!r.running && <p class="sub small cu-room">Room for up to {fmtDuration(max * MIN)} here.</p>}
      {r.running && <p class="sub small cu-room">It stays on your timer when you close this card.</p>}
      <details class="cu-more">
        <summary>Start time and more</summary>
        <div class="cu-start" role="group" aria-label={`Start time of ${it.title}`}>
          <span class="sub small">Starts {clock(r.start, ref0)}</span>
          {[-10, -5, 5, 10].map((d) => <button key={d} type="button" class="mini" onClick={() => edit((x) => shiftStart(x, it.id, d * MIN))}>{d > 0 ? `+${d}` : `−${-d}`}m</button>)}
        </div>
        <label class="sr" for={`cu-also-${it.id}`}>Also doing during this</label>
        <input id={`cu-also-${it.id}`} class="ctl cu-also" type="text" maxLength={80} placeholder="Also doing…" defaultValue={it.also ?? ''} onChange={(e) => edit((x) => setAlso(x, it.id, e.currentTarget.value))} />
      </details>
      <div class="cu-ed-foot">
        <button type="button" class="mini" aria-label="Move earlier in the order" disabled={index <= 0} onClick={() => edit((x) => moveItem(x, it.id, -1))}><Icon name="up" size={14} /></button>
        <button type="button" class="mini" aria-label="Move later in the order" disabled={index >= count - 1} onClick={() => edit((x) => moveItem(x, it.id, 1))}><Icon name="down" size={14} /></button>
        <button type="button" class="mini" aria-label={`Remove ${it.title}`} onClick={() => { edit((x) => removeItem(x, it.id)); onDone(); }}><Icon name="x" size={14} /></button>
        <span class="spacer" />
        <button type="button" class="btn primary" onClick={onDone}>Done</button>
      </div>
      {!r.fits && <p class="cu-problem">No room before the next recorded entry.</p>}
    </li>
  );
}

/** One optional choice for the whole period: you enter the café once, not for every activity. */
function ContextPick({ value, onChange, at }: { value: string | null; onChange: (v: string | null) => void; at: number }) {
  const s = useData();
  const [q, setQ] = useState('');
  const { choices } = useMemo(() => contextChoices(s.entries(), at), [at, store.getVersion()]);
  const typed = cleanCtx(q);
  return (
    <section class="cu-ctxrow" aria-label="Where you were">
      <span class="cu-ctxlbl">Where? <span class="opt-note">optional, for the whole period</span></span>
      <div class="chips">
        {choices.slice(0, 4).map((c) => (
          <button key={c.ctx} type="button" class={`chip sm${value === c.ctx ? ' on' : ''}`} aria-pressed={value === c.ctx} onClick={() => onChange(value === c.ctx ? null : c.ctx)}>{c.ctx}</button>
        ))}
        {value && !choices.some((c) => c.ctx === value) && <button type="button" class="chip sm on" aria-pressed onClick={() => onChange(null)}>{value}</button>}
        <label class="sr" for="cu-ctx">New context</label>
        <input id="cu-ctx" class="ctl cu-ctxin" type="text" maxLength={40} placeholder="+ Café, Office…" value={q} autocomplete="off" onInput={(e) => setQ(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter' && typed) { e.preventDefault(); onChange(typed); setQ(''); } }} onBlur={() => { if (typed) { onChange(typed); setQ(''); } }} />
      </div>
    </section>
  );
}
