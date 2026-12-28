import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, Mic, Square, X } from 'lucide-react';
import type { Book, ReadingSession } from '../api/types';
import { fetchFollowUps, fetchRecap, saveSessionNotes } from '../api/recap';
import { clipText } from '../../shared/limits.ts';
import {
  FIRST_QUESTION,
  PLAIN_FOLLOW_UPS,
  RECAP_ANSWER_MAX,
  RECAP_MAX,
  clipSentences,
  withoutRecap,
  withRecap,
  type Recap,
  type RecapAnswer,
} from '../../shared/recap.ts';
import { canSpeak } from '../../shared/speech.ts';
import { Button } from './Button';
import { ListenButton } from './ListenButton';
import { SavedRecap } from './SavedRecap';
import { useVoiceInput } from './useVoiceInput';

/** Longer than for a mood: remembering takes thought. */
const THINKING_PAUSE_MS = 4_000;
const STEPS = 1 + PLAIN_FOLLOW_UPS.length;

interface RecapDialogProps {
  session: ReadingSession;
  book?: Book;
  onClose: () => void;
}

/**
 * "Tell me what you read": three questions, answered by voice or typing, then a
 * recap in the reader's own language, saved with the session. The last two
 * questions are about the first answer.
 */
export const RecapDialog: React.FC<RecapDialogProps> = ({ session, book, onClose }) => {
  const [questions, setQuestions] = useState<string[]>([FIRST_QUESTION]);
  const [questionLang, setQuestionLang] = useState<string>();
  /** Finished answers, in order. The question on screen is the next one. */
  const [answers, setAnswers] = useState<RecapAnswer[]>([]);
  const [draft, setDraft] = useState('');
  const [isThinking, setIsThinking] = useState(false);
  const [error, setError] = useState('');
  const [recap, setRecap] = useState<Recap | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const voice = useVoiceInput((text) => setDraft((prev) => clipText(`${prev.trim()} ${text}`, RECAP_ANSWER_MAX)), THINKING_PAUSE_MS);
  const isVoiceActive = voice.status !== 'idle';

  const about = { title: book?.title ?? 'This book', author: book?.authors[0] };
  const step = answers.length;
  const isDone = recap !== null;
  const isWriting = step === STEPS && !isDone;
  const hasWords = answers.length > 0 || draft.trim() !== '';

  useEffect(() => () => requestRef.current?.abort(), []);

  // Say the new question, or the recap, to a screen reader.
  useEffect(() => headingRef.current?.focus(), [step, isDone]);

  const close = () => {
    if (hasWords && !isDone && !window.confirm('Leave without a recap? Your answers won’t be saved.')) return;
    onClose();
  };
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeRef.current();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const newRequest = () => {
    requestRef.current?.abort();
    return (requestRef.current = new AbortController()).signal;
  };

  const save = (result: Recap) => {
    saveSessionNotes(session.id, withRecap(session.notes, result));
    setRecap(result);
  };

  const writeRecap = async (all: RecapAnswer[]) => {
    const signal = newRequest();
    setError('');
    setIsThinking(true);
    try {
      const result = await fetchRecap(about, all, signal);
      if (!signal.aborted) save(result);
    } catch (err) {
      if (!signal.aborted) setError((err as Error).message);
    } finally {
      if (!signal.aborted) setIsThinking(false);
    }
  };

  const next = async (answer: string) => {
    voice.cancel();
    const all = [...answers, { question: questions[step], answer }];
    if (step === 0) {
      const signal = newRequest();
      setIsThinking(true);
      try {
        const followUps = await fetchFollowUps(about, all[0], signal);
        if (signal.aborted) return;
        setQuestions([FIRST_QUESTION, ...followUps.questions]);
        setQuestionLang(followUps.lang);
      } catch {
        if (signal.aborted) return;
        // Remembering still works with ordinary questions.
        setQuestions([FIRST_QUESTION, ...PLAIN_FOLLOW_UPS]);
      }
      setIsThinking(false);
    }
    setDraft('');
    setAnswers(all);
    if (all.length === STEPS) void writeRecap(all);
  };

  const saveOwnWords = () => {
    const words = answers.map((a) => a.answer).filter(Boolean).join(' ');
    save({ text: clipSentences(words, RECAP_MAX), revisit: [] });
  };

  const remove = () => {
    saveSessionNotes(session.id, withoutRecap(session.notes));
    onClose();
  };

  const question = questions[step];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="recap-title"
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-4 bg-black/40 backdrop-blur-xs animate-in fade-in duration-150"
    >
      <div className="w-full max-w-md rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] flex flex-col max-h-[calc(100dvh-2rem)] overflow-hidden text-[var(--color-ink)] shadow-[0_16px_32px_rgba(0,0,0,0.12)]">
        <div className="shrink-0 flex items-start justify-between gap-3 px-5 pt-5">
          <div className="min-w-0">
            <h3 id="recap-title" className="font-serif text-lg font-bold">
              {isDone ? 'Your recap is saved' : 'Tell me what you read'}
            </h3>
            {book && <p className="text-xs text-[var(--color-muted)] truncate">{book.title}</p>}
          </div>
          <button
            type="button"
            onClick={close}
            className="p-1 rounded-md text-[var(--color-muted)] hover:text-[var(--color-ink)] cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>

        {!isDone && (
          <div className="shrink-0 flex gap-1.5 px-5 pt-4" aria-hidden="true">
            {Array.from({ length: STEPS }, (_, i) => (
              <span key={i} className={`h-1 flex-1 rounded-full ${i <= step ? 'bg-[#D9593D]' : 'bg-[var(--color-line)]'}`} />
            ))}
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
          {isDone ? (
            <>
              <SavedRecap recap={recap} bookTitle={book?.title} heading="In short" />
              <p ref={headingRef as React.RefObject<HTMLParagraphElement>} tabIndex={-1} className="text-xs text-[var(--color-muted)] leading-relaxed outline-none">
                It’s in your reading history and on this book in your Library, so you can hear it before you read on.
              </p>
            </>
          ) : isWriting ? (
            <div className="py-6 text-center space-y-4" role="status">
              {isThinking ? (
                <>
                  <span aria-hidden="true" className="inline-block w-6 h-6 border-2 border-[#D9593D] border-t-transparent rounded-full animate-spin" />
                  <p className="text-sm">Writing your recap…</p>
                </>
              ) : (
                <>
                  <p className="text-sm text-[#B8472C]">{error}</p>
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button size="sm" onClick={() => writeRecap(answers)}>
                      Try again
                    </Button>
                    <Button size="sm" variant="secondary" onClick={saveOwnWords}>
                      Save my own words
                    </Button>
                  </div>
                </>
              )}
            </div>
          ) : (
            <>
              <div className="rounded-[12px] bg-[var(--color-ink)] text-[var(--color-paper)] p-4 space-y-3">
                <p className="text-xs opacity-75">
                  Question {step + 1} of {STEPS}
                </p>
                <h4 ref={headingRef} tabIndex={-1} className="font-serif text-xl leading-snug break-words outline-none">
                  {question}
                </h4>
                {canSpeak('', question, questionLang) && (
                  // Hidden while recording, or the microphone would hear it.
                  <div className={`flex flex-wrap gap-2 [&>button]:ml-0 [&>p]:text-[#F2A48F] ${isVoiceActive ? 'invisible' : ''}`}>
                    <ListenButton key={question} title="" reason={question} lang={questionLang} about="the question" />
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <label htmlFor="recap-answer" className="block text-xs font-semibold text-[var(--color-muted)]">
                  Your answer
                </label>
                <textarea
                  id="recap-answer"
                  rows={4}
                  maxLength={RECAP_ANSWER_MAX}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  disabled={isVoiceActive || isThinking}
                  placeholder="Speak or type, in English or your own language"
                  className="w-full px-3 py-2 text-base sm:text-sm leading-relaxed rounded-[10px] bg-[var(--color-paper)] border border-[var(--color-line)] placeholder-[var(--color-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--color-ink)] resize-none"
                />
                {voice.isSupported && (
                  <Button
                    variant="secondary"
                    className="w-full"
                    isLoading={voice.status === 'starting' || voice.status === 'transcribing'}
                    disabled={isThinking}
                    onClick={voice.status === 'listening' ? voice.stop : voice.start}
                    icon={
                      voice.status === 'listening' ? (
                        <Square className="w-3.5 h-3.5 fill-[#B8472C] text-[#B8472C]" aria-hidden="true" />
                      ) : (
                        <Mic className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
                      )
                    }
                  >
                    {voice.status === 'listening' ? (
                      <span className="tabular-nums">Stop 0:{String(voice.secondsLeft).padStart(2, '0')}</span>
                    ) : draft.trim() ? (
                      'Say more'
                    ) : (
                      'Speak'
                    )}
                  </Button>
                )}
                <p role="status" className="text-xs text-[var(--color-muted)] leading-relaxed">
                  {voice.status === 'starting'
                    ? 'Allow the microphone to speak your answer.'
                    : voice.status === 'listening'
                    ? 'Listening. Take your time, and press Stop when you’re done.'
                    : voice.status === 'transcribing'
                    ? 'Turning your words into text…'
                    : isThinking
                    ? 'Thinking of a question about what you said…'
                    : 'Your voice and answers go to Sarvam AI, which writes the questions and your recap.'}
                </p>
                {voice.error && (
                  <p role="alert" className="text-xs text-[#B8472C] leading-relaxed">
                    {voice.error}
                  </p>
                )}
              </div>
            </>
          )}
        </div>

        {(isDone || !isWriting) && (
          <div className="shrink-0 flex items-center justify-between gap-3 px-5 py-3 border-t border-[var(--color-line)]">
            {isDone ? (
              <>
                <Button variant="ghost" size="sm" onClick={remove}>
                  Remove recap
                </Button>
                <Button size="sm" onClick={onClose} icon={<Check className="w-4 h-4" strokeWidth={1.5} />}>
                  Done
                </Button>
              </>
            ) : (
              <>
                {step === 0 ? (
                  <Button variant="ghost" size="sm" onClick={close}>
                    Not now
                  </Button>
                ) : (
                  <Button variant="ghost" size="sm" disabled={isVoiceActive} onClick={() => next('')}>
                    Skip
                  </Button>
                )}
                <Button
                  size="sm"
                  isLoading={isThinking}
                  disabled={isVoiceActive || !draft.trim()}
                  onClick={() => next(draft.trim())}
                  icon={<ArrowRight className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />}
                  iconPosition="right"
                >
                  {step === STEPS - 1 ? 'Finish' : 'Next'}
                </Button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
