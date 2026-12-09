import { useMemo, useState } from 'preact/hooks';
import { acceptActivity, applyImport, exportData, saveActivities, setDayChange } from '../actions';
import { MAX_IMPORT_BYTES, isEmptyPlan, parseBackup, planImport, type BackupData } from '../core/backup';
import { fold, restChecker, suggestActivities, type ActivitySuggestion } from '../core/activities';
import { clockText, suggestDayChange } from '../core/dayboundary';
import { newId } from '../core/state';
import { MAX_DAY_CHANGE, fmtDuration, MIN } from '../core/time';
import type { Activity, Category, ID } from '../core/types';
import { useModal } from './dialog';
import { catColor, plural } from './helpers';
import { useData, useNow, useUi } from './hooks';
import { Icon } from './icons';
import { isSkipped, lastBackup, skipSuggestion, useQuiet } from './quiet';
import { ui } from './ui-state';
import { fmtDayLong } from '../core/time';

export function MyDayDialog() {
  const { myDay } = useUi();
  if (!myDay) return null;
  return <Dialog key={myDay.n} first={myDay.tab} />;
}

const CHOICES = [0, 180, 240, 300, 360, 420].map((m) => ({ m, label: m === 0 ? 'Midnight' : clockText(m) }));

function Dialog({ first }: { first: 'day' | 'activities' | 'data' }) {
  const [tab, setTab] = useState(first);
  const close = () => ui.set({ myDay: null });
  const m = useModal(close);
  return (
    <dialog class="sheet wide myday" ref={m.ref} onCancel={m.onCancel} onClick={m.onClick} aria-labelledby="md-title">
      <div class="dlg">
        <header class="dlg-head">
          <h2 id="md-title">My day, activities and data</h2>
          <button type="button" class="icon-btn" aria-label="Close" onClick={close}><Icon name="x" /></button>
        </header>
        <div class="seg-switch" role="tablist" aria-label="Sections">
          <button type="button" role="tab" aria-selected={tab === 'day'} class={tab === 'day' ? 'on' : ''} onClick={() => setTab('day')}>When my day starts</button>
          <button type="button" role="tab" aria-selected={tab === 'activities'} class={tab === 'activities' ? 'on' : ''} onClick={() => setTab('activities')}>Activities</button>
          <button type="button" role="tab" aria-selected={tab === 'data'} class={tab === 'data' ? 'on' : ''} onClick={() => setTab('data')}>Backup</button>
        </div>
        {tab === 'day' ? <DayTab /> : tab === 'activities' ? <ActivitiesTab /> : <DataTab />}
      </div>
    </dialog>
  );
}

/* ---------- when the day changes ---------- */

function DayTab() {
  const s = useData();
  const now = useNow(60_000);
  const current = s.snap.prefs.dayChange ?? 0;
  const [custom, setCustom] = useState(CHOICES.some((c) => c.m === current) ? '' : clockText(current));
  const suggestion = useMemo(() => suggestDayChange(s.entries(), s.categories(), now), [s.getVersion()]); // eslint-disable-line react-hooks/exhaustive-deps
  const offer = suggestion && suggestion.minutes !== current ? suggestion : null;
  const parse = (v: string): number | null => {
    const mm = /^(\d{2}):(\d{2})$/.exec(v);
    if (!mm) return null;
    const total = Number(mm[1]) * 60 + Number(mm[2]);
    return total <= MAX_DAY_CHANGE ? total : null;
  };
  return (
    <div class="md-body">
      <p class="sub">Most days change at midnight. If you stay up later, the hours after midnight belong to the evening before, so a night out is not cut in two. Nothing you saved moves: days are only read differently, and you can change this any time.</p>
      <div class="chips" role="radiogroup" aria-label="Day starts at">
        {CHOICES.map((c) => (
          <button key={c.m} type="button" role="radio" aria-checked={current === c.m} class={`chip${current === c.m ? ' on' : ''}`} onClick={() => { setCustom(''); if (c.m !== current) setDayChange(c.m); }}>{c.label}</button>
        ))}
      </div>
      <div class="field inline">
        <label for="md-custom">Another time</label>
        <input id="md-custom" class="ctl mono time-ctl" type="time" value={custom} onInput={(e) => setCustom(e.currentTarget.value)} />
        <button type="button" class="btn sm" disabled={parse(custom) === null || parse(custom) === current} onClick={() => { const v = parse(custom); if (v !== null) setDayChange(v); }}>Use this</button>
      </div>
      <p class="sub small">Right now your day starts at <strong>{current ? clockText(current) : 'midnight'}</strong>. The timeline, totals, gaps and plan all follow it.</p>
      {offer ? (
        <div class="md-offer" role="note">
          <Icon name="sparkle" size={16} />
          <div>
            <strong>Suggested: start your day at {clockText(offer.minutes)}</strong>
            <p class="sub small">Over {plural(offer.days, 'day')} you were usually quiet between about {clockText(offer.quietFrom)} and {clockText(offer.quietTo)}. A day starting at {clockText(offer.minutes)} keeps each evening and the night after it together.</p>
            <button type="button" class="btn sm primary" onClick={() => setDayChange(offer.minutes)}>Use {clockText(offer.minutes)}</button>
          </div>
        </div>
      ) : suggestion ? (
        <p class="sub small">Your tracked days suggest this is already a good setting.</p>
      ) : (
        <p class="sub small">After a few days of tracking, Tempo can suggest a time from your own pattern.</p>
      )}
    </div>
  );
}

/* ---------- the activity library ---------- */

function ActivitiesTab() {
  const s = useData();
  const now = useNow(60_000);
  useQuiet();
  const cats = useMemo(() => [...s.categories()].sort((a, b) => a.name.localeCompare(b.name)), [s.getVersion()]); // eslint-disable-line react-hooks/exhaustive-deps
  const suggestions = useMemo(
    () => suggestActivities(s.entries(), s.categories(), now).filter((x) => !isSkipped(x.key)).slice(0, 6),
    [s.getVersion(), now], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const counts = useMemo(() => {
    const isRest = restChecker(s.categories());
    return { rest: s.entries().filter((e) => isRest(e)).length };
  }, [s.getVersion()]); // eslint-disable-line react-hooks/exhaustive-deps
  const all = cats.flatMap((c) => (c.activities ?? []).map((a) => ({ c, a })));
  const [adding, setAdding] = useState(false);

  return (
    <div class="md-body">
      <p class="sub">Name the things you do often. Tempo then recognises other spellings (without caring about case or accents), fills in the category, and knows how long they usually take. Rest, like sleep, is shown but kept out of “where my day went”.</p>

      {suggestions.length > 0 && (
        <section aria-label="Suggested from your history">
          <h3 class="eyebrow">Found in your history</h3>
          <ul class="act-sugg">
            {suggestions.map((x) => <Suggestion key={x.key} x={x} cats={cats} />)}
          </ul>
        </section>
      )}

      <section aria-label="Your activities">
        <div class="act-head">
          <h3 class="eyebrow">Your activities</h3>
          <button type="button" class="btn sm" onClick={() => setAdding(true)}><Icon name="plus" size={14} /> New activity</button>
        </div>
        {adding && <Editor cats={cats} onDone={() => setAdding(false)} />}
        {all.length === 0 && !adding ? (
          <p class="sub small">Nothing here yet. Accept a suggestion above, or add one yourself.{counts.rest ? ` Sleep is already recognised on its own (${plural(counts.rest, 'entry', 'entries')}).` : ''}</p>
        ) : (
          <ul class="act-list">
            {all.map(({ c, a }) => <Row key={a.id} c={c} a={a} cats={cats} />)}
          </ul>
        )}
      </section>
    </div>
  );
}

function Suggestion({ x, cats }: { x: ActivitySuggestion; cats: Category[] }) {
  const [name, setName] = useState(x.name);
  const [categoryId, setCategoryId] = useState<ID>(x.categoryId ?? cats[0]?.id ?? '');
  const [fill, setFill] = useState(x.uncategorised.length > 0);
  const [respell, setRespell] = useState(false);
  const spellings = x.aliases.length + 1;
  return (
    <li class="act-card">
      <div class="act-top">
        <input class="ctl act-name" aria-label="Activity name" value={name} maxLength={60} onInput={(e) => setName(e.currentTarget.value)} />
        <select class="ctl select-ctl" aria-label="Category" value={categoryId} onChange={(e) => setCategoryId(e.currentTarget.value)}>
          {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      <p class="sub small">
        {plural(x.count, 'entry', 'entries')} · {fmtDuration(x.totalMs)}{x.typicalMin ? ` · usually ${fmtDuration(x.typicalMin * MIN)}` : ''}{x.rest ? ' · rest' : ''}
        {spellings > 1 && <> · written {plural(spellings, 'way', 'ways')}: {[x.name, ...x.aliases].slice(0, 4).join(', ')}{spellings > 4 ? '…' : ''}</>}
      </p>
      {x.uncategorised.length > 0 && (
        <label class="check-inline"><input type="checkbox" checked={fill} onChange={(e) => setFill(e.currentTarget.checked)} /> <span>Fill in the category on {plural(x.uncategorised.length, 'past entry', 'past entries')} that {x.uncategorised.length === 1 ? 'has' : 'have'} none</span></label>
      )}
      {x.respelled.length > 0 && (
        <label class="check-inline"><input type="checkbox" checked={respell} onChange={(e) => setRespell(e.currentTarget.checked)} /> <span>Also use “{name || x.name}” as the title on {plural(x.respelled.length, 'past entry', 'past entries')}</span></label>
      )}
      <div class="act-actions">
        <button type="button" class="btn sm primary" disabled={!categoryId || !name.trim()} onClick={() => acceptActivity(x, { categoryId, name, fillEmpty: fill, respell })}>Add to library</button>
        <button type="button" class="btn sm ghost" onClick={() => skipSuggestion(x.key)}>Not now</button>
      </div>
    </li>
  );
}

function Row({ c, a, cats }: { c: Category; a: Activity; cats: Category[] }) {
  const [open, setOpen] = useState(false);
  if (open) return <li class="act-card"><Editor cats={cats} initial={{ c, a }} onDone={() => setOpen(false)} /></li>;
  return (
    <li class="act-row">
      <button type="button" class="link-row" onClick={() => setOpen(true)} aria-label={`Edit ${a.name}`}>
        <span class="lr-name"><i class="swatch" style={{ background: catColor(c) }} />{a.name}{a.rest && <span class="badge-mini">rest</span>}</span>
        <span class="sub small">{c.name}{a.typicalMin ? ` · ${fmtDuration(a.typicalMin * MIN)}` : ''}{a.aliases.length ? ` · ${plural(a.aliases.length, 'other spelling', 'other spellings')}` : ''}</span>
      </button>
    </li>
  );
}

function Editor({ cats, initial, onDone }: { cats: Category[]; initial?: { c: Category; a: Activity }; onDone: () => void }) {
  const [name, setName] = useState(initial?.a.name ?? '');
  const [aliases, setAliases] = useState((initial?.a.aliases ?? []).join(', '));
  const [categoryId, setCategoryId] = useState<ID>(initial?.c.id ?? cats[0]?.id ?? '');
  const [typical, setTyp] = useState(initial?.a.typicalMin ? String(initial.a.typicalMin) : '');
  const [rest, setRest] = useState(!!initial?.a.rest);
  const s = useData();
  const clash = useMemo(() => {
    const f = fold(name);
    if (!f) return null;
    for (const c of s.categories()) for (const x of c.activities ?? []) if (x.id !== initial?.a.id && [x.name, ...x.aliases].some((t) => fold(t) === f)) return x.name;
    return null;
  }, [name, s.getVersion()]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = () => {
    const next: Activity = {
      id: initial?.a.id ?? newId(),
      name: name.trim(),
      aliases: aliases.split(/[,\n]/).map((x) => x.trim()).filter(Boolean),
      typicalMin: Number(typical) > 0 ? Number(typical) : undefined,
      rest: rest || undefined,
    };
    if (initial && initial.c.id !== categoryId) {
      saveActivities(initial.c.id, (initial.c.activities ?? []).filter((x) => x.id !== next.id));
      const target = s.category(categoryId);
      if (target) saveActivities(categoryId, [...(target.activities ?? []), next]);
    } else {
      const cat = s.category(categoryId);
      if (!cat) return;
      const list = cat.activities ?? [];
      saveActivities(categoryId, initial ? list.map((x) => (x.id === next.id ? next : x)) : [...list, next]);
    }
    onDone();
  };
  const remove = () => {
    if (!initial) return;
    saveActivities(initial.c.id, (initial.c.activities ?? []).filter((x) => x.id !== initial.a.id));
    onDone();
  };
  return (
    <div class="act-editor">
      <div class="act-top">
        <input class="ctl act-name" aria-label="Activity name" placeholder="Name, e.g. Namaz" value={name} maxLength={60} autoFocus onInput={(e) => setName(e.currentTarget.value)} />
        <select class="ctl select-ctl" aria-label="Category" value={categoryId} onChange={(e) => setCategoryId(e.currentTarget.value)}>
          {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      <div class="field">
        <label for="act-alias">Other ways you write it</label>
        <input id="act-alias" class="ctl" placeholder="namz, ikindi namazı" value={aliases} onInput={(e) => setAliases(e.currentTarget.value)} />
      </div>
      <div class="field inline">
        <label for="act-typ">Usually takes (minutes)</label>
        <input id="act-typ" class="ctl mono num-ctl" inputMode="numeric" value={typical} onInput={(e) => setTyp(e.currentTarget.value.replace(/\D/g, '').slice(0, 4))} />
      </div>
      <label class="check-inline"><input type="checkbox" checked={rest} onChange={(e) => setRest(e.currentTarget.checked)} /> <span>This is rest (sleep, a nap): keep it out of “where my day went”</span></label>
      {clash && <p class="warn-text"><Icon name="alert" size={12} /> “{clash}” already uses this name or spelling.</p>}
      <div class="act-actions">
        <button type="button" class="btn sm primary" disabled={!name.trim() || !categoryId || !!clash} onClick={save}>{initial ? 'Save' : 'Add'}</button>
        <button type="button" class="btn sm ghost" onClick={onDone}>Cancel</button>
        {initial && <button type="button" class="btn sm ghost danger" onClick={remove}>Remove</button>}
      </div>
    </div>
  );
}



/* ---------- backup and restore ---------- */

const ago = (t: number, now: number): string => {
  const days = Math.floor((now - t) / 86_400_000);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
};

function DataTab() {
  const s = useData();
  const now = useNow(60_000);
  useQuiet();
  const last = lastBackup();
  const [loaded, setLoaded] = useState<{ name: string; data: BackupData } | null>(null);
  const [error, setError] = useState('');
  const [updateNewer, setUpdateNewer] = useState(false);
  const plan = useMemo(() => (loaded ? planImport(s.snap, loaded.data, { updateNewer }, Date.now()) : null), [loaded, updateNewer, s.getVersion()]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = async (file: File | undefined) => {
    setError('');
    setLoaded(null);
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) { setError('That file is larger than 25 MB, which is more than a Tempo backup should be.'); return; }
    let text = '';
    try { text = await file.text(); } catch { setError('The file couldn’t be read.'); return; }
    const r = parseBackup(text, Date.now(), newId);
    if (!r.ok) setError(r.reason);
    else setLoaded({ name: file.name, data: r.data });
  };
  const kindText = loaded?.data.kind === 'tempo-json' ? 'Tempo backup' : loaded?.data.kind === 'tempo-csv' ? 'Tempo spreadsheet' : 'table export';
  const range = plan?.range ? `${fmtDayLong(plan.range.from)} to ${fmtDayLong(plan.range.to)}` : '';

  return (
    <div class="md-body">
      <section aria-label="Save a copy">
        <h3 class="eyebrow">Save a copy</h3>
        <p class="sub">A backup holds everything: entries, categories and activities, plans, projects and goals. Keep it somewhere safe; you can restore it here at any time.</p>
        <div class="act-actions">
          <button type="button" class="btn primary" onClick={() => void exportData('json')}><Icon name="download" size={14} /> Save a backup</button>
          <button type="button" class="btn" onClick={() => void exportData('csv')}><Icon name="download" size={14} /> Save a spreadsheet</button>
        </div>
        <p class="sub small">{last ? `Last backup from this device: ${ago(last, now)}.` : 'No backup has been saved from this device yet.'} The spreadsheet lists entries only, for Excel or Sheets.</p>
      </section>

      <section aria-label="Bring data in">
        <h3 class="eyebrow">Bring data in</h3>
        <p class="sub">Choose a Tempo backup (.json) or spreadsheet (.csv). Nothing is replaced: Tempo adds what is missing, skips what you already have or deleted, and shows you what will happen first.</p>
        <label class="btn file-btn">
          <Icon name="upload" size={14} /> Choose a file
          <input type="file" accept=".json,.csv,application/json,text/csv,text/plain" onChange={(e) => { void pick(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} />
        </label>
        {error && <p class="warn-text" role="alert"><Icon name="alert" size={12} /> {error}</p>}
        {loaded && plan && (
          <div class="import-plan" role="status">
            <strong>{loaded.name}</strong>
            <p class="sub small">{kindText}{loaded.data.exportedAt ? `, saved ${loaded.data.exportedAt.slice(0, 10)}` : ''}</p>
            <ul class="plan-list">
              <li><b>{plan.addEntries.length}</b> {plan.addEntries.length === 1 ? 'entry' : 'entries'} will be added{range ? ` (${range})` : ''}</li>
              {plan.updateEntries.length > 0 && <li><b>{plan.updateEntries.length}</b> of yours will be replaced by newer versions from the file</li>}
              {plan.addCategories.length > 0 && <li><b>{plan.addCategories.length}</b> new {plan.addCategories.length === 1 ? 'category' : 'categories'}: {plan.addCategories.map((c) => c.name).slice(0, 4).join(', ')}{plan.addCategories.length > 4 ? '…' : ''}</li>}
              {(plan.addTasks.length + plan.addProjects.length + plan.addGoals.length) > 0 && <li>{plan.addTasks.length} tasks, {plan.addProjects.length} projects and {plan.addGoals.length} goals will be added</li>}
              {plan.same + plan.duplicates > 0 && <li class="muted">{plan.same + plan.duplicates} already here, skipped</li>}
              {plan.keptYours > 0 && <li class="muted">{plan.keptYours} differ from yours; yours are kept</li>}
              {plan.deletedByYou > 0 && <li class="muted">{plan.deletedByYou} you deleted earlier stay deleted</li>}
              {plan.skipped > 0 && <li class="muted">{plan.skipped} rows couldn’t be read and were left out</li>}
              {plan.overlaps > 0 && <li class="warn-text"><Icon name="alert" size={12} /> {plan.overlaps} of the new entries overlap time you already have. You can fix them on the timeline afterwards.</li>}
            </ul>
            <label class="check-inline"><input type="checkbox" checked={updateNewer} onChange={(e) => setUpdateNewer(e.currentTarget.checked)} /> <span>Where the file has a newer version of an entry I already have, use the file’s</span></label>
            <div class="act-actions">
              <button type="button" class="btn primary" disabled={isEmptyPlan(plan)} onClick={() => { applyImport(plan); setLoaded(null); ui.set({ myDay: null }); }}>{isEmptyPlan(plan) ? 'Nothing to import' : 'Import'}</button>
              <button type="button" class="btn ghost" onClick={() => setLoaded(null)}>Cancel</button>
            </div>
          </div>
        )}
        <p class="sub small">Settings on this device, like when your day starts, are not part of an import.</p>
      </section>
    </div>
  );
}
