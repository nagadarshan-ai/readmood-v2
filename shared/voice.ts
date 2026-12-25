/** Limits for a spoken mood, used by the recorder in the browser and by POST /api/transcribe. */

/** Saaras takes clips of up to 30 seconds; stop a little earlier so none is refused. */
export const MAX_VOICE_SECONDS = 28;
/** Several times the size of a 28 second clip from any browser. */
export const MAX_VOICE_BYTES = 2 * 1024 * 1024;
