import { postJson, readJson } from './http';

const TIMEOUT_MS = 25_000;

/** A book's title and reason, read aloud. Rejects with a message that can be shown to the reader. */
export async function fetchSpeech(title: string, reason: string, lang: string | undefined, signal: AbortSignal): Promise<Blob> {
  let res: Response;
  try {
    res = await postJson('/api/speak', { title, reason, lang }, { signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) });
    if (res.ok) return await res.blob();
  } catch {
    throw new Error('We couldn’t load the audio. Check your connection and try again.');
  }
  const { error } = await readJson<{ error?: string }>(res);
  throw new Error(error || 'Something went wrong. Please try again.');
}
