import { t } from '../i18n';
import { useEffect, useState } from 'preact/hooks';
import { describeIntent } from '../core/voice';
import { useData, useUi } from './hooks';
import { Icon } from './icons';
import { voicePrefs, setVoicePrefs, useQuiet } from './quiet';
import { AUTO_RUN_MS, closeVoice, confirmVoice, holdVoice, listen, setListeningLanguage, stopListening, understand, voiceSupported } from './voice';

/** "Say what you're doing": a card at the bottom of the screen. Words can be spoken or typed; nothing runs without being shown first. */
export function VoiceCard() {
  const { voice } = useUi();
  const s = useData();
  useQuiet();
  const [draft, setDraft] = useState('');
  useEffect(() => {
    if (!voice) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeVoice(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [!!voice]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (voice?.phase === 'listening') setDraft(voice.text); else if (voice) setDraft(voice.text); }, [voice?.text, voice?.phase]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!voice) return null;

  const prefs = voicePrefs();
  const ctx = { running: s.running(), categories: s.categories(), entries: s.entries() };
  const listening = voice.phase === 'listening';
  const info = voice.intent ? describeIntent(voice.intent, ctx) : null;
  const can = voice.intent && voice.intent.kind !== 'none';
  const counting = !!voice.runAt;

  return (
    <section class="voice-card" role="dialog" aria-label={t('Say what you\'re doing')} aria-live="polite">
      <div class="vc-row">
        <button type="button" class={`vc-mic${listening ? ' live' : ''}`} aria-label={listening ? t('Stop listening') : t('Listen')} aria-pressed={listening} onClick={() => (listening ? stopListening() : voiceSupported() ? listen() : undefined)} disabled={!voiceSupported() && !listening}>
          <Icon name="mic" size={20} />
        </button>
        <form class="vc-form" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) understand(draft.trim()); }}>
          <input
            class="ctl vc-input"
            type="text"
            value={draft}
            aria-label={t('What you said, or type it here')}
            placeholder={listening ? t('Listening…') : t('Say or type: “start reading”, “pause”, “I’m done”')}
            autoComplete="off"
            onInput={(e) => { setDraft(e.currentTarget.value); if (counting) holdVoice(); }}
          />
        </form>
        <button type="button" class="icon-btn" aria-label={t('Close')} onClick={closeVoice}><Icon name="x" /></button>
      </div>

      {voice.phase === 'error' && <p class="vc-msg warn-text" role="alert"><Icon name="alert" size={12} /> {voice.error}</p>}

      {info && (
        <div class={`vc-result${can ? '' : ' none'}`}>
          <div class="vc-what">
            <strong>{info.headline}</strong>
            {info.detail && <span class="sub small">{info.detail}</span>}
          </div>
          {can && (
            <div class="vc-actions">
              <button type="button" class="btn primary sm" onClick={confirmVoice}>{voice.intent?.kind === 'recall' ? t('Open it') : t('Do it')}</button>
              <button type="button" class="btn ghost sm" onClick={closeVoice}>{t('Cancel')}</button>
            </div>
          )}
          {counting && <span class="vc-count" style={{ animationDuration: `${AUTO_RUN_MS}ms` }} aria-hidden="true" />}
        </div>
      )}

      <div class="vc-foot">
        <div class="chips small" role="radiogroup" aria-label={t('Listening language')}>
          {(['en-US', 'tr-TR'] as const).map((l) => (
            <button key={l} type="button" role="radio" aria-checked={prefs.lang === l} class={`chip sm${prefs.lang === l ? ' on' : ''}`} onClick={() => setListeningLanguage(l)}>{l === 'en-US' ? t('English') : 'Türkçe'}</button>
          ))}
        </div>
        <label class="check-inline"><input type="checkbox" checked={prefs.auto} onChange={(e) => setVoicePrefs({ auto: e.currentTarget.checked })} /> <span>{t('Run clear commands after 3 seconds')}</span></label>
      </div>
      <p class="sub small vc-privacy">{t('Your browser turns speech into text (Chrome and Edge send the audio to their speech service); Tempo only receives the words. It listens only after you tap, once.')}</p>
    </section>
  );
}
