import { t, tn } from '../i18n';
import { useState } from 'preact/hooks';
import { deleteEntry, exportData, repeatEntry } from '../actions';
import { entryDetails, formatValue } from '../core/fields';
import { activeMs, dayLabel, fmtDayLong, fmtDuration, fmtTime, startOfDay } from '../core/time';
import type { Entry } from '../core/types';
import { catColor, entryName } from './helpers';
import { useData, useNow } from './hooks';
import { Icon } from './icons';
import { addEntryDefaults } from './Timeline';
import { ui } from './ui-state';

const PAGE_DAYS = 14;

function searchText(e: Entry, s: ReturnType<typeof useData>): string {
  const cat = s.category(e.categoryId);
  const fieldText = cat ? cat.fields.map((f) => formatValue(f, e.data[f.key])).join(' ') : '';
  return `${entryName(e)} ${cat?.name ?? ''} ${e.tags.map((tsk) => `#${tsk}`).join(' ')} ${e.note} ${fieldText}`.toLowerCase();
}

function Row({ e, now }: { e: Entry; now: number }) {
  const s = useData();
  const cat = s.category(e.categoryId);
  const details = entryDetails(e, cat, 3);
  const running = e.end === null;
  const name = entryName(e);
  return (
    <li class="row" data-id={e.id}>
      <span class="swatch" style={{ background: catColor(cat) }} />
      <button type="button" class="row-main" onClick={() => ui.openEntry(e)} aria-label={t('Edit {name}', { name })}>
        <span class="row-title">
          {name}
          {running && <span class="badge">{t('Running')}</span>}
          {e.source === 'sample' && <span class="badge muted">{t('Sample')}</span>}
          {e.certainty === 'estimated' && <span class="badge muted" title={t('A best guess')}>{t('Estimated')}</span>}
          {e.certainty !== 'estimated' && e.corrected && <span class="badge muted" title={t('Times edited after tracking')}>{t('Edited')}</span>}
        </span>
        <span class="row-meta">
          {cat && <span>{cat.name}</span>}
          {details.map((d) => (
            <span key={d}>{d}</span>
          ))}
          {e.tags.map((tsk) => (
            <span key={tsk}>#{tsk}</span>
          ))}
        </span>
        {e.note && <span class="row-notes">{e.note}</span>}
      </button>
      <span class="row-time">
        {fmtTime(e.start)} – {running ? t('now') : fmtTime(e.end as number)}
      </span>
      <span class="row-dur">{fmtDuration(activeMs(e, now))}</span>
      <span class="row-actions">
        {!running && (
          <button type="button" class="mini" title={t('Start again')} aria-label={t('Start {name} again', { name })} onClick={() => repeatEntry(e)}>
            <Icon name="repeat" size={15} />
          </button>
        )}
        <button type="button" class="mini" title={t('Edit')} aria-label={t('Edit {name}', { name })} onClick={() => ui.openEntry(e)}>
          <Icon name="edit" size={15} />
        </button>
        <button type="button" class="mini del" title={t('Delete')} aria-label={t('Delete {name}', { name })} onClick={() => deleteEntry(e.id)}>
          <Icon name="trash" size={15} />
        </button>
      </span>
    </li>
  );
}

export function Log() {
  const s = useData();
  const now = useNow(30_000);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('all');
  const [days, setDays] = useState(PAGE_DAYS);

  const query = q.trim().toLowerCase();
  const all = s.entries().sort((a, b) => b.start - a.start);
  const filtered = all.filter((e) => {
    if (cat === 'none' ? e.categoryId !== null : cat !== 'all' && e.categoryId !== cat) return false;
    return !query || searchText(e, s).includes(query);
  });

  const groups: { day: number; items: Entry[]; total: number }[] = [];
  for (const e of filtered) {
    const d = startOfDay(e.start);
    let g = groups[groups.length - 1];
    if (!g || g.day !== d) {
      g = { day: d, items: [], total: 0 };
      groups.push(g);
    }
    g.items.push(e);
    g.total += activeMs(e, now);
  }
  const shown = groups.slice(0, days);
  const used = new Set(all.map((e) => e.categoryId));
  const cats = s.categories().filter((c) => used.has(c.id)).sort((a, b) => a.name.localeCompare(b.name));
  const filtering = !!query || cat !== 'all';

  return (
    <div class="log">
      <header class="log-head">
        <div>
          <h2>{t('Log')}</h2>
          <p class="sub">{filtering ? tn(filtered.length, '{n} entry matches', '{n} entries match') : tn(filtered.length, '{n} entry', '{n} entries')}</p>
        </div>
        <div class="log-tools">
          <div class="search">
            <Icon name="search" size={16} />
            <input
              id="log-search" class="ctl" type="search" placeholder={t('Search title, category, tag, note')} aria-label={t('Search the log')}
              value={q} onInput={(e) => setQ(e.currentTarget.value)}
            />
          </div>
          <label class="sr" for="log-cat">{t('Filter by category')}</label>
          <select id="log-cat" class="ctl select" value={cat} onChange={(e) => setCat(e.currentTarget.value)}>
            <option value="all">{t('All categories')}</option>
            {cats.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
            {used.has(null) && <option value="none">{t('No category')}</option>}
          </select>
          <button type="button" class="btn" onClick={() => ui.openNew(addEntryDefaults(now))}>
            <Icon name="plus" size={14} /> {t('Add entry')}
          </button>
          <button type="button" class="btn ghost" onClick={() => void exportData('csv')}>
            <Icon name="download" size={15} /> {t('CSV')}
          </button>
          <button type="button" class="btn ghost" onClick={() => void exportData('json')}>
            <Icon name="download" size={15} /> {t('JSON')}
          </button>
        </div>
      </header>

      {!shown.length ? (
        <div class="card empty">
          <strong>{filtering ? t('Nothing matches') : t('No entries yet')}</strong>
          {filtering ? t('Try a different word or clear the filter.') : t('Start the timer on Today, or add something you already did.')}
          {filtering ? (
            <button type="button" class="btn sm" onClick={() => { setQ(''); setCat('all'); }}>{t('Clear filters')}</button>
          ) : (
            <button type="button" class="btn sm" onClick={() => ui.openNew(addEntryDefaults(now))}>
              <Icon name="plus" size={14} /> {t('Add an entry')}
            </button>
          )}
        </div>
      ) : (
        shown.map((g) => (
          <section class="group" key={g.day} aria-label={fmtDayLong(g.day)}>
            <div class="group-head">
              <strong>{dayLabel(g.day, now)}</strong>
              <span class="date">{fmtDayLong(g.day)}</span>
              <span class="spacer" />
              <span>{fmtDuration(g.total)} · {tn(g.items.length, '{n} session', '{n} sessions')}</span>
            </div>
            <ul class="card rows">
              {g.items.map((e) => (
                <Row e={e} now={now} key={e.id} />
              ))}
            </ul>
          </section>
        ))
      )}

      {groups.length > days && (
        <div class="more-days">
          <button type="button" class="btn" onClick={() => setDays(days + PAGE_DAYS)}>{t('Show earlier days')}</button>
        </div>
      )}
    </div>
  );
}
