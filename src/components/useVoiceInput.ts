import { useCallback, useEffect, useRef, useState } from 'react';
import { transcribeRecording } from '../api/transcribe';
import { MAX_VOICE_SECONDS } from '../../shared/voice.ts';

type VoiceStatus = 'idle' | 'starting' | 'listening' | 'transcribing';

const RECORDING_TYPES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'];
/** Plenty for speech, and keeps the upload small on a slow connection. */
const BITS_PER_SECOND = 64_000;

const isSupported = () =>
  typeof MediaRecorder !== 'undefined' &&
  Boolean(navigator.mediaDevices?.getUserMedia) &&
  RECORDING_TYPES.some((t) => MediaRecorder.isTypeSupported(t));

function microphoneError(err: unknown): string {
  const name = (err as Error)?.name;
  if (name === 'NotAllowedError') {
    return 'The microphone is blocked. Allow it for ReadMood in your browser settings, or type your mood.';
  }
  if (name === 'NotFoundError') return 'We couldn’t find a microphone. Please type your mood instead.';
  return 'We couldn’t start the microphone. Please try again, or type your mood.';
}

/** Records one clip and passes on what was said as text. `cancel` drops the clip without sending it. */
export function useVoiceInput(onText: (text: string) => void) {
  const [status, setStatus] = useState<VoiceStatus>('idle');
  const [secondsLeft, setSecondsLeft] = useState(MAX_VOICE_SECONDS);
  const [error, setError] = useState('');
  const onTextRef = useRef(onText);
  onTextRef.current = onText;
  /** The clip in progress. Aborting it turns the microphone off and ignores whatever comes back. */
  const clipRef = useRef<AbortController | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);

  const cancel = useCallback(() => {
    clipRef.current?.abort();
    clipRef.current = null;
    setStatus('idle');
    setError('');
  }, []);

  const stop = useCallback(() => {
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
  }, []);

  useEffect(() => () => clipRef.current?.abort(), []);

  const start = async () => {
    cancel();
    const clip = new AbortController();
    clipRef.current = clip;
    const { signal } = clip;
    const finish = (message = '') => {
      if (signal.aborted) return;
      setStatus('idle');
      setError(message);
    };

    setStatus('starting');
    let stream: MediaStream | undefined;
    const microphoneOff = () => stream?.getTracks().forEach((track) => track.stop());
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, noiseSuppression: true } });
      if (signal.aborted) return microphoneOff();

      const recorder = new MediaRecorder(stream, {
        mimeType: RECORDING_TYPES.find((t) => MediaRecorder.isTypeSupported(t)),
        audioBitsPerSecond: BITS_PER_SECOND,
      });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => chunks.push(e.data);

      const endsAt = Date.now() + MAX_VOICE_SECONDS * 1000;
      const timer = setInterval(() => {
        const left = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
        setSecondsLeft(left);
        if (left === 0) stop();
      }, 250);

      recorder.onstop = async () => {
        clearInterval(timer);
        microphoneOff();
        if (signal.aborted) return;
        const recording = new Blob(chunks, { type: recorder.mimeType });
        if (recording.size === 0) return finish('We didn’t hear anything. Please try again.');
        setStatus('transcribing');
        try {
          const text = await transcribeRecording(recording, signal);
          if (signal.aborted) return;
          onTextRef.current(text);
          finish();
        } catch (err) {
          finish((err as Error).message);
        }
      };
      signal.addEventListener('abort', () => {
        if (recorder.state !== 'inactive') recorder.stop();
      });

      recorder.start();
      recorderRef.current = recorder;
      setSecondsLeft(MAX_VOICE_SECONDS);
      setStatus('listening');
    } catch (err) {
      microphoneOff();
      finish(microphoneError(err));
    }
  };

  return { isSupported: isSupported(), status, secondsLeft, error, start, stop, cancel };
}
