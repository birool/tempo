import { useEffect, useState } from 'preact/hooks';

/**
 * Things the user has said "not now" to: a timer they are still on, a gap they want left unrecorded.
 * Kept on this device only (it is about attention, not history), so it never touches synced data.
 */
const KEY = 'tempo.quiet.v1';
export interface VoicePrefs { lang: 'en-US' | 'tr-TR'; auto: boolean }
interface Quiet { snooze: Record<string, number>; gaps: string[]; skipped: string[]; backedUp?: number; voice?: VoicePrefs }
let state: Quiet = { snooze: {}, gaps: [], skipped: [] };
try {
  const raw = localStorage.getItem(KEY);
  if (raw) state = { snooze: {}, gaps: [], skipped: [], ...(JSON.parse(raw) as Partial<Quiet>) };
} catch { /* storage unavailable: it just won't be remembered */ }
const listeners = new Set<() => void>();
const save = () => {
  try { localStorage.setItem(KEY, JSON.stringify({ snooze: state.snooze, gaps: state.gaps.slice(-300), skipped: state.skipped.slice(-200), backedUp: state.backedUp, voice: state.voice })); } catch { /* ignore */ }
  listeners.forEach((l) => l());
};

export const isSnoozed = (id: string, now: number): boolean => (state.snooze[id] ?? 0) > now;
export function snooze(id: string, until: number): void { state = { ...state, snooze: { ...state.snooze, [id]: until } }; save(); }
export const isGapSetAside = (key: string): boolean => state.gaps.includes(key);
export function setAsideGap(key: string): void { if (!state.gaps.includes(key)) { state = { ...state, gaps: [...state.gaps, key] }; save(); } }
export function restoreGap(key: string): void { state = { ...state, gaps: state.gaps.filter((k) => k !== key) }; save(); }

/** Activity suggestions the person said no to, so they are not offered again. */
export const isSkipped = (key: string): boolean => state.skipped.includes(key);
export function skipSuggestion(key: string): void { if (!state.skipped.includes(key)) { state = { ...state, skipped: [...state.skipped, key] }; save(); } }

/** When a backup file was last saved from this device, to remind gently and never nag. */
export const lastBackup = (): number | null => state.backedUp ?? null;
export function noteBackup(t: number): void { state = { ...state, backedUp: t }; save(); }

/** Voice settings, per device: the language the browser listens in, and whether a clear command runs by itself after a short pause. */
export function voicePrefs(): VoicePrefs {
  const guess = typeof navigator !== 'undefined' && /^tr/i.test(navigator.language) ? 'tr-TR' : 'en-US';
  return { lang: guess, auto: true, ...(state.voice ?? {}) };
}
export function setVoicePrefs(p: Partial<VoicePrefs>): void { state = { ...state, voice: { ...voicePrefs(), ...p } }; save(); }

/** Re-render when something is snoozed or set aside. */
export function useQuiet(): void {
  const [, force] = useState(0);
  useEffect(() => { const l = () => force((n) => n + 1); listeners.add(l); return () => { listeners.delete(l); }; }, []);
}
