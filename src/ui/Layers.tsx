import { t } from '../i18n';
import { useMemo, useState } from 'preact/hooks';
import { changeContext, promoteSecondary, startSecondary, stopSecondary } from '../actions';
import { store } from '../app';
import { cleanCtx, contextChoices, openSecondary, secondaryMs } from '../core/layers';
import { pickerItems, type PickItem } from '../core/picker';
import { fmtDuration } from '../core/time';
import type { Entry } from '../core/types';
import { pickerLang } from './ActivityPicker';
import { catColor } from './helpers';
import { useData } from './hooks';
import { Icon } from './icons';

/** "Use Office?" is asked once per timer; a no keeps it quiet. */
const dismissed = new Set<string>();

/**
 * Two optional rows on the running card: where you are, and anything you are also doing. Neither is needed to start,
 * neither counts as time, and switching the main activity leaves both as they are.
 */
export function RunningLayers({ e, now }: { e: Entry; now: number }) {
  return (
    <div class="layers">
      <ContextRow e={e} now={now} />
      <SecondaryRow e={e} now={now} />
    </div>
  );
}

function ContextRow({ e, now }: { e: Entry; now: number }) {
  const s = useData();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [, bump] = useState(0);
  const { choices, suggested } = useMemo(() => contextChoices(s.entries(), now), [store.getVersion(), Math.floor(now / 600_000)]);
  const set = (name: string | null) => { changeContext(name); setOpen(false); setQ(''); };
  const ask = !e.ctx && suggested && !dismissed.has(e.id);
  const typed = cleanCtx(q);
  const list = choices.filter((c) => c.ctx !== e.ctx && (!typed || c.ctx.toLowerCase().includes(typed.toLowerCase())));
  return (
    <div class="layer-row">
      {ask && !open && (
        <p class="ctx-ask" role="status">
          <Icon name="pin" size={13} /> {t('You’re probably at')} <strong>{suggested.ctx}</strong>.
          <button type="button" class="btn sm primary-soft" onClick={() => set(suggested.ctx)}>{t('Use {ctx}', { ctx: suggested.ctx })}</button>
          <button type="button" class="icon-btn sm" aria-label={t('No thanks')} onClick={() => { dismissed.add(e.id); bump((n) => n + 1); }}><Icon name="x" size={13} /></button>
        </p>
      )}
      <div class="chips">
        <button type="button" class={`chip layer-chip${e.ctx ? ' on' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name="pin" size={13} /> {e.ctx ?? t('Add context')}
        </button>
      </div>
      {open && (
        <div class="layer-pop" role="group" aria-label={t('Where are you?')}>
          <div class="chips">
            {list.slice(0, 6).map((c) => (
              <button key={c.ctx} type="button" class="chip" title={c.why} onClick={() => set(c.ctx)}>{c.ctx}</button>
            ))}
            {e.ctx && <button type="button" class="chip" onClick={() => set(null)}>{t('None. I left')}</button>}
          </div>
          <div class="cu-custom">
            <label class="sr" for="ctx-new">{t('New context')}</label>
            <input id="ctx-new" class="ctl" type="text" maxLength={40} placeholder={t('Café, Office, With friends…')} value={q} autocomplete="off" onInput={(ev) => setQ(ev.currentTarget.value)} onKeyDown={(ev) => { if (ev.key === 'Enter' && typed) { ev.preventDefault(); set(typed); } }} />
            {typed && !choices.some((c) => c.ctx.toLowerCase() === typed.toLowerCase()) && <button type="button" class="btn sm primary-soft" onClick={() => set(typed)}>{t('Use “{typed}”', { typed })}</button>}
          </div>
          <p class="sub small">{t('Switching activity keeps this. It never adds time of its own.')}</p>
        </div>
      )}
    </div>
  );
}

function SecondaryRow({ e, now }: { e: Entry; now: number }) {
  const s = useData();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const open1 = openSecondary(e);
  const r = useMemo(() => (open ? pickerItems(s.entries(), s.categories(), now, { lang: pickerLang(), query: q }) : null), [open, q, store.getVersion()]);
  const pick = (x: PickItem) => {
    startSecondary({ title: x.title, categoryId: x.categoryId ?? s.categories().find((c) => c.name === x.categoryName)?.id ?? null });
    setOpen(false);
    setQ('');
  };
  const list = r ? (q.trim() ? r.matches : r.suggested).filter((x) => x.title.toLowerCase() !== e.title.toLowerCase()).slice(0, 6) : [];
  const done = secondaryMs(e, now);
  return (
    <div class="layer-row">
      {open1 ? (
        <p class="sec-now" role="status">
          <span class="swatch" style={{ background: catColor(open1.categoryId ? s.category(open1.categoryId) : undefined) }} />
          {t('Also:')} <strong>{open1.title}</strong> · {fmtDuration(now - open1.start)}
          <span class="spacer" />
          <button type="button" class="btn sm" onClick={stopSecondary}>{t('Stop')}</button>
          <button type="button" class="btn sm" title={t('Make it the main activity from now')} onClick={promoteSecondary}>{t('Make main')}</button>
        </p>
      ) : (
        <div class="chips">
          <button type="button" class="chip layer-chip" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="plus" size={13} /> {t('Also doing…')}</button>
          {done >= 60_000 && <span class="sub small">{t('{fmtDuration} alongside so far, not added to the time', { fmtDuration: fmtDuration(done) })}</span>}
        </div>
      )}
      {open && !open1 && (
        <div class="layer-pop" role="group" aria-label={t('What else are you doing?')}>
          <div class="chips">
            {list.map((x) => <button key={x.key} type="button" class="chip" onClick={() => pick(x)}>{x.title}</button>)}
          </div>
          <div class="cu-custom">
            <label class="sr" for="sec-new">{t('Also doing')}</label>
            <input id="sec-new" class="ctl" type="text" maxLength={80} placeholder={t('Search, or type something new')} value={q} autocomplete="off" onInput={(ev) => setQ(ev.currentTarget.value)} onKeyDown={(ev) => { if (ev.key === 'Enter' && q.trim()) { ev.preventDefault(); const hit = list.find((x) => x.title.toLowerCase() === q.trim().toLowerCase()); if (hit) pick(hit); else { startSecondary({ title: q.trim(), categoryId: null }); setOpen(false); setQ(''); } } }} />
            {q.trim() && <button type="button" class="btn sm primary-soft" onClick={() => { startSecondary({ title: q.trim(), categoryId: null }); setOpen(false); setQ(''); }}>{t('Add “{trim}”', { trim: q.trim() })}</button>}
          </div>
          <p class="sub small">{t('The main activity keeps running. This is tracked separately.')}</p>
        </div>
      )}
    </div>
  );
}
