import { readJson } from './http';

const TIMEOUT_MS = 25_000;

/** Starts the server while the reader is still talking, so their words come back sooner. */
export function wakeTranscriber(): void {
  fetch('/api/transcribe').catch(() => {}); // only a head start: the recording is sent either way
}

/** What was said in a recording, as text. Rejects with a message that can be shown to the reader. */
export async function transcribeRecording(recording: Blob, signal: AbortSignal): Promise<string> {
  let res: Response;
  try {
    res = await fetch('/api/transcribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: recording,
      signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
    });
  } catch {
    throw new Error('We couldn’t send your recording. Check your connection and try again.');
  }
  const data = await readJson<{ text?: string; error?: string }>(res);
  if (!res.ok || !data.text) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data.text;
}
