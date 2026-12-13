import { t } from '../i18n';
import { useMemo, useState } from 'preact/hooks';
import { endContext, promoteSecondary, startContext, startSecondary, stopSecondary } from '../actions';
import { store } from '../app';
import { pickerItems, type PickItem } from '../core/picker';
import { guessCategory } from '../core/reconstruct';
import { recentContexts, suggestContext } from '../core/sessions';
import { fmtDuration, activeMs } from '../core/time';
import { pickerLang } from './ActivityPicker';
import { catColor } from './helpers';
import { useData, useNow } from './hooks';
import { Icon } from './icons';

/** Dismissed for this session only: a suggestion that was waved away is not repeated until the app is reopened. */
let dismissed = '';

/**
 * Where you are and what else is going on, kept out of the way. Nothing here is required to start an activity:
 * the row is two small buttons until you use them. A context is not time and a secondary activity adds none.
 */
export function ContextBar() {
  const s = useData();
  const now = useNow(15_000);
  const [open, setOpen] = useState<'context' | 'side' | null>(null);
  const [q, setQ] = useState('');
  const primary = s.running();
  const ctx = s.runningContext();
  const side = s.runningSecondary();
  const guess = !ctx && primary ? suggestContext(s.contexts(), now) : null;
  const names = useMemo(() => recentContexts(s.contexts()), [store.getVersion()]);
  const picks = useMemo(
    () => (open === 'side' && primary ? pickerItems(s.entries(), s.categories(), now, { lang: pickerLang(), after: primary.title, query: q }) : null),
    [open, q, primary?.id, store.getVersion()],
  );
  if (!primary && !ctx && !names.length && open === null) {
    return (
      <div class="ctx-bar" role="group" aria-label={t('Context')}>
        <button type="button" class="btn sm ghost" onClick={() => setOpen('context')}><Icon name="plus" size={13} /> {t('Where are you?')}</button>
      </div>
    );
  }

  const chooseContext = (tsk: string) => { startContext(tsk); setOpen(null); setQ(''); };
  const chooseSide = (x: PickItem) => {
    startSecondary({ title: x.title, categoryId: x.categoryId ?? s.categories().find((c) => c.name === x.categoryName)?.id ?? null, ...(x.projectId ? { projectId: x.projectId } : {}) });
    setOpen(null);
    setQ('');
  };
  const customSide = (text: string) => {
    const g = guessCategory(text, s.categories(), s.entries());
    startSecondary({ title: text, categoryId: g.categoryId, ...(g.projectId ? { projectId: g.projectId } : {}) });
    setOpen(null);
    setQ('');
  };

  return (
    <section class="ctx-bar" aria-label={t('Context and secondary activity')}>
      {guess && dismissed !== guess.title && open === null && (
        <p class="ctx-guess" role="status">
          {t('You’re probably at')} <strong>{guess.title}</strong>{t('. Use it as your context?')}
          <button type="button" class="btn sm primary-soft" onClick={() => chooseContext(guess.title)}>{t('Use {title}', { title: guess.title })}</button>
          <button type="button" class="btn sm ghost" onClick={() => { dismissed = guess.title; setOpen(null); setQ(''); }}>{t('Not now')}</button>
        </p>
      )}

      <div class="ctx-row">
        {ctx ? (
          <span class="ctx-chip" title={t('Where you are. Not counted as time.')}>
            <Icon name="pin" size={13} /> {ctx.title} <span class="mono sub">{fmtDuration(now - ctx.start)}</span>
          </span>
        ) : null}
        <button type="button" class="btn sm ghost" aria-expanded={open === 'context'} onClick={() => setOpen(open === 'context' ? null : 'context')}>
          {ctx ? t('Change place') : <><Icon name="plus" size={13} /> {t('Context')}</>}
        </button>
        {ctx && <button type="button" class="btn sm ghost" onClick={endContext}>{t('Leave')}</button>}
        {primary && !side && (
          <button type="button" class="btn sm ghost" aria-expanded={open === 'side'} onClick={() => setOpen(open === 'side' ? null : 'side')}>
            <Icon name="plus" size={13} /> {t('Also doing…')}
          </button>
        )}
      </div>

      {side && primary && (
        <div class="ctx-row side" role="status">
          <span class="ctx-chip side" title={t('Alongside. Adds no time.')}>
            <span class="swatch" style={{ background: catColor(s.category(side.categoryId)) }} /> {t('Also: {title}', { title: side.title })} <span class="mono sub">{fmtDuration(activeMs(side, now))}</span>
          </span>
          <button type="button" class="btn sm ghost" onClick={promoteSecondary} title={t('Make {title} the main activity', { title: side.title })}>{t('Make main')}</button>
          <button type="button" class="btn sm ghost" onClick={stopSecondary}>{t('Stop')}</button>
        </div>
      )}

      {open === 'context' && (
        <div class="ctx-panel">
          <div class="pk-chips" role="group" aria-label={t('Places and circumstances')}>
            {names.map((n) => <button key={n} type="button" class="pill pk-chip" onClick={() => chooseContext(n)}><span class="pill-main">{n}</span></button>)}
          </div>
          <div class="cu-custom">
            <label class="sr" for="ctx-new">{t('Name a place or circumstance')}</label>
            <input id="ctx-new" class="ctl" type="text" maxLength={60} autocomplete="off" placeholder={t('Café, Office, With friends, Meeting…')} value={q} onInput={(e) => setQ(e.currentTarget.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && q.trim()) { e.preventDefault(); chooseContext(q.trim()); } }} />
            {q.trim() && <button type="button" class="btn sm primary-soft" onClick={() => chooseContext(q.trim())}>{t('Use “{trim}”', { trim: q.trim() })}</button>}
          </div>
          <p class="sub small">{t('Your activity keeps running. A context is not counted as time.')}</p>
        </div>
      )}

      {open === 'side' && picks && (
        <div class="ctx-panel">
          <div class="pk-chips" role="group" aria-label={t('Something at the same time')}>
            {(q.trim() ? picks.matches : picks.suggested.slice(0, 6)).filter((x) => x.title.toLowerCase() !== primary?.title.toLowerCase()).map((x) => (
              <button key={x.key} type="button" class="pill pk-chip" onClick={() => chooseSide(x)}>
                <span class="swatch" style={{ background: catColor(x.categoryId ? s.category(x.categoryId) : s.categories().find((c) => c.name === x.categoryName)) }} />
                <span class="pill-main">{x.title}</span>
              </button>
            ))}
          </div>
          <div class="cu-custom">
            <label class="sr" for="side-new">{t('Search or name what else you are doing')}</label>
            <input id="side-new" class="ctl" type="text" maxLength={80} autocomplete="off" placeholder={t('Search, or type something new')} value={q} onInput={(e) => setQ(e.currentTarget.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && q.trim()) { e.preventDefault(); customSide(q.trim()); } }} />
            {q.trim() && <button type="button" class="btn sm primary-soft" onClick={() => customSide(q.trim())}>{t('Add “{trim}”', { trim: q.trim() })}</button>}
          </div>
          <p class="sub small">{(primary?.title ? t('{v} keeps running. This adds no time.', { v: primary.title }) : t('Your activity keeps running. This adds no time.'))}</p>
        </div>
      )}
    </section>
  );
}
