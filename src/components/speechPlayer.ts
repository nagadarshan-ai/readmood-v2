/**
 * Plays one book's reason at a time. Every Listen button shares this player, so
 * starting one stops the other, and a reason already heard plays again without
 * another (paid) request.
 */
import { useSyncExternalStore } from 'react';
import { fetchSpeech } from '../api/speak';

interface SpeechState {
  /** Which reason this is about; null when nothing has been asked for. */
  key: string | null;
  status: 'idle' | 'loading' | 'playing';
  error: string;
}

const IDLE: SpeechState = { key: null, status: 'idle', error: '' };
/** Readings kept for replay in this tab, oldest dropped first. */
const MAX_KEPT = 30;
/** A moment of silence. Safari lets an audio element play later only if it first played during a tap. */
const SILENCE = 'data:audio/wav;base64,UklGRiwAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQgAAACAgICAgICAgA==';

let state = IDLE;
let request: AbortController | null = null;
let element: HTMLAudioElement | null = null;
const kept = new Map<string, string>();
const listeners = new Set<() => void>();

function setState(next: SpeechState) {
  state = next;
  listeners.forEach((notify) => notify());
}

export const speechKey = (title: string, reason: string) => `${title}\n${reason}`;

function player(): HTMLAudioElement {
  if (!element) {
    element = new Audio();
    element.addEventListener('ended', () => {
      if (state.status === 'playing') setState(IDLE); // the silence ends while still loading
    });
  }
  return element;
}

function keep(key: string, audio: Blob): string {
  const url = URL.createObjectURL(audio);
  kept.set(key, url);
  if (kept.size > MAX_KEPT) {
    const [oldest, oldUrl] = kept.entries().next().value!;
    URL.revokeObjectURL(oldUrl);
    kept.delete(oldest);
  }
  return url;
}

/** Stops whatever is loading or playing; with a key, only if it is that reason. */
export function stopSpeech(key?: string): void {
  if (key !== undefined && state.key !== key) return;
  request?.abort();
  request = null;
  element?.pause();
  if (state !== IDLE) setState(IDLE);
}

/** Call from a tap, or browsers may refuse to play. */
export async function playSpeech(title: string, reason: string, lang?: string): Promise<void> {
  stopSpeech();
  const { signal } = (request = new AbortController());
  const key = speechKey(title, reason);
  const audio = player();
  setState({ key, status: 'loading', error: '' });
  try {
    let url = kept.get(key);
    if (!url) {
      audio.src = SILENCE;
      audio.play().catch(() => {});
      const speech = await fetchSpeech(title, reason, lang, signal);
      if (signal.aborted) return;
      url = keep(key, speech);
    }
    audio.src = url;
    await audio.play().catch(() => {
      throw new Error('Your browser didn’t play the audio. Please tap Listen again.');
    });
    if (!signal.aborted) setState({ key, status: 'playing', error: '' });
  } catch (err) {
    if (!signal.aborted) setState({ key, status: 'idle', error: (err as Error).message });
  }
}

const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => void listeners.delete(notify);
};

/** The player's state for one reason; idle while another one plays. */
export function useSpeech(key: string): SpeechState {
  return useSyncExternalStore(subscribe, () => (state.key === key ? state : IDLE));
}
