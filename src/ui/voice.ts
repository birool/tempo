import { runVoiceIntent } from '../actions';
import { interpret, type VoiceContext, type VoiceIntent } from '../core/voice';
import { store } from '../app';
import { setVoicePrefs, voicePrefs } from './quiet';
import { ui } from './ui-state';

/**
 * Talking to Tempo. The browser's speech recognition turns speech into words (Chrome and Edge send the audio to
 * their speech service, Safari uses Apple's; Firefox has none). Tempo only receives the words, then reads them with
 * the offline reader in core/voice.ts. It listens only after a tap, once, and never in the background.
 */

interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

const ctor = (): (new () => Recognition) | null => {
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

export const voiceSupported = (): boolean => !!ctor();

/** Wait this long before a clear command runs by itself. */
export const AUTO_RUN_MS = 3000;

let rec: Recognition | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

const context = (): VoiceContext => ({ running: store.running(), categories: store.categories(), entries: store.entries() });

const ERRORS: Record<string, string> = {
  'not-allowed': 'The microphone is blocked. Allow it for this page in your browser’s address bar, or type below.',
  'service-not-allowed': 'This browser won’t let this page use speech recognition. You can type below.',
  'no-speech': 'I didn’t hear anything. Tap the microphone and try again.',
  'audio-capture': 'No microphone was found.',
  network: 'Speech recognition needs an internet connection in this browser. You can type below.',
  'language-not-supported': 'This browser can’t listen in that language. Try the other one, or type below.',
};

const clearTimer = (): void => {
  if (timer) clearTimeout(timer);
  timer = null;
};

export function openVoice(): void {
  ui.set({ voice: { phase: 'heard', text: '' }, palette: false });
  if (voiceSupported()) listen();
}

export function closeVoice(): void {
  clearTimer();
  try { rec?.abort(); } catch { /* already stopped */ }
  rec = null;
  ui.set({ voice: null });
}

/** Start listening once. Words appear as they are recognised. */
export function listen(): void {
  clearTimer();
  const C = ctor();
  if (!C) {
    ui.set({ voice: { phase: 'error', text: ui.state.voice?.text ?? '', error: 'This browser can’t listen (Chrome, Edge and Safari can). You can type below.' } });
    return;
  }
  try { rec?.abort(); } catch { /* ignore */ }
  const r = new C();
  rec = r;
  r.lang = voicePrefs().lang;
  r.continuous = false;
  r.interimResults = true;
  r.maxAlternatives = 1;
  let heard = '';
  let failed = false;
  r.onresult = (e) => {
    let text = '';
    let final = false;
    for (let i = 0; i < e.results.length; i++) {
      text += e.results[i][0].transcript;
      if (e.results[i].isFinal) final = true;
    }
    heard = text.trim();
    ui.set({ voice: { phase: 'listening', text: heard } });
    if (final) { try { r.stop(); } catch { /* ignore */ } }
  };
  r.onerror = (e) => {
    if (rec !== r || e.error === 'aborted') return;
    failed = true;
    ui.set({ voice: { phase: 'error', text: heard, error: ERRORS[e.error] ?? 'Listening stopped unexpectedly. You can type below.' } });
  };
  r.onend = () => {
    if (rec !== r) return;
    rec = null;
    if (failed) return;
    if (heard) understand(heard);
    else ui.set({ voice: { phase: 'error', text: '', error: ERRORS['no-speech'] } });
  };
  ui.set({ voice: { phase: 'listening', text: '' } });
  try { r.start(); } catch { ui.set({ voice: { phase: 'error', text: '', error: 'Listening couldn’t start. You can type below.' } }); }
}

/** Stop listening now and use what has been heard. */
export function stopListening(): void {
  try { rec?.stop(); } catch { /* ignore */ }
}

/** Read a sentence (spoken or typed) and show what it would do. Clear commands run by themselves after a short pause. */
export function understand(text: string): void {
  clearTimer();
  const intent = interpret(text, context());
  const auto = voicePrefs().auto && (intent.kind === 'start' || intent.kind === 'stop' || intent.kind === 'pause' || intent.kind === 'resume');
  ui.set({ voice: { phase: 'heard', text, intent, ...(auto ? { runAt: Date.now() + AUTO_RUN_MS } : {}) } });
  if (auto) timer = setTimeout(confirmVoice, AUTO_RUN_MS);
}

/** Do it now. */
export function confirmVoice(): void {
  clearTimer();
  const v = ui.state.voice;
  if (!v?.intent || v.intent.kind === 'none') return;
  // Read the sentence again at this moment, since a timer may have started or stopped while the card was open.
  const intent: VoiceIntent = interpret(v.text, context());
  closeVoice();
  if (intent.kind === 'none') { ui.toast(intent.reason); return; }
  runVoiceIntent(intent);
}

/** Keep the card, stop the countdown. */
export function holdVoice(): void {
  clearTimer();
  const v = ui.state.voice;
  if (v) ui.set({ voice: { ...v, runAt: undefined } });
}

export function setListeningLanguage(lang: 'en-US' | 'tr-TR'): void {
  setVoicePrefs({ lang });
}

/**
 * Listen once and hand the words back as they come, for places that read the sentence themselves (the catch-up sheet).
 * Returns a function that stops listening. `onEnd` gets a friendly reason when it could not listen.
 */
export function dictate(onText: (text: string, final: boolean) => void, onEnd: (problem?: string) => void): () => void {
  const C = ctor();
  if (!C) {
    onEnd('This browser can’t listen (Chrome, Edge and Safari can). You can type instead.');
    return () => undefined;
  }
  const r = new C();
  r.lang = voicePrefs().lang;
  r.continuous = true;
  r.interimResults = true;
  r.maxAlternatives = 1;
  let problem: string | undefined;
  r.onresult = (e) => {
    let text = '';
    let final = false;
    for (let i = 0; i < e.results.length; i++) {
      text += e.results[i][0].transcript + ' ';
      if (e.results[i].isFinal) final = true;
    }
    onText(text.trim(), final);
  };
  r.onerror = (e) => {
    if (e.error !== 'aborted') problem = ERRORS[e.error] ?? 'Listening stopped unexpectedly. You can type instead.';
  };
  r.onend = () => onEnd(problem);
  try { r.start(); } catch { onEnd('Listening couldn’t start. You can type instead.'); }
  return () => { try { r.stop(); } catch { /* already stopped */ } };
}
