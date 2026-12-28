/**
 * The evening reading reminder: when a reader gets one and what it says.
 * Used by the server that sends it (server/reminders) and the settings card.
 */
import { addDays } from './analytics/events.ts';
import { countedMinutes } from './limits.ts';

export const DEFAULT_TARGET_MINUTES = 15;
export const MIN_TARGET_MINUTES = 5;
export const MAX_TARGET_MINUTES = 600;
/** How far back a streak is counted. Longer ones all count as long. */
export const STREAK_WINDOW_DAYS = 60;

export interface PushMessage {
  title: string;
  body: string;
}

export interface DatedSession {
  date: string;
  durationMinutes?: number;
}

const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;

/** Days in a row with a session, ending on `day`. */
export function streakEnding(day: string, sessions: DatedSession[]): number {
  const days = new Set(sessions.map((s) => s.date));
  let n = 0;
  while (n < STREAK_WINDOW_DAYS && days.has(addDays(day, -n))) n += 1;
  return n;
}

/** Today's reminder, or null when the reader has met their target. */
export function reminderFor(sessions: DatedSession[], target: number, today: string): PushMessage | null {
  const read = sessions.filter((s) => s.date === today);
  const minutes = read.reduce((sum, s) => sum + countedMinutes(s), 0);
  if (minutes >= target) return null;
  if (read.length > 0) {
    return { title: `${count(target - minutes, 'minute')} to go today`, body: `You’ve logged ${minutes} of your ${target} minutes.` };
  }
  const body = `You haven’t logged any reading today. Your target is ${count(target, 'minute')}.`;
  const streak = streakEnding(addDays(today, -1), sessions);
  if (streak < 2) return { title: 'Time for a little reading?', body };
  return { title: streak < STREAK_WINDOW_DAYS ? `Keep your ${streak}-day streak` : 'Keep your long streak going', body };
}
