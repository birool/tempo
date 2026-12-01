import { useEffect, useState } from 'preact/hooks';
import { deleteEntry } from '../actions';
import { store } from '../app';
import { cleanData } from '../core/fields';
import { suggestForGap } from '../core/suggest';
import { MIN, activeMs, findOverlaps, fmtDuration, fmtTime, parseInputKeeping, toLocalInput, trimNeighbours } from '../core/time';
import type { Entry, FieldData, FieldValue, Pause } from '../core/types';
import { CategoryCombobox, TagInput } from './ComboInput';
import { useModal } from './dialog';
import { FieldInput } from './FieldInput';
import { catColor, entryName } from './helpers';
import { useData, useNow, useUi } from './hooks';
import { Icon } from './icons';
import { MOD } from './TimerCard';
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
  const [catText, setCatText] = useState(() => s.category(src?.categoryId ?? draft?.categoryId ?? null)?.name ?? '');
  const [tags, setTags] = useState<string[]>(src?.tags ?? draft?.tags ?? []);
  const [note, setNote] = useState(src?.note ?? '');
  const [data, setData] = useState<FieldData>(src?.data ?? draft?.data ?? {});
  const [startStr, setStartStr] = useState(toLocalInput(src?.start ?? (draft as NonNullable<typeof draft>).start));
  const [endStr, setEndStr] = useState(src ? (src.end === null ? '' : toLocalInput(src.end)) : toLocalInput((draft as NonNullable<typeof draft>).end));
  const [pauses, setPauses] = useState<Pause[]>(src?.pauses ?? []);
  const [trim, setTrim] = useState(true);
  const [error, setError] = useState('');

  const startTs = parseInputKeeping(src?.start ?? null, startStr);
  const endTs = running ? null : parseInputKeeping(src?.end ?? null, endStr);
  const timesOk = !Number.isNaN(startTs) && (running ? startTs <= now : endTs !== null && !Number.isNaN(endTs) && endTs > startTs);
  const cat = s.categories().find((c) => c.name.toLowerCase() === catText.trim().toLowerCase());
  const fields = cat?.fields ?? [];
  const overlaps = timesOk ? findOverlaps(s.entries(), { id: src?.id ?? '', start: startTs, end: endTs }, now) : [];
  const partial = trimNeighbours(overlaps, { start: startTs, end: endTs ?? now });
  const covered = overlaps.filter((o) => !partial.some((p) => p.id === o.entry.id) && o.entry.end !== null && o.entry.start >= startTs && (o.entry.end as number) <= (endTs ?? now));
  const active = timesOk ? activeMs({ start: startTs, end: endTs, pauses } as Entry, now) : 0;

  const gapSuggestions = draft?.gap ? suggestForGap(s.entries(), { start: draft.start, end: draft.end }, now, 4) : [];

  const setField = (key: string, v: FieldValue) => setData((d) => ({ ...d, [key]: v }));

  const setPause = (i: number, patch: Partial<Pause>) => setPauses((list) => list.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const addBreak = () => {
    const end = endTs ?? now;
    if (!timesOk) return;
    const mid = startTs + (end - startTs) / 2;
    const ps = Math.max(startTs, running ? now - 10 * MIN : mid - 5 * MIN);
    const pe = Math.min(end, running ? now : mid + 5 * MIN);
    if (pe <= ps) {
      setError('This entry is too short to hold a break.');
      return;
    }
    setError('');
    setPauses([...pauses, { start: ps, end: pe }]);
  };

  const save = () => {
    const t = Date.now();
    if (!timesOk) {
      setError(running ? 'The start time must be valid and not in the future.' : 'Enter a start and an end, with the end after the start.');
      return;
    }
    const end = endTs ?? t;
    for (const p of pauses) {
      if ((p.end !== null && p.end <= p.start) || p.start < startTs || (p.end ?? t) > end) {
        setError('Each break must start before it ends and sit inside the entry.');
        return;
      }
    }
    const sorted = [...pauses].sort((a, b) => a.start - b.start);
    const c = catText.trim() ? store.ensureCategory(catText, t) : null;
    const categoryId = c ? c.id : null;
    let values = data;
    if (!src || categoryId !== src.categoryId) {
      const keys = new Set((c?.fields ?? []).map((f) => f.key));
      values = Object.fromEntries(Object.entries(data).filter(([k]) => keys.has(k)));
    }
    const base = { title: title.trim(), categoryId, tags, note: note.trim(), data: cleanData(values), start: startTs };
    if (src) {
      store.updateEntry(src.id, { ...base, end: endTs, pauses: sorted }, t);
      if (trim && partial.length) store.upsertMany(partial, t);
      ui.closeSheet();
      ui.toast('Changes saved');
    } else {
      if (store.hasSamples()) store.clearSample(t);
      const e = store.logEntry({ ...base, end, source: draft?.gap ? 'gap' : 'manual' }, t);
      if (trim && partial.length) store.upsertMany(partial, t);
      ui.closeSheet();
      ui.toast(`Added ${fmtDuration(activeMs(e, t))} · ${entryName(e)}`, { label: 'Undo', run: () => store.removeEntry(e.id, Date.now()) });
    }
  };

  const heading = src ? (running ? 'Edit running timer' : 'Edit entry') : draft?.gap ? 'Fill untracked time' : 'Add an entry';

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
          <button type="button" class="icon-btn" aria-label="Close" onClick={() => ui.closeSheet()}>
            <Icon name="x" />
          </button>
        </header>

        {gapSuggestions.length > 0 && (
          <div class="gap-suggest" role="group" aria-label="Suggestions for this time">
            <span class="smart-label">Likely</span>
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

        <div class="field">
          <label for="sh-title">Title</label>
          <input id="sh-title" class="ctl" type="text" maxLength={120} autocomplete="off" autoFocus={!src} value={title} placeholder="What was it?" onInput={(e) => setTitle(e.currentTarget.value)} />
        </div>

        <div class="field">
          <label for="sh-cat">Category</label>
          <CategoryCombobox id="sh-cat" value={catText} onChange={setCatText} onCommit={setCatText} placeholder="Choose or create a category" />
        </div>

        <div class="grid2">
          <div class="field">
            <label for="sh-start">Start</label>
            <input id="sh-start" class="ctl mono" type="datetime-local" value={startStr} onInput={(e) => setStartStr(e.currentTarget.value)} />
          </div>
          <div class="field">
            <label for="sh-end">End</label>
            {running ? (
              <input id="sh-end" class="ctl mono" type="text" value="Still running" disabled />
            ) : (
              <input id="sh-end" class="ctl mono" type="datetime-local" value={endStr} onInput={(e) => setEndStr(e.currentTarget.value)} />
            )}
          </div>
        </div>
        <p class="hint" aria-live="polite">
          {timesOk ? `${fmtDuration(active)} tracked${pauses.length ? `, breaks not counted` : ''}` : running ? 'Start time not valid yet.' : 'The end has to be after the start.'}
        </p>

        {overlaps.length > 0 && (
          <div class="notice warn" role="status">
            <Icon name="alert" size={15} />
            <div>
              <p>
                Overlaps {overlaps.slice(0, 2).map((o) => `${entryName(o.entry)} (${fmtTime(o.entry.start)}–${o.entry.end ? fmtTime(o.entry.end) : 'now'})`).join(' and ')}
                {overlaps.length > 2 ? ` and ${overlaps.length - 2} more` : ''}.
              </p>
              {partial.length > 0 && (
                <label class="check-inline">
                  <input type="checkbox" checked={trim} onChange={(e) => setTrim(e.currentTarget.checked)} /> Trim {partial.length === 1 ? 'that entry' : 'those entries'} so nothing collides
                </label>
              )}
              {covered.length > 0 && <p class="sub small">An entry fully inside this time stays as it is. Edit or delete it separately.</p>}
            </div>
          </div>
        )}

        <section class="breaks" aria-label="Breaks">
          <div class="breaks-head">
            <span class="lbl">Breaks</span>
            <button type="button" class="link-btn" onClick={addBreak} disabled={!timesOk}>
              <Icon name="plus" size={13} /> Add a break
            </button>
          </div>
          {pauses.length === 0 && <p class="sub small">Pause the timer for lunch or a call and it shows up here. Breaks are not counted.</p>}
          {pauses.map((p, i) => (
            <div class="break-row" key={i}>
              <Icon name="cup" size={15} />
              <label class="sr" for={`br-s-${i}`}>Break {i + 1} start</label>
              <input
                id={`br-s-${i}`} class="ctl mono" type="time" value={clockOf(p.start)}
                onInput={(e) => {
                  const ts = onDayOf(startTs, e.currentTarget.value);
                  if (ts !== null) setPause(i, { start: ts < startTs ? ts + 86_400_000 : ts });
                }}
              />
              <span class="dash">to</span>
              {p.end === null ? (
                <span class="sub">now</span>
              ) : (
                <>
                  <label class="sr" for={`br-e-${i}`}>Break {i + 1} end</label>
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
              <button type="button" class="mini" aria-label={`Remove break ${i + 1}`} onClick={() => setPauses(pauses.filter((_x, j) => j !== i))}>
                <Icon name="x" size={14} />
              </button>
            </div>
          ))}
        </section>

        {fields.length > 0 && (
          <section class="details-form" aria-label={`${cat?.name} details`}>
            <div class="details-head">
              <span class="lbl">{cat?.name} details</span>
              <button type="button" class="link-btn" onClick={() => ui.openCategories(cat?.id ?? 'new')}><Icon name="tune" size={13} /> Edit fields</button>
            </div>
            {fields.map((f) => (
              <div class="field" key={f.key}>
                <label for={`sh-f-${f.key}`}>{f.label}</label>
                {f.help && <p class="hint">{f.help}</p>}
                <FieldInput id={`sh-f-${f.key}`} field={f} value={data[f.key]} categoryId={cat?.id ?? null} live onChange={(v) => setField(f.key, v)} />
              </div>
            ))}
          </section>
        )}

        <TagInput id="sh-tags" tags={tags} onChange={setTags} />

        <div class="field">
          <label for="sh-note">Note</label>
          <textarea id="sh-note" class="ctl" rows={3} maxLength={600} value={note} placeholder="Anything worth remembering" onInput={(e) => setNote(e.currentTarget.value)} />
        </div>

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
              <Icon name="trash" size={15} /> Delete
            </button>
          )}
          <span class="spacer" />
          <button type="button" class="btn ghost" onClick={() => ui.closeSheet()}>Cancel</button>
          <button type="submit" class="btn primary">
            {src ? 'Save changes' : 'Add entry'} <kbd class="on-accent">{MOD} ↵</kbd>
          </button>
        </footer>
      </form>
    </dialog>
  );
}
