import { getLang, setLang, T, t, tn } from '../i18n';
import { useMemo, useState } from 'preact/hooks';
import { acceptActivity, applyImport, exportData, saveActivities, setDayChange } from '../actions';
import { MAX_IMPORT_BYTES, isEmptyPlan, parseBackup, planImport, type BackupData } from '../core/backup';
import { fold, restChecker, suggestActivities, type ActivitySuggestion } from '../core/activities';
import { clockText, suggestDayChange } from '../core/dayboundary';
import { newId } from '../core/state';
import { MAX_DAY_CHANGE, fmtDuration, MIN } from '../core/time';
import type { Activity, Category, ID } from '../core/types';
import { useModal } from './dialog';
import { catColor } from './helpers';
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

const CHOICES = [0, 180, 240, 300, 360, 420].map((m) => ({ m, label: m === 0 ? T('Midnight') : clockText(m) }));

function Dialog({ first }: { first: 'day' | 'activities' | 'data' }) {
  const [tab, setTab] = useState(first);
  const close = () => ui.set({ myDay: null });
  const m = useModal(close);
  return (
    <dialog class="sheet wide myday" ref={m.ref} onCancel={m.onCancel} onClick={m.onClick} aria-labelledby="md-title">
      <div class="dlg">
        <header class="dlg-head">
          <h2 id="md-title">{t('My day, activities and data')}</h2>
          <button type="button" class="icon-btn" aria-label={t('Close')} onClick={close}><Icon name="x" /></button>
        </header>
        <div class="seg-switch" role="tablist" aria-label={t('Sections')}>
          <button type="button" role="tab" aria-selected={tab === 'day'} class={tab === 'day' ? 'on' : ''} onClick={() => setTab('day')}>{t('When my day starts')}</button>
          <button type="button" role="tab" aria-selected={tab === 'activities'} class={tab === 'activities' ? 'on' : ''} onClick={() => setTab('activities')}>{t('Activities')}</button>
          <button type="button" role="tab" aria-selected={tab === 'data'} class={tab === 'data' ? 'on' : ''} onClick={() => setTab('data')}>{t('Backup')}</button>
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
      <p class="sub">{t('Most days change at midnight. If you stay up later, the hours after midnight belong to the evening before, so a night out is not cut in two. Nothing you saved moves: days are only read differently, and you can change this any time.')}</p>
      <div class="chips" role="radiogroup" aria-label={t('Day starts at')}>
        {CHOICES.map((c) => (
          <button key={c.m} type="button" role="radio" aria-checked={current === c.m} class={`chip${current === c.m ? ' on' : ''}`} onClick={() => { setCustom(''); if (c.m !== current) setDayChange(c.m); }}>{t(c.label)}</button>
        ))}
      </div>
      <div class="field inline">
        <label for="md-custom">{t('Another time')}</label>
        <input id="md-custom" class="ctl mono time-ctl" type="time" value={custom} onInput={(e) => setCustom(e.currentTarget.value)} />
        <button type="button" class="btn sm" disabled={parse(custom) === null || parse(custom) === current} onClick={() => { const v = parse(custom); if (v !== null) setDayChange(v); }}>{t('Use this')}</button>
      </div>
      <p class="sub small">{t('Right now your day starts at')} <strong>{current ? clockText(current) : t('midnight')}</strong>{t('. The timeline, totals, gaps and plan all follow it.')}</p>
      {offer ? (
        <div class="md-offer" role="note">
          <Icon name="sparkle" size={16} />
          <div>
            <strong>{t('Suggested: start your day at {clockText}', { clockText: clockText(offer.minutes) })}</strong>
            <p class="sub small">{tn(offer.days, 'Over {n} day you were usually quiet between about {clockText} and {clockText2}. A day starting at {clockText3} keeps each evening and the night after it together.', 'Over {n} days you were usually quiet between about {clockText} and {clockText2}. A day starting at {clockText3} keeps each evening and the night after it together.', { clockText: clockText(offer.quietFrom), clockText2: clockText(offer.quietTo), clockText3: clockText(offer.minutes) })}</p>
            <button type="button" class="btn sm primary" onClick={() => setDayChange(offer.minutes)}>{t('Use {clockText}', { clockText: clockText(offer.minutes) })}</button>
          </div>
        </div>
      ) : suggestion ? (
        <p class="sub small">{t('Your tracked days suggest this is already a good setting.')}</p>
      ) : (
        <p class="sub small">{t('After a few days of tracking, Tempo can suggest a time from your own pattern.')}</p>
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
      <p class="sub">{t('Name the things you do often. Tempo then recognises other spellings (without caring about case or accents), fills in the category, and knows how long they usually take. Rest, like sleep, is shown but kept out of “where my day went”.')}</p>

      {suggestions.length > 0 && (
        <section aria-label={t('Suggested from your history')}>
          <h3 class="eyebrow">{t('Found in your history')}</h3>
          <ul class="act-sugg">
            {suggestions.map((x) => <Suggestion key={x.key} x={x} cats={cats} />)}
          </ul>
        </section>
      )}

      <section aria-label={t('Your activities')}>
        <div class="act-head">
          <h3 class="eyebrow">{t('Your activities')}</h3>
          <button type="button" class="btn sm" onClick={() => setAdding(true)}><Icon name="plus" size={14} /> {t('New activity')}</button>
        </div>
        {adding && <Editor cats={cats} onDone={() => setAdding(false)} />}
        {all.length === 0 && !adding ? (
          <p class="sub small">{(t('Nothing here yet. Accept a suggestion above, or add one yourself.') + (counts.rest ? ' ' + tn(counts.rest, 'Sleep is already recognised on its own ({n} entry).', 'Sleep is already recognised on its own ({n} entries).') : ''))}</p>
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
        <input class="ctl act-name" aria-label={t('Activity name')} value={name} maxLength={60} onInput={(e) => setName(e.currentTarget.value)} />
        <select class="ctl select-ctl" aria-label={t('Category')} value={categoryId} onChange={(e) => setCategoryId(e.currentTarget.value)}>
          {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      <p class="sub small">
        {tn(x.count, '{n} entry', '{n} entries')} · {fmtDuration(x.totalMs)}{x.typicalMin ? ' · ' + t('usually {time}', { time: fmtDuration(x.typicalMin * MIN) }) : ''}{x.rest ? ' · ' + t('rest') : ''}
        {spellings > 1 && <> {tn(spellings, '· written {n} way: {join}{v}', '· written {n} ways: {join}{v}', { join: [x.name, ...x.aliases].slice(0, 4).join(', '), v: spellings > 4 ? '…' : '' })}</>}
      </p>
      {x.uncategorised.length > 0 && (
        <label class="check-inline"><input type="checkbox" checked={fill} onChange={(e) => setFill(e.currentTarget.checked)} /> <span>{tn(x.uncategorised.length, 'Fill in the category on {n} past entry that has none', 'Fill in the category on {n} past entries that have none')}</span></label>
      )}
      {x.respelled.length > 0 && (
        <label class="check-inline"><input type="checkbox" checked={respell} onChange={(e) => setRespell(e.currentTarget.checked)} /> <span>{tn(x.respelled.length, 'Also use “{v}” as the title on {n} past entry', 'Also use “{v}” as the title on {n} past entries', { v: name || x.name })}</span></label>
      )}
      <div class="act-actions">
        <button type="button" class="btn sm primary" disabled={!categoryId || !name.trim()} onClick={() => acceptActivity(x, { categoryId, name, fillEmpty: fill, respell })}>{t('Add to library')}</button>
        <button type="button" class="btn sm ghost" onClick={() => skipSuggestion(x.key)}>{t('Not now')}</button>
      </div>
    </li>
  );
}

function Row({ c, a, cats }: { c: Category; a: Activity; cats: Category[] }) {
  const [open, setOpen] = useState(false);
  if (open) return <li class="act-card"><Editor cats={cats} initial={{ c, a }} onDone={() => setOpen(false)} /></li>;
  return (
    <li class="act-row">
      <button type="button" class="link-row" onClick={() => setOpen(true)} aria-label={t('Edit {name}', { name: a.name })}>
        <span class="lr-name"><i class="swatch" style={{ background: catColor(c) }} />{a.name}{a.rest && <span class="badge-mini">{t('rest')}</span>}</span>
        <span class="sub small">{c.name}{a.typicalMin ? ` · ${fmtDuration(a.typicalMin * MIN)}` : ''}{a.aliases.length ? ' · ' + tn(a.aliases.length, '{n} other spelling', '{n} other spellings') : ''}</span>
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
    for (const c of s.categories()) for (const x of c.activities ?? []) if (x.id !== initial?.a.id && [x.name, ...x.aliases].some((tsk) => fold(tsk) === f)) return x.name;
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
        <input class="ctl act-name" aria-label={t('Activity name')} placeholder={t('Name, e.g. Namaz')} value={name} maxLength={60} autoFocus onInput={(e) => setName(e.currentTarget.value)} />
        <select class="ctl select-ctl" aria-label={t('Category')} value={categoryId} onChange={(e) => setCategoryId(e.currentTarget.value)}>
          {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      <div class="field">
        <label for="act-alias">{t('Other ways you write it')}</label>
        <input id="act-alias" class="ctl" placeholder={t('namz, ikindi namazı')} value={aliases} onInput={(e) => setAliases(e.currentTarget.value)} />
      </div>
      <div class="field inline">
        <label for="act-typ">{t('Usually takes (minutes)')}</label>
        <input id="act-typ" class="ctl mono num-ctl" inputMode="numeric" value={typical} onInput={(e) => setTyp(e.currentTarget.value.replace(/\D/g, '').slice(0, 4))} />
      </div>
      <label class="check-inline"><input type="checkbox" checked={rest} onChange={(e) => setRest(e.currentTarget.checked)} /> <span>{t('This is rest (sleep, a nap): keep it out of “where my day went”')}</span></label>
      {clash && <p class="warn-text"><Icon name="alert" size={12} /> {t('“{clash}” already uses this name or spelling.', { clash })}</p>}
      <div class="act-actions">
        <button type="button" class="btn sm primary" disabled={!name.trim() || !categoryId || !!clash} onClick={save}>{initial ? t('Save') : t('Add')}</button>
        <button type="button" class="btn sm ghost" onClick={onDone}>{t('Cancel')}</button>
        {initial && <button type="button" class="btn sm ghost danger" onClick={remove}>{t('Remove')}</button>}
      </div>
    </div>
  );
}



/* ---------- backup and restore ---------- */

const ago = (tsk: number, now: number): string => {
  const days = Math.floor((now - tsk) / 86_400_000);
  return days <= 0 ? t('today') : days === 1 ? t('yesterday') : t('{n} days ago', { n: days });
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
    if (file.size > MAX_IMPORT_BYTES) { setError(t('That file is larger than 25 MB, which is more than a Tempo backup should be.')); return; }
    let text = '';
    try { text = await file.text(); } catch { setError(t('The file couldn’t be read.')); return; }
    const r = parseBackup(text, Date.now(), newId);
    if (!r.ok) setError(r.reason);
    else setLoaded({ name: file.name, data: r.data });
  };
  const kindText = loaded?.data.kind === 'tempo-json' ? t('Tempo backup') : loaded?.data.kind === 'tempo-csv' ? t('Tempo spreadsheet') : t('table export');
  const range = plan?.range ? t('{from} to {to}', { from: fmtDayLong(plan.range.from), to: fmtDayLong(plan.range.to) }) : '';

  return (
    <div class="md-body">
      <section aria-label={t('Language')}>
        <h3 class="eyebrow">{t('Language')}</h3>
        <div class="chips" role="radiogroup" aria-label={t('Language')}>
          {(['en', 'tr'] as const).map((l) => (
            <button key={l} type="button" role="radio" aria-checked={getLang() === l} class={`chip${getLang() === l ? ' on' : ''}`} onClick={() => setLang(l)}>{l === 'en' ? t('English') : 'Türkçe'}</button>
          ))}
        </div>
      </section>
      <section aria-label={t('Save a copy')}>
        <h3 class="eyebrow">{t('Save a copy')}</h3>
        <p class="sub">{t('A backup holds everything: entries, categories and activities, plans, projects and goals. Keep it somewhere safe; you can restore it here at any time.')}</p>
        <div class="act-actions">
          <button type="button" class="btn primary" onClick={() => void exportData('json')}><Icon name="download" size={14} /> {t('Save a backup')}</button>
          <button type="button" class="btn" onClick={() => void exportData('csv')}><Icon name="download" size={14} /> {t('Save a spreadsheet')}</button>
        </div>
        <p class="sub small">{((last ? t('Last backup from this device: {when}.', { when: ago(last, now) }) : t('No backup has been saved from this device yet.')) + ' ' + t('The spreadsheet lists entries only, for Excel or Sheets.'))}</p>
      </section>

      <section aria-label={t('Bring data in')}>
        <h3 class="eyebrow">{t('Bring data in')}</h3>
        <p class="sub">{t('Choose a Tempo backup (.json) or spreadsheet (.csv). Nothing is replaced: Tempo adds what is missing, skips what you already have or deleted, and shows you what will happen first.')}</p>
        <label class="btn file-btn">
          <Icon name="upload" size={14} /> {t('Choose a file')}
          <input type="file" accept=".json,.csv,application/json,text/csv,text/plain" onChange={(e) => { void pick(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} />
        </label>
        {error && <p class="warn-text" role="alert"><Icon name="alert" size={12} /> {error}</p>}
        {loaded && plan && (
          <div class="import-plan" role="status">
            <strong>{loaded.name}</strong>
            <p class="sub small">{kindText}{loaded.data.exportedAt ? `, saved ${loaded.data.exportedAt.slice(0, 10)}` : ''}</p>
            <ul class="plan-list">
              <li><b>{plan.addEntries.length}</b> {(range ? tn(plan.addEntries.length, 'entry will be added ({range})', 'entries will be added ({range})', { range }) : tn(plan.addEntries.length, 'entry will be added', 'entries will be added'))}</li>
              {plan.updateEntries.length > 0 && <li><b>{plan.updateEntries.length}</b> {t('of yours will be replaced by newer versions from the file')}</li>}
              {plan.addCategories.length > 0 && <li><b>{plan.addCategories.length}</b> {tn(plan.addCategories.length, 'new category: {join}{v2}', 'new categories: {join}{v2}', { join: plan.addCategories.map((c) => c.name).slice(0, 4).join(', '), v2: plan.addCategories.length > 4 ? '…' : '' })}</li>}
              {(plan.addTasks.length + plan.addProjects.length + plan.addGoals.length) > 0 && <li>{t('{length} tasks, {length2} projects and {length3} goals will be added', { length: plan.addTasks.length, length2: plan.addProjects.length, length3: plan.addGoals.length })}</li>}
              {plan.same + plan.duplicates > 0 && <li class="muted">{t('{n} already here, skipped', { n: plan.same + plan.duplicates })}</li>}
              {plan.keptYours > 0 && <li class="muted">{t('{keptYours} differ from yours; yours are kept', { keptYours: plan.keptYours })}</li>}
              {plan.deletedByYou > 0 && <li class="muted">{t('{deletedByYou} you deleted earlier stay deleted', { deletedByYou: plan.deletedByYou })}</li>}
              {plan.skipped > 0 && <li class="muted">{t('{skipped} rows couldn’t be read and were left out', { skipped: plan.skipped })}</li>}
              {plan.overlaps > 0 && <li class="warn-text"><Icon name="alert" size={12} /> {t('{overlaps} of the new entries overlap time you already have. You can fix them on the timeline afterwards.', { overlaps: plan.overlaps })}</li>}
            </ul>
            <label class="check-inline"><input type="checkbox" checked={updateNewer} onChange={(e) => setUpdateNewer(e.currentTarget.checked)} /> <span>{t('Where the file has a newer version of an entry I already have, use the file’s')}</span></label>
            <div class="act-actions">
              <button type="button" class="btn primary" disabled={isEmptyPlan(plan)} onClick={() => { applyImport(plan); setLoaded(null); ui.set({ myDay: null }); }}>{isEmptyPlan(plan) ? t('Nothing to import') : t('Import')}</button>
              <button type="button" class="btn ghost" onClick={() => setLoaded(null)}>{t('Cancel')}</button>
            </div>
          </div>
        )}
        <p class="sub small">{t('Settings on this device, like when your day starts, are not part of an import.')}</p>
      </section>
    </div>
  );
}
