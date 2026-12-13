import { getLang, t } from '../i18n';
import { useMemo, useState } from 'preact/hooks';
import { store } from '../app';
import { pickerItems, type PickItem } from '../core/picker';
import { catColor } from './helpers';
import { useData, useNow } from './hooks';
import { Icon } from './icons';

/** Names of the general activities follow the interface language. */
export const pickerLang = (): 'en' | 'tr' => getLang();

function Chip({ item, onPick }: { item: PickItem; onPick: (i: PickItem) => void }) {
  const s = useData();
  const cat = (item.categoryId ? s.category(item.categoryId) : undefined) ?? s.categories().find((c) => c.name === item.categoryName);
  return (
    <button type="button" class={`pill pk-chip ${item.source}`} title={item.reason} onClick={() => onPick(item)}>
      <span class="swatch" style={{ background: catColor(cat) }} />
      <span class="pill-main">{item.title}</span>
      {item.categoryName && item.categoryName !== item.title && <span class="pill-sub">{item.categoryName}</span>}
    </button>
  );
}

/**
 * Pick what you did instead of typing a title and a category: what you usually do now, then everyday activities,
 * and the search box doubles as "something else" so a custom entry is always one Enter away.
 */
export function ActivityPicker({ id, onPick, onCustom, autoFocus, label = t('What are you doing?') }: {
  id: string; onPick: (item: PickItem) => void; onCustom: (text: string) => void; autoFocus?: boolean; label?: string;
}) {
  const s = useData();
  const now = useNow(60_000);
  const [q, setQ] = useState('');
  const [browse, setBrowse] = useState(false);
  const version = store.getVersion();
  const hour = new Date(now).getHours();
  const r = useMemo(() => pickerItems(s.entries(), s.categories(), now, { lang: pickerLang(), query: q }), [version, q, hour]);

  const pickFirst = () => {
    const exact = r.matches.find((m) => m.title.trim().toLowerCase() === q.trim().toLowerCase());
    if (exact) onPick(exact);
    else if (q.trim()) onCustom(q.trim());
    else if (r.suggested[0]) onPick(r.suggested[0]);
  };

  return (
    <div class="picker">
      <div class="field">
        <label for={id}>{label}</label>
        <input
          id={id} class="ctl" type="text" maxLength={120} autocomplete="off" autoFocus={autoFocus} value={q}
          placeholder={t('Search, or type your own')} onInput={(e) => setQ(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && q.trim()) {
              e.preventDefault();
              pickFirst();
            }
          }}
        />
      </div>
      {q.trim() ? (
        <div class="pk-results" role="group" aria-label={t('Matches')}>
          {r.matches.map((m) => <Chip key={m.key} item={m} onPick={onPick} />)}
          {r.custom && (
            <button type="button" class="pill pk-custom" onClick={() => onCustom(r.custom as string)}>
              <Icon name="plus" size={14} />
              <span class="pill-main">{t('Use “{custom}”', { custom: r.custom })}</span>
              <span class="pill-sub">{t('your own')}</span>
            </button>
          )}
        </div>
      ) : (
        <>
          <div class="pk-block" role="group" aria-label={t('Suggested for now')}>
            <span class="smart-label">{t('For now')}</span>
            <div class="pk-chips">{r.suggested.map((i) => <Chip key={i.key} item={i} onPick={onPick} />)}</div>
          </div>
          <button type="button" class="link-btn" aria-expanded={browse} onClick={() => setBrowse(!browse)}>
            {browse ? t('Hide everyday activities') : t('Browse everyday activities')}
          </button>
          {browse && (
            <div class="pk-groups">
              {r.groups.map((g) => (
                <div class="pk-group" key={g.category} role="group" aria-label={g.category}>
                  <span class="pk-cat">{g.category}</span>
                  <div class="pk-chips">{g.items.map((i) => <Chip key={i.key} item={i} onPick={onPick} />)}</div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
