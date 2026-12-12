import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { applyTimelineEdit, patchRunning, setRunningCategory, setRunningField, startFromSuggestion, startTimer, stopTimer, togglePause, discardTimer } from '../actions';
import { store } from '../app';
import { fold, matchActivity } from '../core/activities';
import { carryForThread, fieldsForEntry, formatValue, isEmptyValue } from '../core/fields';
import { commonMatch, pickerItems } from '../core/picker';
import { resizeStart } from '../core/timeline-edit';
import { rememberedData, type StartSuggestion } from '../core/suggest';
import { buildThreads, findThread, recap, searchThreads } from '../core/threads';
import { activeMs, breakMs, findOverlaps, fmtClock, fmtDuration, fmtTime, fmtWhen, isPaused, MIN, startOfDay } from '../core/time';
import type { Category, Entry } from '../core/types';
import { CategoryCombobox, ComboInput, TagInput, type Item } from './ComboInput';
import { FieldInput } from './FieldInput';
import { catColor, entryName } from './helpers';
import { pickerLang } from './ActivityPicker';
import { useData, useNow } from './hooks';
import { Icon } from './icons';
import { LinkedTask } from './Tasks';
import { RunningLayers } from './Layers';
import { ui } from './ui-state';

export const MOD = /Mac|iPhone|iPad/.test(navigator.platform || '') ? '⌘' : 'Ctrl';

/* ---------- inline text (title, note) ---------- */

function InlineText({ value, onCommit, placeholder, class: cls, multi, maxLength, ariaLabel }: {
  value: string; onCommit: (v: string) => void; placeholder: string; class: string; multi?: boolean; maxLength: number; ariaLabel: string;
}) {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setDraft(value);
  }, [value]);
  const commit = () => {
    focused.current = false;
    const v = draft.trim();
    if (v !== value) onCommit(v);
  };
  const common = {
    class: cls, value: draft, placeholder, maxLength, 'aria-label': ariaLabel,
    onFocus: () => { focused.current = true; },
    onBlur: commit,
  };
  return multi ? (
    <textarea {...common} rows={2} onInput={(e) => setDraft(e.currentTarget.value)} />
  ) : (
    <input
      {...common} type="text" autocomplete="off"
      onInput={(e) => setDraft(e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        else if (e.key === 'Escape') {
          setDraft(value);
          e.currentTarget.blur();
        }
      }}
    />
  );
}

/* ---------- category details on the running card ---------- */

function Details({ e, cat }: { e: Entry; cat: Category | undefined }) {
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const fields = fieldsForEntry(e, cat, e.taskId ? store.snap.tasks?.[e.taskId] : undefined);
  const visible = fields.filter((f) => all || f.quick || f.required || !isEmptyValue(e.data[f.key]));
  const hiddenCount = fields.length - visible.length;
  const field = fields.find((f) => f.key === open);
  const showTags = tagsOpen || e.tags.length > 0;
  const showNote = noteOpen || !!e.note;

  return (
    <div class="details">
      <div class="chips" role="group" aria-label="Details">
        {visible.map((f) => {
          const filled = !isEmptyValue(e.data[f.key]);
          return (
            <span class={`fchip-wrap${filled ? ' filled' : ''}${open === f.key ? ' open' : ''}`} key={f.key}>
              <button type="button" class="fchip" aria-expanded={open === f.key} aria-controls="field-panel" onClick={() => setOpen(open === f.key ? null : f.key)}>
                {filled ? (
                  <>
                    <span class="fl">{f.label}</span>
                    <span class="fv">{formatValue(f, e.data[f.key])}</span>
                  </>
                ) : (
                  <>
                    <Icon name="plus" size={13} />
                    <span>{f.label}</span>
                  </>
                )}
              </button>
              {filled && (
                <button type="button" class="fchip-x" aria-label={`Clear ${f.label}`} onClick={() => setRunningField(f.key, null)}>
                  <Icon name="x" size={12} />
                </button>
              )}
            </span>
          );
        })}
        {hiddenCount > 0 && (
          <button type="button" class="fchip ghost" onClick={() => setAll(true)}>
            More ({hiddenCount})
          </button>
        )}
        {cat && (
          <button type="button" class="fchip ghost" onClick={() => ui.openCategories(cat.id)} aria-label={`Edit ${cat.name} fields`}>
            <Icon name="tune" size={13} /> Fields
          </button>
        )}
        {!showTags && (
          <button type="button" class="fchip ghost" onClick={() => setTagsOpen(true)}>
            <Icon name="plus" size={13} /> Tag
          </button>
        )}
        {!showNote && (
          <button type="button" class="fchip ghost" onClick={() => setNoteOpen(true)}>
            <Icon name="plus" size={13} /> Note
          </button>
        )}
      </div>

      {field && (
        <div class="fpanel" id="field-panel" role="group" aria-label={field.label}>
          <div class="fp-head">
            <label for="fp-input">{field.label}</label>
            <button type="button" class="btn sm ghost" onClick={() => setOpen(null)}>
              <Icon name="check" size={14} /> Done
            </button>
          </div>
          {field.help && <p class="hint">{field.help}</p>}
          <FieldInput
            id="fp-input" field={field} value={e.data[field.key]} categoryId={e.categoryId} autoFocus
            onChange={(v) => {
              setRunningField(field.key, v);
              if (field.type === 'select' || field.type === 'dropdown') setOpen(null);
            }}
          />
        </div>
      )}

      {showTags && (
        <div class="fpanel">
          <TagInput id="run-tags" tags={e.tags} onChange={(tags) => patchRunning({ tags })} />
        </div>
      )}
      {showNote && (
        <div class="fpanel">
          <div class="field">
            <label for="run-note">Note</label>
            <InlineText class="ctl" multi maxLength={600} value={e.note} placeholder="Anything worth remembering" ariaLabel="Note" onCommit={(note) => patchRunning({ note })} />
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- picking work up again ---------- */

/** Shown on the running card when this title has been worked on before: how much, when, and what you left yourself. */
function Continuity({ e, cat }: { e: Entry; cat: Category | undefined }) {
  useData();
  const now = useNow(60_000);
  const version = store.getVersion();
  const th = useMemo(() => (e.title.trim() ? findThread(store.entries(), e.title, e.categoryId) : null), [version, e.title, e.categoryId]);
  // Open by default when the last session was on an earlier day: that is when you need the reminder.
  const [open, setOpen] = useState(() => !!th && startOfDay(th.lastStart) < startOfDay(Date.now()));
  if (!th) return null;
  const items = recap(th.last, cat);
  return (
    <div class="continuity">
      <div class="cont-line">
        <Icon name="repeat" size={14} />
        <span>
          Picked up from {fmtWhen(th.lastStart, now)} · {fmtDuration(th.totalMs)} over {th.sessions} {th.sessions === 1 ? 'session' : 'sessions'}
        </span>
        {items.length > 0 && (
          <button type="button" class="link-btn" aria-expanded={open} aria-controls="recap" onClick={() => setOpen(!open)}>
            {open ? 'Hide last time' : 'Last time'}
          </button>
        )}
      </div>
      {open && items.length > 0 && (
        <dl class="recap" id="recap" aria-label="What you left last time">
          {items.map((i) => (
            <div class="recap-item" key={i.label}>
              <dt>{i.label}</dt>
              <dd>{i.text}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

/* ---------- running ---------- */

/** Right after a start: "it was actually earlier?" in one tap, instead of choosing a time before starting. */
function StartedEarlier({ e, now }: { e: Entry; now: number }) {
  const [hidden, setHidden] = useState(false);
  if (hidden || isPaused(e) || now - e.createdAt > 5 * MIN) return null;
  const back = (min: number) => {
    const r = resizeStart(store.entries(), e, e.start - min * MIN, now, { step: MIN });
    if (r.changed.length) applyTimelineEdit(r, 'Moved');
    else ui.toast(r.stoppedBy ? `Can't go back further: ${entryName(r.stoppedBy)} is there` : 'No room to go back further');
  };
  return (
    <div class="started-earlier" role="group" aria-label="Started earlier than now?">
      <span class="sub small">Started earlier?</span>
      {[5, 15, 30, 60].map((m) => <button key={m} type="button" class="chip sm" onClick={() => back(m)}>−{m < 60 ? `${m}m` : '1h'}</button>)}
      <button type="button" class="icon-btn sm" aria-label="Hide" onClick={() => setHidden(true)}><Icon name="x" size={14} /></button>
    </div>
  );
}


function RunningCard({ e }: { e: Entry }) {
  const s = useData();
  const now = useNow(1000);
  const cat = s.category(e.categoryId);
  const paused = isPaused(e);
  const elapsed = activeMs(e, now);
  const breaks = breakMs(e, now);
  const pauseStart = paused ? e.pauses[e.pauses.length - 1].start : 0;
  const [catText, setCatText] = useState(cat?.name ?? '');
  useEffect(() => setCatText(cat?.name ?? ''), [cat?.name]);

  return (
    <section class={`card timer running${paused ? ' paused' : ''}`} aria-label="Running timer">
      <div class="run-top">
        <span class="live"><i /> {paused ? 'On a break' : 'Tracking'}</span>
        <span class="spacer" />
        <button type="button" class="icon-btn" aria-label="Focus mode" title="Focus mode (F)" onClick={() => ui.set({ focus: true })}>
          <Icon name="focus" />
        </button>
        <button type="button" class="icon-btn" aria-label="Edit times and breaks" title="Edit times and breaks" onClick={() => ui.openEntry(e)}>
          <Icon name="edit" />
        </button>
      </div>

      <div class="clock" role="timer" aria-label="Elapsed time">{fmtClock(elapsed)}</div>
      <div class="run-meta">
        {paused ? (
          <div class="subclock"><Icon name="cup" size={15} /> Break for {fmtClock(now - pauseStart)}. Resume when you are back.</div>
        ) : (
          <div class="subclock">Started {fmtTime(e.start)}{breaks > 0 ? ` · ${fmtDuration(breaks)} on breaks` : ''}</div>
        )}
        {/* <div class="run-cat">
          <CategoryCombobox id="run-cat" variant="pill" value={catText} onChange={setCatText} onCommit={setRunningCategory} placeholder="No category" label="Category of the running timer" />
        </div> */}
      </div>

      <StartedEarlier e={e} now={now} />

      <InlineText class="run-title" maxLength={120} value={e.title} placeholder={cat ? `${cat.name}, add a title` : 'Add a title'} ariaLabel="Title" onCommit={(title) => patchRunning({ title })} />

      <LinkedTask taskId={e.taskId} projectId={e.projectId} />

      <RunningLayers e={e} now={now} />

      <Continuity e={e} cat={cat} key={`${e.id}-cont`} />

      <Details e={e} cat={cat} key={cat?.id ?? 'none'} />

      <div class="actions run-actions">
        <button type="button" class="btn stop lg" onClick={() => { (document.activeElement as HTMLElement | null)?.blur?.(); stopTimer(); }}>
          <Icon name="stop" size={24} /> <span class="blbl">Stop </span>
        </button>
        <button type="button" class="btn lg ico" aria-label={paused ? 'Resume' : 'Pause'} title={paused ? 'Resume' : 'Pause'} onClick={togglePause}>
          <Icon name={paused ? 'play' : 'pause'} size={15} /> <span class="blbl">{paused ? 'Resume' : 'Pause'}</span>
        </button>
        <span class="spacer" />
        <button type="button" class="btn ghost ico" aria-label="Switch activity" title="Switch activity" onClick={() => ui.set({ palette: true })}>
          <Icon name="switch" size={24} /> <span class="blbl">Switch</span>
        </button>
        <button type="button" class="btn ghost ico" aria-label="Catch up" title="Reconstruct what happened since this timer started" onClick={() => ui.openCatchUp(e.id)}>
          <Icon name="clock" size={24} /> <span class="blbl">Catch up</span>
        </button>
        <button type="button" class="btn ghost ico" aria-label="Discard" title="Discard this timer" onClick={discardTimer}>
          <Icon name="trash" size={24} /> <span class="blbl">Discard</span>
        </button>
      </div>
    </section>
  );
}

/* ---------- idle ---------- */

function parseStartText(text: string, now: number): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(text);
  if (!m) return now;
  const d = new Date(now);
  d.setHours(Number(m[1]), Number(m[2]), 0, 0);
  const t = d.getTime();
  return t > now + 60_000 ? t - 86_400_000 : Math.min(t, now);
}

function StartCard() {
  const s = useData();
  const now = useNow(15_000);
  const [title, setTitle] = useState('');
  const [catText, setCatText] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [startText, setStartText] = useState('');
  const [more, setMore] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);

  const cat = s.categories().find((c) => c.name.toLowerCase() === catText.trim().toLowerCase());
  const startTs = startText ? parseStartText(startText, now) : now;
  const backdated = now - startTs > 60_000;
  // A running timer that began before the chosen start is simply cut there, so it is not a collision.
  const overlaps = backdated
    ? findOverlaps(s.entries(), { id: '', start: startTs, end: null }, now).filter((o) => !(o.entry.end === null && o.entry.start < startTs))
    : [];

  // Typing a title you have used before is enough: it continues that work, with its category, tags and details.
  const resolveThread = () => {
    if (!title.trim()) return null;
    const typed = catText.trim();
    const match = typed ? s.categories().find((c) => c.name.toLowerCase() === typed.toLowerCase()) : undefined;
    return findThread(s.entries(), title, typed ? (match?.id ?? null) : undefined);
  };
  const thread = resolveThread();
  // A title the library knows ("namz", "İkindi namazı") brings its category along, in plain sight and changeable.
  const known = !thread && !catText.trim() && title.trim() ? matchActivity(s.categories(), title) : null;
  // Failing that, an everyday activity ("Lunch", "Kahvaltı") brings the category people usually give it.
  const everyday = !thread && !known && !catText.trim() && title.trim() ? commonMatch(s.categories(), title) : null;

  const submit = () => {
    const t = Date.now();
    const th = resolveThread();
    const entries = store.entries();
    const inLibrary = !th && !catText.trim() && title.trim() ? matchActivity(store.categories(), title) : null;
    const everydayHit = !th && !inLibrary && !catText.trim() && title.trim() ? commonMatch(store.categories(), title) : null;
    const c = catText.trim() ? store.ensureCategory(catText, t) : th?.categoryId ? store.category(th.categoryId) : inLibrary ? inLibrary.category : everydayHit ? (everydayHit.categoryId ? store.category(everydayHit.categoryId) : store.ensureCategory(everydayHit.categoryName, t)) : undefined;
    const base = rememberedData(entries, c);
    startTimer({
      title, categoryId: c ? c.id : null, tags: tags.length ? tags : th ? th.last.tags : [], note, start: startText ? parseStartText(startText, t) : t,
      data: th && c ? { ...base, ...carryForThread(c, th.last.data) } : base,
    });
    setTitle(''); setCatText(''); setTags([]); setNote(''); setStartText(''); setMore(false);
  };
  const submitRef = useRef(submit);
  submitRef.current = submit;

  useEffect(() => {
    const onSubmit = () => submitRef.current();
    window.addEventListener('tempo:submit-start', onSubmit);
    if (window.matchMedia?.('(pointer: fine)').matches) titleRef.current?.focus();
    return () => window.removeEventListener('tempo:submit-start', onSubmit);
  }, []);

  const preview = cat?.fields.filter((f) => f.quick).slice(0, 4) ?? [];
  const threadCat = thread ? s.category(thread.categoryId) : undefined;

  const titleItems = (query: string): Item[] => [
    ...searchThreads(s.entries(), query, 5).map((t) => ({
      value: t.key,
      label: t.title,
      color: catColor(s.category(t.categoryId)),
      hint: [s.category(t.categoryId)?.name, fmtWhen(t.lastStart, now)].filter(Boolean).join(' · '),
    })),
    ...pickerItems(s.entries(), s.categories(), now, { lang: pickerLang(), query }).matches
      .filter((m) => m.source !== 'yours')
      .slice(0, 3)
      .map((m) => ({ value: m.key, label: m.title, color: catColor(s.category(m.categoryId)), hint: [m.categoryName, 'everyday'].filter(Boolean).join(' · ') })),
  ];
  const pickThread = (it: Item) => {
    const th = buildThreads(s.entries()).find((x) => x.key === it.value);
    if (th) {
      setTitle(th.title);
      setCatText(s.category(th.categoryId)?.name ?? '');
      setTags(th.last.tags);
      return;
    }
    const hit = pickerItems(s.entries(), s.categories(), now, { lang: pickerLang(), query: it.label }).matches.find((m) => m.key === it.value);
    if (hit) {
      setTitle(hit.title);
      setCatText(hit.categoryName);
    }
  };

  return (
    <form class="card timer idle" onSubmit={(ev) => { ev.preventDefault(); submit(); }} aria-label="Start a timer">
      <div class="timer-head">
        <span class="eyebrow">Start tracking</span>
        <span class="kbd-hint" aria-hidden="true"><kbd>{MOD}</kbd><kbd>↵</kbd></span>
      </div>
      <div class="start-row">
        <ComboInput
          id="title" inputRef={titleRef} value={title} wrapperClass="title-combo" ctlClass="title-input"
          ariaLabel="What are you doing?" placeholder="What are you doing?"
          getItems={titleItems} onChange={(text) => setTitle(text.slice(0, 120))} onPick={pickThread}
        />
        <div class="start-cat">
          <CategoryCombobox id="cat" value={catText} onChange={setCatText} onCommit={setCatText} placeholder="Category (optional)" />
        </div>
        <button class="btn primary lg" type="submit">
          <Icon name="play" size={15} /> Start
        </button>
      </div>

      {thread ? (
        <p class="preview continues">
          <Icon name="repeat" size={14} />
          <span>
            Continues {threadCat ? `${threadCat.name} work` : 'earlier work'} from {fmtWhen(thread.lastStart, now)} · {fmtDuration(thread.totalMs)} so far, details carried over
          </span>
        </p>
      ) : (
        preview.length > 0 && (
          <p class="preview">
            Once started, add <span>{preview.map((f) => f.label).join(' · ')}</span>
          </p>
        )
      )}

      {known && (
        <p class="preview continues act-hint">
          <Icon name="sparkle" size={14} />
          <span>
            {known.kind === 'name' ? 'In your library' : `Recognised as ${known.activity.name}`} · {known.category.name}{known.activity.typicalMin ? ` · usually ${fmtDuration(known.activity.typicalMin * MIN)}` : ''}
          </span>
          {fold(title) !== fold(known.activity.name) && <button type="button" class="link-btn" onClick={() => setTitle(known.activity.name)}>Use “{known.activity.name}”</button>}
        </p>
      )}

      {everyday && (
        <p class="preview continues act-hint">
          <Icon name="sparkle" size={14} />
          <span>Everyday activity · {everyday.categoryName}{everyday.typicalMin ? ` · usually ${fmtDuration(everyday.typicalMin * MIN)}` : ''}</span>
        </p>
      )}

      {!cat && catText.trim() && (
        <button type="button" class="link-btn" onClick={() => ui.openCategories('new', catText.trim())}>
          <Icon name="tune" size={13} /> Set up “{catText.trim()}” with its own fields
        </button>
      )}

      <button type="button" class="link-btn" aria-expanded={more} aria-controls="more-start" onClick={() => setMore(!more)}>
        {more ? 'Fewer options' : 'Start time, tags, note'}
      </button>
      {more && (
        <div class="more-grid" id="more-start">
          <div class="field">
            <label for="startAt">Started at</label>
            <div class="timewrap">
              <input id="startAt" class="ctl mono" type="time" value={startText} onInput={(e) => setStartText(e.currentTarget.value)} />
              {startText && <button class="link-btn" type="button" onClick={() => setStartText('')}>Now</button>}
            </div>
            <p class={`hint${overlaps.length ? ' warn' : ''}`}>
              {overlaps.length
                ? `Overlaps ${entryName(overlaps[0].entry)}${overlaps.length > 1 ? ` and ${overlaps.length - 1} more` : ''}. Both are kept, and you can adjust either one afterwards.`
                : backdated ? `Started ${fmtDuration(now - startTs)} ago` : 'Starts now'}
            </p>
          </div>
          <TagInput id="start-tags" tags={tags} onChange={setTags} />
          <div class="field wide">
            <label for="start-note">Note</label>
            <textarea id="start-note" class="ctl" rows={2} maxLength={600} value={note} onInput={(e) => setNote(e.currentTarget.value)} placeholder="Optional" />
          </div>
        </div>
      )}
    </form>
  );
}

/* ---------- smart start ---------- */

export function SmartStart() {
  const s = useData();
  const now = useNow(60_000);
  const running = s.running();
  const norm = (t: string) => t.trim().toLowerCase();
  const version = store.getVersion();
  const hour = new Date(now).getHours();
  // What has just ended, so the usual next thing can come first. Only counts for the next hour.
  const lastDone = running ? null : s.entries().filter((e) => !e.deleted && e.end !== null && (e.end as number) <= now).sort((a, b) => (b.end as number) - (a.end as number))[0];
  const after = running ? running.title : lastDone && now - (lastDone.end as number) <= 60 * MIN ? lastDone.title : undefined;
  const items = useMemo(
    () => pickerItems(s.entries(), s.categories(), now, { lang: pickerLang(), ...(after ? { after } : {}) }).suggested.filter((x) => !running || norm(x.title) !== norm(running.title)).slice(0, 6),
    [version, hour, running?.title, after],
  );
  if (!items.length) return null;
  const label = running ? 'Switch to' : 'Start';
  const begin = (x: (typeof items)[number]) => {
    const t = Date.now();
    const categoryId = x.categoryId ?? (x.categoryName ? store.ensureCategory(x.categoryName, t).id : null);
    const sug: StartSuggestion = { key: x.key, title: x.title, categoryId, data: x.data ?? {}, tags: x.tags ?? [], ...(x.projectId ? { projectId: x.projectId } : {}), score: 0, last: 0 };
    startFromSuggestion(sug, 0);
  };

  return (
    
<div class="smart" role="group" aria-label={label}>
  <div class="smart-time-row">
    <span class="smart-label">{label}</span>

  </div>

  <div class="smart-suggestions">
    {items.map((x) => {
      const c = x.categoryId
        ? s.category(x.categoryId)
        : s.categories().find((k) => k.name === x.categoryName);

      const usualNext = x.reason.startsWith('After');

      return (
        <button
          type="button"
          class={`pill pk-chip ${x.source}${usualNext ? ' next' : ''}`}
          key={x.key}
          title={x.reason}
          onClick={() => begin(x)}
        >
          <span class="swatch" style={{ background: catColor(c) }} />
          <span class="pill-main">{x.title}</span>
          <span class="pill-sub">
            {usualNext
              ? 'usually next'
              : x.categoryName && x.categoryName !== x.title
                ? x.categoryName
                : ''}
          </span>
        </button>
      );
    })}
  </div>
</div>

  );
}

export function TimerCard() {
  const s = useData();
  const running = s.running();
  return running ? <RunningCard e={running} key={running.id} /> : <StartCard />;
}
