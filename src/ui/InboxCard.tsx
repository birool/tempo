import { t } from '../i18n';
import { useState } from 'preact/hooks';
import { captureToInbox, deleteEntry } from '../actions';
import { PART_LABEL, describeWindow, type DayPart } from '../core/inbox';
import { catColor, entryName } from './helpers';
import { useData, useNow, useUi } from './hooks';
import { Icon } from './icons';
import { ui } from './ui-state';

const PARTS: DayPart[] = ['earlier', 'morning', 'afternoon', 'evening', 'unknown'];

/**
 * The Capture Inbox. Saving "went to the pharmacy" takes a few seconds and claims nothing about the time; the rough part of
 * the day is optional. Later each note can be placed in the timeline (it opens in the entry editor) or dropped into a gap.
 */
export function InboxCard() {
  const s = useData();
  const { day } = useUi();
  const now = useNow(60_000);
  const items = s.inboxItems();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [part, setPart] = useState<DayPart>('earlier');
  if (!items.length && !open) {
    return (
      <div class="inbox-link">
        <button type="button" class="link-btn" onClick={() => setOpen(true)}><Icon name="plus" size={13} /> {t('Remember something to place later')}</button>
      </div>
    );
  }
  const add = () => {
    if (captureToInbox(text, part, day)) setText('');
  };
  return (
    <section class="card panel inbox" aria-label={t('Capture inbox')}>
      <header class="inbox-head">
        <h3 class="eyebrow">{(t('Inbox') + (items.length ? ` · ${items.length}` : ''))}</h3>
        <span class="sub small">{t('Notes to place in your day later')}</span>
        <span class="spacer" />
        {!items.length && <button type="button" class="link-btn" onClick={() => setOpen(false)}>{t('Close')}</button>}
      </header>
      <div class="inbox-add">
        <label class="sr" for="inbox-text">{t('Remember something')}</label>
        <input
          id="inbox-text" class="ctl" type="text" maxLength={160} autocomplete="off" value={text} placeholder={t('Went to the pharmacy')}
          onInput={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); add(); } }}
        />
        <button type="button" class="btn sm primary" onClick={add} disabled={!text.trim()}>{t('Save')}</button>
      </div>
      <div class="seg inbox-parts" role="group" aria-label={t('Roughly when')}>
        {PARTS.map((p) => (
          <button key={p} type="button" class={`seg-btn${part === p ? ' on' : ''}`} aria-pressed={part === p} onClick={() => setPart(p)}>{PART_LABEL[p]}</button>
        ))}
      </div>
      {items.length > 0 && (
        <ul class="inbox-list">
          {items.map((e) => (
            <li key={e.id}>
              <span class="swatch" style={{ background: catColor(s.category(e.categoryId)) }} />
              <button type="button" class="inbox-main" onClick={() => ui.openEntry(e)} aria-label={t('Place {entryName} in the day', { entryName: entryName(e) })}>
                <span class="inbox-title">{entryName(e)}</span>
                <span class="sub small">{describeWindow(e, now, s.snap.prefs)}</span>
              </button>
              <button type="button" class="btn sm" onClick={() => ui.openEntry(e)}>{t('Place…')}</button>
              <button type="button" class="mini del" aria-label={t('Remove {entryName}', { entryName: entryName(e) })} onClick={() => deleteEntry(e.id)}><Icon name="x" size={14} /></button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
