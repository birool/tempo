import type { Entry } from './types';
import { MIN, isPaused } from './time';

export interface AwayWindow {
  from: number;
  to: number;
}

/**
 * Was the user away long enough that a running timer should ask what to do?
 * `lastSeen` is the last moment the page was open and visible. A timer that is
 * already on a break is not asked about: the user has already said they stepped away.
 */
export function detectAway(running: Entry | undefined, lastSeen: number | null, now: number, awayMinutes: number): AwayWindow | null {
  if (!running || lastSeen === null || isPaused(running)) return null;
  const from = Math.max(lastSeen, running.start);
  if (now - from < awayMinutes * MIN) return null;
  return { from, to: now };
}
