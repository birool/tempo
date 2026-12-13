import { t } from '../i18n';
import { useState } from 'preact/hooks';
import { newId } from '../core/state';
import { toHttpUrl, type ProjectLink } from '../core/project-extras';
import type { Category, ChecklistItem } from '../core/types';
import { catColor } from './helpers';
import { Icon } from './icons';

const Optional = () => <span class="opt-note">{t('optional')}</span>;

/** Areas as buttons you tap to turn on or off. The first one turned on sets the colour. */
export function AreaPicker({ categories, value, onChange, onCreate }: {
  categories: Category[];
  value: string[];
  onChange: (ids: string[]) => void;
  /** Creates (or finds) an area by name and returns its id. */
  onCreate: (name: string) => string;
}) {
  const [q, setQ] = useState('');
  const all = [...categories].sort((a, b) => a.name.localeCompare(b.name));
  const needle = q.trim().toLowerCase();
  const shown = needle ? all.filter((c) => c.name.toLowerCase().includes(needle)) : all;
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  const add = () => {
    const name = q.trim();
    if (!name) return;
    const id = onCreate(name);
    if (!value.includes(id)) onChange([...value, id]);
    setQ('');
  };
  return (
    <div class="areas">
      <div class="chips" role="group" aria-label={t('Areas')}>
        {shown.map((c) => (
          <button key={c.id} type="button" class="area-chip" aria-pressed={value.includes(c.id)} onClick={() => toggle(c.id)}>
            <i class="swatch" style={{ background: catColor(c) }} />
            {c.name}
            {value.includes(c.id) && <Icon name="check" size={13} />}
          </button>
        ))}
      </div>
      <div class="area-add">
        <input
          class="ctl" type="text" maxLength={40} autocomplete="off" aria-label={t('Find or add an area')} value={q}
          placeholder={all.length > 8 ? t('Find or add an area') : t('Add a new area')}
          onInput={(e) => setQ(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              add();
            }
          }}
        />
        {q.trim() && <button type="button" class="btn sm" onClick={add}>{t('Add')}</button>}
      </div>
    </div>
  );
}

export function PriorityField({ value, onChange }: { value: number | undefined; onChange: (p: 0 | 1 | 2 | 3) => void }) {
  return (
    <div class="field">
      <label id="proj-pri-l">{t('Priority')}</label>
      <div class="seg" role="group" aria-labelledby="proj-pri-l">
        {[t('None'), t('Low'), t('Medium'), t('High')].map((label, i) => (
          <button key={label} type="button" class="seg-btn" aria-pressed={(value ?? 0) === i} onClick={() => onChange(i as 0 | 1 | 2 | 3)}>{label}</button>
        ))}
      </div>
    </div>
  );
}

export function StartDateField({ value, due, onChange }: { value: string | undefined; due?: string; onChange: (d: string | undefined) => void }) {
  return (
    <div class="field">
      <label for="proj-start">{t('Start time')} <Optional /></label>
      <div class="inline-add">
        <input id="proj-start" class="ctl date-ctl" type="date" max={due || undefined} value={value ?? ''} onInput={(e) => onChange(e.currentTarget.value || undefined)} />
        {value && <button type="button" class="btn ghost" aria-label={t('Clear start date')} onClick={() => onChange(undefined)}>{t('Clear')}</button>}
      </div>
    </div>
  );
}

export function StepsField({ label, items, placeholder, onChange }: {
  label: string;
  items: ChecklistItem[];
  placeholder: string;
  onChange: (items: ChecklistItem[]) => void;
}) {
  const [text, setText] = useState('');
  const add = () => {
    const tsk = text.trim().slice(0, 120);
    if (!tsk) return;
    onChange([...items, { id: newId(), text: tsk, done: false }]);
    setText('');
  };
  return (
    <div class="field">
      <label>{label} <Optional /></label>
      {items.length > 0 && (
        <ul class="ms-list">
          {items.map((it) => (
            <li key={it.id}>
              <label class="check-inline">
                <input type="checkbox" checked={it.done} onChange={() => onChange(items.map((x) => (x.id === it.id ? { ...x, done: !x.done } : x)))} />{' '}
                <span class={it.done ? 'done' : ''}>{it.text}</span>
              </label>
              <button type="button" class="mini" aria-label={t('Remove {text}', { text: it.text })} onClick={() => onChange(items.filter((x) => x.id !== it.id))}><Icon name="x" size={14} /></button>
            </li>
          ))}
        </ul>
      )}
      <input
        class="ctl" type="text" maxLength={120} autocomplete="off" aria-label={t('Add {label}', { label })} placeholder={placeholder} value={text}
        onInput={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            e.stopPropagation();
            add();
          }
        }}
      />
    </div>
  );
}

export function TagsField({ value, onChange }: { value: string[]; onChange: (tags: string[]) => void }) {
  const [text, setText] = useState('');
  const add = () => {
    const tsk = text.trim().replace(/^#/, '').toLowerCase().slice(0, 24);
    if (tsk && !value.includes(tsk)) onChange([...value, tsk]);
    setText('');
  };
  return (
    <div class="field">
      <label for="proj-tags">{t('Tags')} <Optional /></label>
      {value.length > 0 && (
        <div class="chips tagrow">
          {value.map((tsk) => (
            <span class="area-chip" key={tsk}>
              #{tsk}
              <button type="button" class="mini" aria-label={t('Remove tag {tsk}', { tsk })} onClick={() => onChange(value.filter((x) => x !== tsk))}><Icon name="x" size={12} /></button>
            </span>
          ))}
        </div>
      )}
      <input
        id="proj-tags" class="ctl" type="text" maxLength={24} autocomplete="off" placeholder={t('Add a tag and press Enter')} value={text}
        onInput={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ',') && !e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            e.stopPropagation();
            add();
          }
        }}
      />
    </div>
  );
}

export function LinksField({ value, onChange }: { value: ProjectLink[]; onChange: (links: ProjectLink[]) => void }) {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const add = () => {
    const u = toHttpUrl(url);
    if (!u) return setError(t('Enter a web address like https://example.com'));
    onChange([...value, { id: newId(), label: (name.trim() || u.replace(/^https?:\/\//i, '')).slice(0, 60), url: u.slice(0, 500) }]);
    setName('');
    setUrl('');
    setError('');
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      add();
    }
  };
  return (
    <div class="field">
      <label for="proj-link-url">{t('Links')} <Optional /></label>
      {value.length > 0 && (
        <ul class="ms-list">
          {value.map((l) => (
            <li key={l.id}>
              <a class="link-btn" href={l.url} target="_blank" rel="noopener noreferrer">{l.label}</a>
              <button type="button" class="mini" aria-label={t('Remove link {label}', { label: l.label })} onClick={() => onChange(value.filter((x) => x.id !== l.id))}><Icon name="x" size={14} /></button>
            </li>
          ))}
        </ul>
      )}
      <div class="inline-add">
        <input class="ctl" type="text" maxLength={60} autocomplete="off" aria-label={t('Link name')} placeholder={t('Name, e.g. Design doc')} value={name} onInput={(e) => setName(e.currentTarget.value)} onKeyDown={onKey} />
        <input id="proj-link-url" class="ctl" type="text" inputMode="url" autocomplete="off" aria-label={t('Link address')} placeholder={t('https://…')} value={url} onInput={(e) => setUrl(e.currentTarget.value)} onKeyDown={onKey} />
        <button type="button" class="btn" disabled={!url.trim()} onClick={add}>{t('Add link')}</button>
      </div>
      {error && <p class="err" role="alert">{error}</p>}
    </div>
  );
}
