/** The quietest level that can count as speech, for a silent room. */
const MIN_SPEECH_LEVEL = 0.012;
/** Speech is at least this many times louder than the room. */
const ABOVE_ROOM = 2.5;
/** Shorter sounds, such as a tap on the desk or the click of the button, aren't speech. */
const MIN_SPEECH_MS = 300;
/** A pause this long after speaking means the reader has finished. */
export const PAUSE_MS = 1_800;

/**
 * Tells when a speaker has finished. Feed it the microphone level (0 to 1) as
 * it changes; it answers true once there is a long pause after speech. Before
 * any speech, or in a room too loud to tell, it stays false.
 */
export function createPauseDetector(pauseMs = PAUSE_MS): (level: number, now: number) => boolean {
  let room = Infinity;
  let last: number | null = null;
  let spokenMs = 0;
  let lastSpeechAt = 0;
  return (level, now) => {
    const elapsed = last === null ? 0 : now - last;
    last = now;
    if (level > 0) room = Math.min(room, level); // 0 is a meter that hasn't started yet
    if (level > Math.max(MIN_SPEECH_LEVEL, room * ABOVE_ROOM)) {
      spokenMs += elapsed;
      lastSpeechAt = now;
    }
    return spokenMs >= MIN_SPEECH_MS && now - lastSpeechAt >= pauseMs;
  };
}
