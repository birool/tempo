import { t } from '../i18n';
import { useEffect, useRef, useState } from 'preact/hooks';
import { store } from '../app';
import { newId } from '../core/state';
import { fieldOptions } from '../core/categories';
import { fmtEstimate, parseMinutes } from '../core/tasks';
import { valueSuggestions } from '../core/suggest';
import type { ChecklistItem, FieldDef, FieldValue, ID } from '../core/types';
import { Icon } from './icons';

/**
 * Renders one category field from its definition. There is no per-category code:
 * a new category or custom field only needs a FieldDef.
 *
 * `live` calls onChange on every keystroke (for dialogs with an explicit Save);
 * otherwise text is committed when the field loses focus or Enter is pressed.
 */

interface Props {
  id: string;
  field: FieldDef;
  value: FieldValue | undefined;
  onChange: (v: FieldValue) => void;
  categoryId: ID | null;
  live?: boolean;
  autoFocus?: boolean;
}

function useDraft<T>(value: T, onChange: (v: T) => void, live?: boolean) {
  const [draft, setDraft] = useState<T>(value);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setDraft(value);
  }, [JSON.stringify(value)]); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    draft,
    set: (v: T) => {
      setDraft(v);
      if (live) onChange(v);
    },
    focus: () => {
      focused.current = true;
    },
    commit: (v: T = draft) => {
      focused.current = false;
      if (!live && JSON.stringify(v) !== JSON.stringify(value)) onChange(v);
    },
  };
}

export function FieldInput({ id, field, value, onChange, categoryId, live, autoFocus }: Props) {
  switch (field.type) {
    case 'longtext':
      return <TextField id={id} field={field} value={value as string | undefined} onChange={onChange} categoryId={categoryId} live={live} autoFocus={autoFocus} multi />;
    case 'select':
      return <SelectField field={field} value={value as string | undefined} onChange={onChange} categoryId={categoryId} />;
    case 'dropdown':
      return <DropdownField id={id} field={field} value={value as string | undefined} onChange={onChange} categoryId={categoryId} autoFocus={autoFocus} />;
    case 'multi':
      return <MultiField id={id} field={field} value={value as string[] | undefined} onChange={onChange} categoryId={categoryId} />;
    case 'number':
      return <NumberField id={id} field={field} value={value as number | undefined} onChange={onChange} live={live} autoFocus={autoFocus} />;
    case 'range':
      return <RangeField id={id} field={field} value={value as [number | null, number | null] | undefined} onChange={onChange} live={live} autoFocus={autoFocus} />;
    case 'people':
      return <PeopleField id={id} field={field} value={value as string[] | undefined} onChange={onChange} categoryId={categoryId} autoFocus={autoFocus} />;
    case 'checklist':
      return <ChecklistField id={id} field={field} value={value as ChecklistItem[] | undefined} onChange={onChange} autoFocus={autoFocus} />;
    case 'rating':
      return <RatingField field={field} value={value as number | undefined} onChange={onChange} />;
    case 'date':
      return <input id={id} class="ctl" type="date" value={(value as string) ?? ''} autoFocus={autoFocus} onChange={(e) => onChange(e.currentTarget.value || null)} />;
    case 'time':
      return <input id={id} class="ctl time-ctl" type="time" value={(value as string) ?? ''} autoFocus={autoFocus} onChange={(e) => onChange(e.currentTarget.value || null)} />;
    case 'checkbox':
      return (
        <label class="check-inline">
          <input id={id} type="checkbox" checked={value === true} onChange={(e) => onChange(e.currentTarget.checked ? true : null)} />
          <span>{field.help || t('Yes')}</span>
        </label>
      );
    case 'duration':
      return <DurationField id={id} value={value as number | undefined} onChange={onChange} live={live} autoFocus={autoFocus} />;
    case 'location':
      return <TextField id={id} field={{ ...field, source: field.source ?? 'history' }} value={value as string | undefined} onChange={onChange} categoryId={categoryId} live={live} autoFocus={autoFocus} />;
    default:
      return <TextField id={id} field={field} value={value as string | undefined} onChange={onChange} categoryId={categoryId} live={live} autoFocus={autoFocus} />;
  }
}

/** A length of time typed the way people say it: "45", "1h 20m", "90m". Stored as minutes. */
function DurationField({ id, value, onChange, live, autoFocus }: { id: string; value: number | undefined; onChange: (v: FieldValue) => void; live?: boolean; autoFocus?: boolean }) {
  const d = useDraft<string>(value ? fmtEstimate(value) : '', (v) => onChange(parseMinutes(v)), live);
  return (
    <input
      id={id} class="ctl" type="text" inputMode="text" autocomplete="off" placeholder={t('e.g. 45m or 1h 20m')} value={d.draft} autoFocus={autoFocus}
      onFocus={d.focus} onInput={(e) => d.set(e.currentTarget.value)} onBlur={() => d.commit()}
      onKeyDown={(e) => { if (e.key === 'Enter' && !live) { e.preventDefault(); d.commit(); } }}
    />
  );
}

function TextField({ id, field, value, onChange, categoryId, live, autoFocus, multi }: {
  id: string; field: FieldDef; value: string | undefined; onChange: (v: FieldValue) => void; categoryId: ID | null; live?: boolean; autoFocus?: boolean; multi?: boolean;
}) {
  const d = useDraft<string>(value ?? '', (v) => onChange(v.trim() ? v : null), live);
  const suggestions = multi ? [] : valueSuggestions(store.entries(), categoryId, field, d.draft, 5).filter((s) => s.toLowerCase() !== d.draft.trim().toLowerCase());
  return (
    <div class="fi">
      {multi ? (
        <textarea
          id={id} class="ctl" rows={3} maxLength={1000} value={d.draft} placeholder={field.placeholder} autoFocus={autoFocus}
          onFocus={d.focus} onInput={(e) => d.set(e.currentTarget.value)} onBlur={() => d.commit()}
        />
      ) : (
        <input
          id={id} class="ctl" type="text" maxLength={120} value={d.draft} placeholder={field.placeholder} autoFocus={autoFocus} autocomplete="off"
          onFocus={d.focus} onInput={(e) => d.set(e.currentTarget.value)} onBlur={() => d.commit()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !live) {
              e.preventDefault();
              d.commit();
            }
          }}
        />
      )}
      {suggestions.length > 0 && (
        <div class="suggest" role="group" aria-label={t('Earlier {toLowerCase} values', { toLowerCase: field.label.toLowerCase() })}>
          {suggestions.map((s) => (
            <button
              key={s} type="button" class="chip-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                d.set(s);
                d.commit(s);
              }}
            >
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function SelectField({ field, value, onChange, categoryId }: { field: FieldDef; value: string | undefined; onChange: (v: FieldValue) => void; categoryId: ID | null }) {
  const options = fieldOptions(store.entries(), categoryId, field, value ? [value] : []);
  return (
    <div class="seg" role="radiogroup" aria-label={field.label}>
      {options.map((o) => (
        <button
          key={o} type="button" role="radio" aria-checked={value === o} class={`seg-btn${value === o ? ' on' : ''}`}
          onClick={() => onChange(value === o ? null : o)}
        >
          {o}
        </button>
      ))}
    </div>
  );
}

function DropdownField({ id, field, value, onChange, categoryId, autoFocus }: { id: string; field: FieldDef; value: string | undefined; onChange: (v: FieldValue) => void; categoryId: ID | null; autoFocus?: boolean }) {
  const options = fieldOptions(store.entries(), categoryId, field, value ? [value] : []);
  return (
    <select id={id} class="ctl select-ctl" value={value ?? ''} autoFocus={autoFocus} onChange={(e) => onChange(e.currentTarget.value || null)}>
      <option value="">{t('Not set')}</option>
      {options.map((o) => <option key={o} value={o}>{o}</option>)}
    </select>
  );
}

function MultiField({ id, field, value, onChange, categoryId }: { id: string; field: FieldDef; value: string[] | undefined; onChange: (v: FieldValue) => void; categoryId: ID | null }) {
  const picked = value ?? [];
  const [text, setText] = useState('');
  const options = fieldOptions(store.entries(), categoryId, field, picked);
  const toggle = (o: string) => onChange(picked.includes(o) ? picked.filter((x) => x !== o) : [...picked, o]);
  const addOwn = () => {
    const o = text.trim().replace(/\s+/g, ' ').slice(0, 40);
    setText('');
    if (o && !picked.some((p) => p.toLowerCase() === o.toLowerCase())) onChange([...picked, options.find((x) => x.toLowerCase() === o.toLowerCase()) ?? o]);
  };
  return (
    <div class="fi">
      <div class="seg multi" role="group" aria-label={field.label}>
        {options.map((o) => (
          <button key={o} type="button" aria-pressed={picked.includes(o)} class={`seg-btn${picked.includes(o) ? ' on' : ''}`} onClick={() => toggle(o)}>
            {picked.includes(o) && <Icon name="check" size={13} />}
            {o}
          </button>
        ))}
      </div>
      {(field.source ?? 'list') !== 'list' && (
        <input
          id={id} class="ctl" type="text" value={text} placeholder={t('Add another')} autocomplete="off" maxLength={40}
          onInput={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addOwn())}
          onBlur={addOwn}
        />
      )}
    </div>
  );
}

const toNum = (s: string): number | null => {
  const n = Number(s.replace(',', '.'));
  return s.trim() !== '' && Number.isFinite(n) ? n : null;
};

function NumberField({ id, field, value, onChange, live, autoFocus }: { id: string; field: FieldDef; value: number | undefined; onChange: (v: FieldValue) => void; live?: boolean; autoFocus?: boolean }) {
  const d = useDraft<string>(value === undefined || value === null ? '' : String(value), (v) => onChange(toNum(v)), live);
  return (
    <div class="unit-input">
      <input
        id={id} class="ctl" type="text" inputMode="decimal" value={d.draft} autoFocus={autoFocus} placeholder="0"
        onFocus={d.focus} onInput={(e) => d.set(e.currentTarget.value)} onBlur={() => d.commit()}
        onKeyDown={(e) => e.key === 'Enter' && !live && (e.preventDefault(), d.commit())}
      />
      {field.unit && <span class="unit">{field.unit}</span>}
    </div>
  );
}

function RangeField({ id, field, value, onChange, live, autoFocus }: { id: string; field: FieldDef; value: [number | null, number | null] | undefined; onChange: (v: FieldValue) => void; live?: boolean; autoFocus?: boolean }) {
  const cur: [number | null, number | null] = value ?? [null, null];
  const show = (n: number | null) => (n === null ? '' : String(n));
  const d = useDraft<[string, string]>([show(cur[0]), show(cur[1])], (v) => {
    const a = toNum(v[0]);
    const b = toNum(v[1]);
    onChange(a === null && b === null ? null : [a, b]);
  }, live);
  return (
    <div class="range-input">
      {field.unit && <span class="unit">{field.unit}</span>}
      <input id={id} class="ctl" type="text" inputMode="numeric" aria-label={t('{label}, from', { label: field.label })} placeholder={t('from')} value={d.draft[0]} autoFocus={autoFocus}
        onFocus={d.focus} onInput={(e) => d.set([e.currentTarget.value, d.draft[1]])} onBlur={() => d.commit()} />
      <span class="dash">–</span>
      <input class="ctl" type="text" inputMode="numeric" aria-label={t('{label}, to', { label: field.label })} placeholder={t('to')} value={d.draft[1]}
        onFocus={d.focus} onInput={(e) => d.set([d.draft[0], e.currentTarget.value])} onBlur={() => d.commit()} />
    </div>
  );
}

function PeopleField({ id, field, value, onChange, categoryId, autoFocus }: { id: string; field: FieldDef; value: string[] | undefined; onChange: (v: FieldValue) => void; categoryId: ID | null; autoFocus?: boolean }) {
  const people = value ?? [];
  const [text, setText] = useState('');
  const add = (raw: string) => {
    const name = raw.trim().replace(/\s+/g, ' ').slice(0, 40);
    if (name && !people.some((p) => p.toLowerCase() === name.toLowerCase())) onChange([...people, name]);
    setText('');
  };
  const suggestions = valueSuggestions(store.entries(), categoryId, field, text, 5).filter((s) => !people.some((p) => p.toLowerCase() === s.toLowerCase()));
  return (
    <div class="fi">
      <div class="tagbox">
        {people.map((p) => (
          <span class="chip" key={p}>
            {p}
            <button type="button" aria-label={t('Remove {p}', { p })} onClick={() => onChange(people.filter((x) => x !== p))}><Icon name="x" size={12} /></button>
          </span>
        ))}
        <input
          id={id} type="text" value={text} placeholder={people.length ? '' : field.placeholder ?? t('Add a name')} autoFocus={autoFocus} autocomplete="off"
          onInput={(e) => {
            const v = e.currentTarget.value;
            if (v.includes(',')) {
              const parts = v.split(',');
              setText(parts.pop() ?? '');
              parts.forEach(add);
            } else setText(v);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); add(text); }
            else if (e.key === 'Backspace' && !text && people.length) onChange(people.slice(0, -1));
          }}
          onBlur={() => text.trim() && add(text)}
        />
      </div>
      {suggestions.length > 0 && (
        <div class="suggest" role="group" aria-label={t('Earlier names')}>
          {suggestions.map((s) => (
            <button key={s} type="button" class="chip-btn" onMouseDown={(e) => e.preventDefault()} onClick={() => add(s)}>{s}</button>
          ))}
        </div>
      )}
    </div>
  );
}

function ChecklistField({ id, value, onChange, autoFocus }: { id: string; field: FieldDef; value: ChecklistItem[] | undefined; onChange: (v: FieldValue) => void; autoFocus?: boolean }) {
  const items = value ?? [];
  const [text, setText] = useState('');
  const add = () => {
    const tsk = text.trim().slice(0, 120);
    if (!tsk) return;
    onChange([...items, { id: newId(), text: tsk, done: false }]);
    setText('');
  };
  return (
    <div class="check-list">
      {items.map((it) => (
        <div class="check-row" key={it.id}>
          <label>
            <input type="checkbox" checked={it.done} onChange={() => onChange(items.map((x) => (x.id === it.id ? { ...x, done: !x.done } : x)))} />
            <span class={it.done ? 'done' : ''}>{it.text}</span>
          </label>
          <button type="button" class="mini" aria-label={t('Remove {text}', { text: it.text })} onClick={() => onChange(items.filter((x) => x.id !== it.id))}><Icon name="x" size={14} /></button>
        </div>
      ))}
      <div class="check-add">
        <input
          id={id} class="ctl" type="text" value={text} placeholder={t('Add an item')} autoFocus={autoFocus} autocomplete="off"
          onInput={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), add())}
          onBlur={add}
        />
      </div>
    </div>
  );
}

function RatingField({ field, value, onChange }: { field: FieldDef; value: number | undefined; onChange: (v: FieldValue) => void }) {
  const labels = [t('Very light'), t('Light'), t('Moderate'), t('Hard'), t('All out')];
  return (
    <div class="rating" role="radiogroup" aria-label={field.label}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n} type="button" role="radio" aria-checked={value === n} aria-label={t('{v} of 5, {v2}', { v: n, v2: labels[n - 1] })}
          class={`dot${value !== undefined && value !== null && n <= value ? ' on' : ''}`}
          onClick={() => onChange(value === n ? null : n)}
        >
          {n}
        </button>
      ))}
      <span class="rating-label">{value ? labels[value - 1] : ''}</span>
    </div>
  );
}
