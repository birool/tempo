import { t } from '../i18n';
import { useEffect, useRef, useState } from 'preact/hooks';
import { deleteEntry, mergeEntryPair, splitEntryAt } from '../actions';
import { store } from '../app';
import { fold, matchActivity } from '../core/activities';
import { guessCategory, usualLength } from '../core/reconstruct';
import type { PickItem } from '../core/picker';
import { carryForThread, cleanData, fieldsForEntry, missingRequired } from '../core/fields';
import { suggestForGap } from '../core/suggest';
import { mergeCandidates } from '../core/timeline-edit';
import { suggestPlacement } from '../core/inbox';
import { PROVENANCE_TEXT, markCorrected, provenance } from '../core/provenance';
import { MIN, activeMs, findOverlaps, fmtDuration, fmtTime, parseInputKeeping, toLocalInput, trimNeighbours } from '../core/time';
import type { Entry, FieldData, FieldValue, Pause } from '../core/types';
import { CategoryCombobox, TagInput } from './ComboInput';
import { cleanCtx, contextChoices, secondaryProblem } from '../core/layers';
import type { Secondary } from '../core/types';
import { newId } from '../core/state';
import { useModal } from './dialog';
import { FieldInput } from './FieldInput';
import { catColor, entryName } from './helpers';
import { useData, useNow, useUi } from './hooks';
import { Icon } from './icons';
// import { ProjectSelect } from './ProjectSelect';
import { ProjectCombo } from './ProjectCombo';
import { MOD } from './TimerCard';
import { ActivityPicker } from './ActivityPicker';
import { TimeRange } from './TimeRange';
import { ui, type Sheet } from './ui-state';

const pad = (n: number) => String(n).padStart(2, '0');
const clockOf = (ts: number) => `${pad(new Date(ts).getHours())}:${pad(new Date(ts).getMinutes())}`;

/** A time of day ("14:30") placed on the same day as `ref`. */
function onDayOf(ref: number, hhmm: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!m) return null;
  const d = new Date(ref);
  d.setHours(Number(m[1]), Number(m[2]), 0, 0);
  return d.getTime();
}

export function EntrySheet() {
  const { sheet } = useUi();
  const s = useData();
  const missing = sheet?.mode === 'edit' && (!s.snap.entries[sheet.id] || s.snap.entries[sheet.id].deleted);
  useEffect(() => {
    if (missing) ui.closeSheet();
  }, [missing]);
  if (!sheet || missing) return null;
  const key = sheet.mode === 'edit' ? sheet.id : `new-${sheet.draft.start}-${sheet.draft.end}`;
  return <SheetDialog key={key} sheet={sheet} />;
}

function SheetDialog({ sheet }: { sheet: Sheet }) {
  const s = useData();
  const now = useNow(30_000);
  const m = useModal(() => ui.closeSheet());
  const src: Entry | undefined = sheet.mode === 'edit' ? s.snap.entries[sheet.id] : undefined;
  const draft = sheet.mode === 'new' ? sheet.draft : undefined;
  const running = !!src && src.end === null;

  const [title, setTitle] = useState(src?.title ?? draft?.title ?? '');
  const libMatch = title.trim() ? matchActivity(s.categories(), title) : null;
  const [catText, setCatText] = useState(() => s.category(src?.categoryId ?? draft?.categoryId ?? null)?.name ?? '');
  const [tags, setTags] = useState<string[]>(src?.tags ?? draft?.tags ?? []);
  const [note, setNote] = useState(src?.note ?? '');
  const [ctx, setCtx] = useState(src?.ctx ?? '');
  const [secs, setSecs] = useState<Secondary[]>(src?.secondary ?? []);
  const [projectId, setProjectId] = useState<string | null>(src?.projectId ?? null);
  const [data, setData] = useState<FieldData>(src?.data ?? draft?.data ?? {});
  // An inbox note only knows a rough window, so it opens on a short stretch of it that is free, not on the whole window.
  const place = src?.inbox ? suggestPlacement(src, s.entries(), now) : null;
  const [startStr, setStartStr] = useState(toLocalInput(place?.start ?? src?.start ?? (draft as NonNullable<typeof draft>).start));
  const [endStr, setEndStr] = useState(place ? toLocalInput(place.end) : src ? (src.end === null ? '' : toLocalInput(src.end)) : toLocalInput((draft as NonNullable<typeof draft>).end));
  const [pauses, setPauses] = useState<Pause[]>(src?.pauses ?? []);
  // A new entry is picked from what you usually do, not typed field by field; the plain fields are one tap away.
  const [changing, setChanging] = useState(false);
  const [showNames, setShowNames] = useState(false);
  const [usualMin, setUsualMin] = useState<number | undefined>(undefined);
  const [trim, setTrim] = useState(true);
  const [error, setError] = useState('');
  const [splitStr, setSplitStr] = useState('');
  // Filling a gap from memory is a guess until the user says otherwise.
  const [estimated, setEstimated] = useState(src ? src.certainty === 'estimated' || !!src.inbox : !!draft?.gap);

  const startTs = parseInputKeeping(src?.start ?? null, startStr);
  const endTs = running ? null : parseInputKeeping(src?.end ?? null, endStr);
  const timesOk = !Number.isNaN(startTs) && (running ? startTs <= now : endTs !== null && !Number.isNaN(endTs) && endTs > startTs);
  const cat = s.categories().find((c) => c.name.toLowerCase() === catText.trim().toLowerCase());
  const task = src?.taskId ? s.snap.tasks?.[src.taskId] : undefined;
  const fields = fieldsForEntry(src ?? {}, cat, task);
  const overlaps = timesOk ? findOverlaps(s.entries(), { id: src?.id ?? '', start: startTs, end: endTs }, now) : [];
  const partial = trimNeighbours(overlaps, { start: startTs, end: endTs ?? now });
  const covered = overlaps.filter((o) => !partial.some((p) => p.id === o.entry.id) && o.entry.end !== null && o.entry.start >= startTs && (o.entry.end as number) <= (endTs ?? now));
  const active = timesOk ? activeMs({ start: startTs, end: endTs, pauses } as Entry, now) : 0;

  const gapSuggestions = draft?.gap ? suggestForGap(s.entries(), { start: draft.start, end: draft.end }, now, 4) : [];

  const neighbours = src ? mergeCandidates(s.entries(), src, now) : { prev: null, next: null };
  const splitDefault = timesOk ? clockOf(startTs + Math.round(((endTs ?? now) - startTs) / 2 / (5 * MIN)) * 5 * MIN) : '';
  const doSplit = () => {
    if (!src || !timesOk) return;
    const at = onDayOf(startTs, splitStr || splitDefault);
    const ts = at === null ? null : at < startTs ? at + 86_400_000 : at;
    if (ts === null || !splitEntryAt(src.id, ts)) {
      setError(t('Pick a split time inside this entry, at least a minute from each end.'));
      return;
    }
    ui.closeSheet();
  };

  const pick = (item: PickItem) => {
    const c = item.categoryId ? s.category(item.categoryId) : undefined;
    setTitle(item.title);
    setCatText(item.categoryName);
    setData(item.source === 'yours' ? carryForThread(c, item.data ?? {}) : {});
    setTags(item.tags ?? []);
    setProjectId(item.projectId ?? null);
    setUsualMin(item.source === 'yours' ? Math.round(usualLength(item.title, s.entries(), s.categories()) / MIN) : item.typicalMin);
    setChanging(false);
  };
  const pickCustom = (text: string) => {
    const g = guessCategory(text, s.categories(), s.entries());
    setTitle(text);
    setCatText(s.category(g.categoryId)?.name ?? '');
    setData({});
    setProjectId(g.projectId ?? null);
    setUsualMin(undefined);
    setChanging(false);
  };
  const chosen = !src && !!title.trim() && !changing;
  // The search box goes away once something is picked; keep focus inside the form so Ctrl+Enter still saves.
  const wasChosen = useRef(chosen);
  useEffect(() => {
    const a = document.activeElement;
    // Only when focus was lost with the search box; never pull it away from something the person has since moved to.
    if (chosen && !wasChosen.current && (!a || a === document.body || a === m.ref.current)) m.ref.current?.querySelector<HTMLElement>('.pk-chosen .link-btn')?.focus();
    wasChosen.current = chosen;
  }, [chosen]);
  const chosenCat = s.categories().find((c) => c.name.toLowerCase() === catText.trim().toLowerCase());
  // The projects this kind of thing usually belongs to, one tap each; the combo below still finds any project.
  const projectHints = projectId
    ? []
    : (() => {
        const counts = new Map<string, number>();
        for (const x of s.entries()) {
          if (x.deleted || !x.projectId || x.start < now - 60 * 86_400_000) continue;
          const same = title.trim() && x.title.trim().toLowerCase() === title.trim().toLowerCase();
          if (same || (chosenCat && x.categoryId === chosenCat.id)) counts.set(x.projectId, (counts.get(x.projectId) ?? 0) + (same ? 3 : 1));
        }
        return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => s.project(id)).filter((p): p is NonNullable<typeof p> => !!p && p.status === 'active').slice(0, 3);
      })();
  const blocks = timesOk
    ? s.entries()
        .filter((e) => !e.deleted && e.id !== src?.id && e.start < startTs + 2 * 86_400_000 && (e.end ?? now) > startTs - 2 * 86_400_000)
        .map((e) => ({ start: e.start, end: e.end ?? now, color: catColor(s.category(e.categoryId)) }))
    : [];

  const setField = (key: string, v: FieldValue) => setData((d) => ({ ...d, [key]: v }));

  const setPause = (i: number, patch: Partial<Pause>) => setPauses((list) => list.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const addBreak = () => {
    const end = endTs ?? now;
    if (!timesOk) return;
    const mid = startTs + (end - startTs) / 2;
    const ps = Math.max(startTs, running ? now - 10 * MIN : mid - 5 * MIN);
    const pe = Math.min(end, running ? now : mid + 5 * MIN);
    if (pe <= ps) {
      setError(t('This entry is too short to hold a break.'));
      return;
    }
    setError('');
    setPauses([...pauses, { start: ps, end: pe }]);
  };

  const save = () => {
    const tsk = Date.now();
    if (!timesOk) {
      setError(running ? t('The start time must be valid and not in the future.') : t('Enter a start and an end, with the end after the start.'));
      return;
    }
    const end = endTs ?? tsk;
    for (const p of pauses) {
      if ((p.end !== null && p.end <= p.start) || p.start < startTs || (p.end ?? tsk) > end) {
        setError(t('Each break must start before it ends and sit inside the entry.'));
        return;
      }
    }
    if (!running) {
      const missing = missingRequired(fields, data);
      if (missing.length) {
        setError(t('Please fill in: {join}.', { join: missing.map((f) => f.label).join(', ') }));
        return;
      }
    }
    const sorted = [...pauses].sort((a, b) => a.start - b.start);
    const probe = { ...(src ?? ({} as Entry)), start: startTs, end: endTs } as Entry;
    const cleanSecs = secs.filter((x) => x.title.trim());
    const secBad = secondaryProblem(probe, cleanSecs, tsk);
    if (secBad) {
      setError(secBad);
      return;
    }
    // A new entry whose title the library knows gets its category; an existing entry is never given one behind the person's back.
    const known = !src && !catText.trim() && title.trim() ? matchActivity(store.categories(), title) : null;
    const c = catText.trim() ? store.ensureCategory(catText, tsk) : known && known.kind !== 'close' ? known.category : null;
    const categoryId = c ? c.id : null;
    let values = data;
    if (!src || categoryId !== src.categoryId) {
      const keys = new Set(fieldsForEntry(src ?? {}, c ?? undefined, task).map((f) => f.key));
      values = Object.fromEntries(Object.entries(data).filter(([k]) => keys.has(k)));
    }
    const base = { title: title.trim(), categoryId, tags, note: note.trim(), data: cleanData(values), start: startTs, projectId: projectId ?? undefined, certainty: estimated ? ('estimated' as const) : undefined, ctx: cleanCtx(ctx) || undefined, secondary: cleanSecs.length ? cleanSecs : undefined };
    if (src) {
      const next = markCorrected(src, { ...src, ...base, end: endTs, pauses: sorted }, tsk);
      store.updateEntry(src.id, { ...base, end: endTs, pauses: sorted, corrected: next.corrected, ...(src.inbox ? { inbox: undefined, source: 'capture' as const } : {}) }, tsk);
      if (trim && partial.length) store.upsertMany(partial, tsk);
      ui.closeSheet();
      ui.toast(src.inbox ? t('Placed in your day') : t('Changes saved'));
    } else {
      if (store.hasSamples()) store.clearSample(tsk);
      const e = store.logEntry({ ...base, end, source: draft?.gap ? 'gap' : 'manual' }, tsk);
      if (estimated) store.updateEntry(e.id, { certainty: 'estimated' }, tsk);
      if (trim && partial.length) store.upsertMany(partial, tsk);
      ui.closeSheet();
      ui.toast(t('Added {fmtDuration} · {entryName}', { fmtDuration: fmtDuration(activeMs(e, tsk)), entryName: entryName(e) }), { label: t('Undo'), run: () => store.removeEntry(e.id, Date.now()) });
    }
  };

  const heading = src ? (src.inbox ? t('Place this in your day') : running ? t('Edit running timer') : t('Edit entry')) : draft?.gap ? t('Fill untracked time') : t('Add an entry');

  return (
    <dialog class="sheet" ref={m.ref} onCancel={m.onCancel} onClick={m.onClick} aria-labelledby="sheet-title">
      <form
        class="dlg"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault();
            save();
          }
        }}
      >
        <header class="dlg-head">
          <h2 id="sheet-title">{heading}</h2>
          <button type="button" class="icon-btn" aria-label={t('Close')} onClick={() => ui.closeSheet()}>
            <Icon name="x" />
          </button>
        </header>

        {gapSuggestions.length > 0 && (
          <div class="gap-suggest" role="group" aria-label={t('Suggestions for this time')}>
            <span class="smart-label">{t('Likely')}</span>
            {gapSuggestions.map((g) => {
              const c = s.category(g.categoryId);
              return (
                <button
                  type="button" class="pill" key={`${g.title}|${g.categoryId}`} title={g.reason}
                  onClick={() => {
                    setTitle(g.title);
                    setCatText(c?.name ?? '');
                    setData(g.data);
                  }}
                >
                  <span class="swatch" style={{ background: catColor(c) }} />
                  <span class="pill-main">{g.title || c?.name}</span>
                  {g.title && c && <span class="pill-sub">{c.name}</span>}
                </button>
              );
            })}
          </div>
        )}

        {!src && !chosen && (
          <div class="pk-wrap">
            <ActivityPicker id="sh-pick" autoFocus onPick={pick} onCustom={pickCustom} />
            {changing && <button type="button" class="link-btn" onClick={() => setChanging(false)}>{t('Keep “{title}”', { title })}</button>}
          </div>
        )}
        {chosen && (
          <div class="pk-chosen" role="group" aria-label={t('What this entry is')}>
            <span class="swatch lg" style={{ background: catColor(chosenCat) }} />
            <div class="pk-chosen-text">
              <strong>{title}</strong>
              <span class="sub small">{catText.trim() || t('No category yet')}</span>
            </div>
            <button type="button" class="link-btn" onClick={() => setChanging(true)}>{t('Change')}</button>
            <button type="button" class="link-btn" aria-expanded={showNames} onClick={() => setShowNames(!showNames)}>{t('Rename or category')}</button>
          </div>
        )}
        {(src || (chosen && showNames)) && (
          <>
        <div class="field">
          <label for="sh-title">{t('Title')}</label>
          <input id="sh-title" class="ctl" type="text" maxLength={120} autocomplete="off" autoFocus={!src} value={title} placeholder={t('What was it?')} onInput={(e) => setTitle(e.currentTarget.value)} />
          {libMatch && (
            <p class="hint act-hint">
              <Icon name="sparkle" size={12} /> {libMatch.kind === 'name' ? t('In your library') : t('Looks like {name}', { name: libMatch.activity.name })} · {libMatch.category.name}
              {!catText.trim() && <button type="button" class="link-btn" onClick={() => setCatText(libMatch.category.name)}>{t('Use {name}', { name: libMatch.category.name })}</button>}
              {fold(title) !== fold(libMatch.activity.name) && <button type="button" class="link-btn" onClick={() => setTitle(libMatch.activity.name)}>{t('Use “{name}”', { name: libMatch.activity.name })}</button>}
            </p>
          )}
        </div>

        <div class="field">
          <label for="sh-cat">{t('Category')}</label>
          <CategoryCombobox id="sh-cat" value={catText} onChange={setCatText} onCommit={setCatText} placeholder={t('Choose or create a category')} />
        </div>

          </>
        )}

        {projectHints.length > 0 && (
          <div class="tr-chips" role="group" aria-label={t('Likely projects')}>
            <span class="smart-label">{t('Project?')}</span>
            {projectHints.map((p) => <button key={p.id} type="button" class="chip sm" onClick={() => setProjectId(p.id)}>{p.name}</button>)}
          </div>
        )}
        <ProjectCombo id="sh-project" value={projectId} onChange={setProjectId} />

        {timesOk && (
          <TimeRange
            start={startTs} end={running ? null : (endTs as number)} now={now} blocks={blocks} usualMin={usualMin}
            onChange={(a, b) => {
              setStartStr(toLocalInput(a));
              if (b !== null) setEndStr(toLocalInput(b));
            }}
          />
        )}
        <div class="grid2">
          <div class="field">
            <label for="sh-start">{t('Start time')}</label>
            <input id="sh-start" class="ctl mono" type="datetime-local" value={startStr} onInput={(e) => setStartStr(e.currentTarget.value)} />
          </div>
          <div class="field">
            <label for="sh-end">{t('End')}</label>
            {running ? (
              <input id="sh-end" class="ctl mono" type="text" value="Still running" disabled />
            ) : (
              <input id="sh-end" class="ctl mono" type="datetime-local" value={endStr} onInput={(e) => setEndStr(e.currentTarget.value)} />
            )}
          </div>
        </div>
        <p class="hint" aria-live="polite">
          {timesOk ? (pauses.length ? t('{time} tracked, breaks not counted', { time: fmtDuration(active) }) : t('{time} tracked', { time: fmtDuration(active) })) : running ? t('Start time not valid yet.') : t('The end has to be after the start.')}
        </p>

        {overlaps.length > 0 && (
          <div class="notice warn" role="status">
            <Icon name="alert" size={15} />
            <div>
              <p>
                {(overlaps.length > 2 ? t('Overlaps {join} and {n} more.', { join: overlaps.slice(0, 2).map((o) => `${entryName(o.entry)} (${fmtTime(o.entry.start)}–${o.entry.end ? fmtTime(o.entry.end) : t('now')})`).join(', '), n: overlaps.length - 2 }) : t('Overlaps {join}.', { join: overlaps.slice(0, 2).map((o) => `${entryName(o.entry)} (${fmtTime(o.entry.start)}–${o.entry.end ? fmtTime(o.entry.end) : t('now')})`).join(t(' and ')) }))}
              </p>
              {partial.length > 0 && (
                <label class="check-inline">
                  <input type="checkbox" checked={trim} onChange={(e) => setTrim(e.currentTarget.checked)} /> {(partial.length === 1 ? t('Trim that entry so nothing collides') : t('Trim those entries so nothing collides'))}
                </label>
              )}
              {covered.length > 0 && <p class="sub small">{t('An entry fully inside this time stays as it is. Edit or delete it separately.')}</p>}
            </div>
          </div>
        )}

        <div class="est-row">
          <label class="check">
            <input type="checkbox" checked={estimated} onChange={(e) => setEstimated(e.currentTarget.checked)} />
            <span>{t('These times are approximate')}</span>
          </label>
          <p class="sub small">
            {estimated ? t('Shown with ≈ and a dashed edge, so it is never mistaken for tracked time.') : src ? `${PROVENANCE_TEXT[provenance(src)]}.` : t('Leave this off if you know the times.')}
          </p>
        </div>

        <section class="breaks" aria-label={t('Breaks')}>
          <div class="breaks-head">
            <span class="lbl">{t('Breaks')}</span>
            <button type="button" class="link-btn" onClick={addBreak} disabled={!timesOk}>
              <Icon name="plus" size={13} /> {t('Add a break')}
            </button>
          </div>
          {pauses.length === 0 && <p class="sub small">{t('Pause the timer for lunch or a call and it shows up here. Breaks are not counted.')}</p>}
          {pauses.map((p, i) => (
            <div class="break-row" key={i}>
              <Icon name="cup" size={15} />
              <label class="sr" for={`br-s-${i}`}>{t('Break {v} start', { v: i + 1 })}</label>
              <input
                id={`br-s-${i}`} class="ctl mono" type="time" value={clockOf(p.start)}
                onInput={(e) => {
                  const ts = onDayOf(startTs, e.currentTarget.value);
                  if (ts !== null) setPause(i, { start: ts < startTs ? ts + 86_400_000 : ts });
                }}
              />
              <span class="dash">{t('to')}</span>
              {p.end === null ? (
                <span class="sub">{t('now')}</span>
              ) : (
                <>
                  <label class="sr" for={`br-e-${i}`}>{t('Break {v} end', { v: i + 1 })}</label>
                  <input
                    id={`br-e-${i}`} class="ctl mono" type="time" value={clockOf(p.end)}
                    onInput={(e) => {
                      const ts = onDayOf(startTs, e.currentTarget.value);
                      if (ts !== null) setPause(i, { end: ts < p.start ? ts + 86_400_000 : ts });
                    }}
                  />
                </>
              )}
              <span class="sub mono">{fmtDuration((p.end ?? now) - p.start)}</span>
              <button type="button" class="mini" aria-label={t('Remove break {v}', { v: i + 1 })} onClick={() => setPauses(pauses.filter((_x, j) => j !== i))}>
                <Icon name="x" size={14} />
              </button>
            </div>
          ))}
        </section>

        {fields.length > 0 && (
          <section class="details-form" aria-label={t('{name} details', { name: cat?.name })}>
            <div class="details-head">
              <span class="lbl">{t('{name} details', { name: cat?.name })}</span>
              <button type="button" class="link-btn" onClick={() => ui.openCategories(cat?.id ?? 'new')}><Icon name="tune" size={13} /> {t('Edit fields')}</button>
            </div>
            {fields.map((f) => (
              <div class="field" key={f.key}>
                <label for={`sh-f-${f.key}`}>{f.label}{f.required && <span class="opt-note"> {t('required')}</span>}</label>
                {f.help && <p class="hint">{f.help}</p>}
                <FieldInput id={`sh-f-${f.key}`} field={f} value={data[f.key]} categoryId={cat?.id ?? null} live onChange={(v) => setField(f.key, v)} />
              </div>
            ))}
          </section>
        )}

        <TagInput id="sh-tags" tags={tags} onChange={setTags} />

        <div class="field">
          <label for="sh-ctx">{t('Context')} <span class="opt-note">{t('optional, where or with whom. Adds no time.')}</span></label>
          <input id="sh-ctx" class="ctl" type="text" maxLength={40} list="sh-ctx-list" value={ctx} placeholder={t('Café, Office, With friends…')} autocomplete="off" onInput={(e) => setCtx(e.currentTarget.value)} />
          <datalist id="sh-ctx-list">{contextChoices(store.entries(), Date.now()).choices.map((x) => <option key={x.ctx} value={x.ctx} />)}</datalist>
        </div>

        {(src || secs.length > 0) && (
          <section class="field sec-edit" aria-label={t('Also doing')}>
            <label>{t('Also doing')} <span class="opt-note">{t('alongside this, tracked separately and never added to its time')}</span></label>
            {secs.map((sc, i) => {
              const hhmm = (v: number | null) => (v === null ? '' : toLocalInput(v).slice(11));
              const at = (v: string, fallback: number): number => {
                const m = /^(\d{2}):(\d{2})$/.exec(v);
                if (!m) return fallback;
                const d = new Date(startTs);
                d.setHours(Number(m[1]), Number(m[2]), 0, 0);
                return d.getTime() < startTs ? d.getTime() + 86_400_000 : d.getTime();
              };
              const patch = (x: Partial<Secondary>) => setSecs(secs.map((y, j) => (j === i ? { ...y, ...x } : y)));
              return (
                <div class="sec-line" key={sc.id}>
                  <input class="ctl" type="text" maxLength={80} aria-label={t('What else')} value={sc.title} onInput={(e) => patch({ title: e.currentTarget.value })} />
                  <input class="ctl mono" type="time" aria-label={t('From')} value={hhmm(sc.start)} onInput={(e) => patch({ start: at(e.currentTarget.value, sc.start) })} />
                  <input class="ctl mono" type="time" aria-label={t('Until')} value={hhmm(sc.end)} onInput={(e) => patch({ end: at(e.currentTarget.value, sc.end ?? sc.start) })} />
                  <button type="button" class="icon-btn" aria-label={t('Remove {title}', { title: sc.title })} onClick={() => setSecs(secs.filter((_, j) => j !== i))}><Icon name="x" size={14} /></button>
                </div>
              );
            })}
            {src && (
              <button type="button" class="btn sm" onClick={() => { const e0 = endTs ?? Date.now(); setSecs([...secs, { id: newId(), title: '', categoryId: null, start: Math.max(startTs, e0 - 15 * 60_000), end: e0 }]); }}>
                <Icon name="plus" size={13} /> {t('Add something alongside')}
              </button>
            )}
          </section>
        )}

        <div class="field">
          <label for="sh-note">{t('Note')}</label>
          <textarea id="sh-note" class="ctl" rows={3} maxLength={600} value={note} placeholder={t('Anything worth remembering')} onInput={(e) => setNote(e.currentTarget.value)} />
        </div>

        {src && (
          <section class="split-form" aria-label={t('Split or combine')}>
            <span class="lbl">{t('Split or combine')}</span>
            <div class="split-row">
              <label class="sr" for="sh-split">{t('Split at')}</label>
              <span class="sub">{t('Split at')}</span>
              <input id="sh-split" class="ctl mono" type="time" value={splitStr || splitDefault} onInput={(e) => setSplitStr(e.currentTarget.value)} />
              <button type="button" class="btn sm" onClick={doSplit} disabled={!timesOk}>{t('Split in two')}</button>
            </div>
            {(neighbours.prev || neighbours.next) && (
              <div class="split-row">
                {neighbours.prev && (
                  <button type="button" class="btn sm" onClick={() => { if (mergeEntryPair(neighbours.prev!.id, src.id)) ui.closeSheet(); }}>
                    {t('Combine with {entryName} before', { entryName: entryName(neighbours.prev) })}
                  </button>
                )}
                {neighbours.next && (
                  <button type="button" class="btn sm" onClick={() => { if (mergeEntryPair(src.id, neighbours.next!.id)) ui.closeSheet(); }}>
                    {t('Combine with {entryName} after', { entryName: entryName(neighbours.next) })}
                  </button>
                )}
              </div>
            )}
          </section>
        )}

        {error && <p class="err" role="alert">{error}</p>}

        <footer class="dlg-foot">
          {src && (
            <button
              type="button" class="btn danger"
              onClick={() => {
                ui.closeSheet();
                deleteEntry(src.id);
              }}
            >
              <Icon name="trash" size={15} /> {t('Delete')}
            </button>
          )}
          <span class="spacer" />
          <button type="button" class="btn ghost" onClick={() => ui.closeSheet()}>{t('Cancel')}</button>
          <button type="submit" class="btn primary">
            {src ? (src.inbox ? t('Place it') : t('Save changes')) : t('Add entry')} <kbd class="on-accent">{MOD} ↵</kbd>
          </button>
        </footer>
      </form>
    </dialog>
  );
}
