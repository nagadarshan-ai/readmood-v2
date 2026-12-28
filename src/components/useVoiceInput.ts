import { useCallback, useEffect, useRef, useState } from 'react';
import { transcribeRecording, wakeTranscriber } from '../api/transcribe';
import { stopSpeech } from './speechPlayer';
import { createPauseDetector, PAUSE_MS } from './voicePause.ts';
import { MAX_VOICE_SECONDS } from '../../shared/voice.ts';

type VoiceStatus = 'idle' | 'starting' | 'listening' | 'transcribing';

const RECORDING_TYPES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'];
/** Plenty for speech, and keeps the upload small on a slow connection. */
const BITS_PER_SECOND = 32_000;
/** How often to check the countdown and whether the reader has paused. */
const CHECK_MS = 100;

const isSupported = () =>
  typeof MediaRecorder !== 'undefined' &&
  Boolean(navigator.mediaDevices?.getUserMedia) &&
  RECORDING_TYPES.some((t) => MediaRecorder.isTypeSupported(t));

function microphoneError(err: unknown): string {
  const name = (err as Error)?.name;
  if (name === 'NotAllowedError') {
    return 'The microphone is blocked. Allow it for ReadMood in your browser settings, or type instead.';
  }
  if (name === 'NotFoundError') return 'We couldn’t find a microphone. Please type instead.';
  return 'We couldn’t start the microphone. Please try again, or type instead.';
}

/** A meter for how loud the microphone is right now: 0 is silence, 1 the loudest. */
function levelMeter(stream: MediaStream) {
  const context = new AudioContext();
  const analyser = context.createAnalyser();
  const samples = new Float32Array(analyser.fftSize);
  context.createMediaStreamSource(stream).connect(analyser);
  return {
    read() {
      analyser.getFloatTimeDomainData(samples);
      return Math.sqrt(samples.reduce((sum, s) => sum + s * s, 0) / samples.length);
    },
    close: () => void context.close(),
  };
}

/**
 * Records one clip, until `stop`, a pause of `pauseMs` or the time limit, and passes on what was said as text.
 * `cancel` drops the clip without sending it.
 */
export function useVoiceInput(onText: (text: string) => void, pauseMs = PAUSE_MS) {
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
    stopSpeech(); // or the microphone hears it
    const clip = new AbortController();
    clipRef.current = clip;
    const { signal } = clip;
    const finish = (message = '') => {
      if (signal.aborted) return;
      setStatus('idle');
      setError(message);
    };

    setStatus('starting');
    wakeTranscriber();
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
      const meter = levelMeter(stream);
      const hasPaused = createPauseDetector(pauseMs);
      const timer = setInterval(() => {
        const now = Date.now();
        const left = Math.max(0, Math.ceil((endsAt - now) / 1000));
        setSecondsLeft(left);
        if (left === 0 || hasPaused(meter.read(), now)) stop();
      }, CHECK_MS);

      recorder.onstop = async () => {
        clearInterval(timer);
        meter.close();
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
