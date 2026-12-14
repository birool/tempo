import { t } from '../i18n';
import { useState } from 'preact/hooks';
import { FIELD_TYPES, splitOptions, tidyField, typeInfo, uniqueKey } from '../core/categories';
import { resolveFields, tidyTaskFields } from '../core/fields';
import type { Category, FieldType, TaskFields } from '../core/types';
import { Icon } from './icons';

/**
 * "Fields for this task". Closed by default: most tasks just use their category's fields. Open it to hide a field this
 * task does not need, mark one as required, reorder, or add a field only this task has. Nothing is deleted from
 * entries already logged: a hidden field is only not asked for.
 */
export function TaskFieldsEditor({ category, value, onChange }: { category: Category | undefined; value: TaskFields | undefined; onChange: (v: TaskFields | undefined) => void }) {
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState('');
  const [type, setType] = useState<FieldType>('text');
  const [options, setOptions] = useState('');
  const tf: TaskFields = value ?? {};
  const shown = resolveFields(category, { fields: tf });
  const hidden = (category?.fields ?? []).filter((f) => (tf.hide ?? []).includes(f.key));
  const added = new Set((tf.add ?? []).map((f) => f.key));
  const set = (next: TaskFields) => onChange(tidyTaskFields(next, category));
  const customised = !!(tf.add?.length || tf.hide?.length || tf.required?.length || tf.order?.length);

  const move = (key: string, dir: -1 | 1) => {
    const keys = shown.map((f) => f.key);
    const i = keys.indexOf(key);
    const j = i + dir;
    if (j < 0 || j >= keys.length) return;
    [keys[i], keys[j]] = [keys[j], keys[i]];
    set({ ...tf, order: keys });
  };
  const toggleRequired = (key: string) => {
    const cur = new Set(tf.required ?? []);
    if (cur.has(key)) cur.delete(key); else cur.add(key);
    set({ ...tf, required: [...cur] });
  };
  const remove = (key: string) => {
    if (added.has(key)) set({ ...tf, add: (tf.add ?? []).filter((f) => f.key !== key) });
    else set({ ...tf, hide: [...(tf.hide ?? []), key] });
  };
  const show = (key: string) => set({ ...tf, hide: (tf.hide ?? []).filter((k) => k !== key) });
  const addField = () => {
    if (!label.trim()) return;
    const taken = [...(category?.fields ?? []).map((f) => f.key), ...(tf.add ?? []).map((f) => f.key)];
    const key = uniqueKey(label, taken);
    const opts = splitOptions(options);
    if (typeInfo(type).options && !opts.length) return;
    set({ ...tf, add: [...(tf.add ?? []), tidyField({ key, label, type, options: opts })] });
    setLabel(''); setOptions('');
  };

  return (
    <div class="field tfe">
      <div class="tfe-head">
        <span class="lbl">{t('Fields for this task')}</span>
        <span class="sub small">{customised ? t('Customised') : category ? t('Using {name} fields', { name: category.name }) : t('No fields yet')}</span>
        <span class="spacer" />
        <button type="button" class="link-btn" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('Done') : t('Customise')}</button>
      </div>
      {open && (
        <div class="tfe-body">
          <ul class="tfe-list">
            {shown.map((f, i) => (
              <li key={f.key}>
                <span class="tfe-name">{f.label}</span>
                <span class="badge muted">{added.has(f.key) ? t('This task') : category?.name}</span>
                <span class="sub small">{t(typeInfo(f.type).label)}</span>
                <span class="spacer" />
                <button type="button" class={`chip-btn${f.required ? ' on' : ''}`} aria-pressed={!!f.required} onClick={() => toggleRequired(f.key)}>{t('Required')}</button>
                <button type="button" class="mini" aria-label={t('Move {label} up', { label: f.label })} disabled={i === 0} onClick={() => move(f.key, -1)}><Icon name="up" size={14} /></button>
                <button type="button" class="mini" aria-label={t('Move {label} down', { label: f.label })} disabled={i === shown.length - 1} onClick={() => move(f.key, 1)}><Icon name="down" size={14} /></button>
                <button type="button" class="mini" aria-label={added.has(f.key) ? t('Remove {label}', { label: f.label }) : t('Hide {label} for this task', { label: f.label })} onClick={() => remove(f.key)}><Icon name={added.has(f.key) ? 'trash' : 'x'} size={14} /></button>
              </li>
            ))}
            {!shown.length && <li class="sub small">{t('No fields. Add one below.')}</li>}
          </ul>
          {hidden.length > 0 && (
            <p class="sub small">
              {t('Hidden here:')} {hidden.map((f) => (
                <button type="button" class="chip-btn" key={f.key} onClick={() => show(f.key)} aria-label={t('Show {label} again', { label: f.label })}>{f.label} ✕</button>
              ))}
            </p>
          )}
          <div class="tfe-add">
            <label class="sr" for="tfe-label">{t('New field name')}</label>
            <input id="tfe-label" class="ctl" type="text" maxLength={40} placeholder={t('Add a field, e.g. Dentist')} value={label} onInput={(e) => setLabel(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); addField(); } }} />
            <label class="sr" for="tfe-type">{t('Type')}</label>
            <select id="tfe-type" class="ctl select-ctl" value={type} onChange={(e) => setType(e.currentTarget.value as FieldType)}>
              {FIELD_TYPES.map((tsk) => <option key={tsk.type} value={tsk.type}>{t(tsk.label)}</option>)}
            </select>
            {typeInfo(type).options && (
              <textarea class="ctl" rows={2} aria-label={t('Choices, one per line')} placeholder={t('Choices, one per line')} value={options} onInput={(e) => setOptions(e.currentTarget.value)} />
            )}
            <button type="button" class="btn sm" onClick={addField} disabled={!label.trim()}>{t('Add field')}</button>
          </div>
        </div>
      )}
    </div>
  );
}
