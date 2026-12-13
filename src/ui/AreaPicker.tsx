import { t } from '../i18n';
import { useState } from 'preact/hooks';
import { useData } from './hooks';
import { catColor } from './helpers';
import { Icon } from './icons';

export function AreaPicker({ value, onChange, onCreate }: {
  value: string[];
  onChange: (ids: string[]) => void;
  onCreate: (name: string) => string;       // use whatever your category combobox calls for "Create “…”"
}) {
  const s = useData();
  const [q, setQ] = useState('');
  const all = [...s.categories()].sort((a, b) => a.name.localeCompare(b.name));
  const shown = q.trim() ? all.filter((c) => c.name.toLowerCase().includes(q.trim().toLowerCase())) : all;
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  const add = () => {
    const name = q.trim();
    if (!name) return;
    const hit = all.find((c) => c.name.toLowerCase() === name.toLowerCase());
    const id = hit?.id ?? onCreate(name);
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
          class="ctl" type="text" maxLength={40} value={q} autocomplete="off" aria-label={t('Find or add an area')}
          placeholder={all.length > 8 ? t('Find or add an area') : t('Add a new area')}
          onInput={(e) => setQ(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); add(); } }}
        />
        {q.trim() && <button type="button" class="btn sm" onClick={add}>{t('Add')}</button>}
      </div>
    </div>
  );
}