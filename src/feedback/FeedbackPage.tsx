import React, { useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { postJson, readJson } from '../api/http';
import { Button } from '../components/Button';
import { Logo } from '../components/Logo';
import { ANSWER_MAX, QUESTIONS, RATINGS, type QuestionId } from '../../shared/feedback.ts';

const EMPTY: Record<QuestionId, string> = { liked: '', stuck: '', improve: '' };

/** /feedback: one tap and three optional questions, with no sign-in. */
export const FeedbackPage: React.FC = () => {
  const [rating, setRating] = useState<number | null>(null);
  const [answers, setAnswers] = useState(EMPTY);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const thanks = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    document.title = 'Share your feedback · ReadMood';
  }, []);
  useEffect(() => {
    if (sent) thanks.current?.focus();
  }, [sent]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (rating === null) return setMessage('Please choose how ReadMood was for you.');
    setMessage(null);
    setBusy(true);
    try {
      const res = await postJson('/api/feedback', { rating, ...answers }, { signal: AbortSignal.timeout(20_000) });
      if (res.ok) setSent(true);
      else setMessage((await readJson<{ error?: string }>(res)).error || 'Something went wrong. Please try again.');
    } catch {
      setMessage('Your feedback wasn’t sent. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="min-h-screen bg-[var(--color-paper)] text-[var(--color-ink)]">
      <header className="px-4 sm:px-8 pt-6 sm:pt-8">
        <a href="/" aria-label="Go to ReadMood" className="inline-block">
          <Logo />
        </a>
      </header>

      <div className="max-w-xl mx-auto px-4 py-8 sm:py-12">
        {sent ? (
          <section className="rounded-[18px] border border-[var(--color-line)] bg-[var(--color-card)] p-6 sm:p-9">
            <Check className="w-8 h-8 text-[var(--color-forest)] mb-4" aria-hidden="true" />
            <h1 ref={thanks} tabIndex={-1} className="font-serif text-3xl font-bold tracking-tight mb-2 focus:outline-none">
              Thank you
            </h1>
            <p className="text-base text-[var(--color-muted)] leading-relaxed mb-7">Your feedback is saved, and I’ll read it.</p>
            <a
              href="/"
              className="inline-flex items-center justify-center min-h-[48px] px-6 rounded-[10px] bg-[var(--color-ink)] text-[var(--color-paper)] font-medium"
            >
              Find a book for your mood
            </a>
          </section>
        ) : (
          <form onSubmit={submit} noValidate>
            <h1 className="font-serif text-3xl sm:text-4xl font-bold tracking-tight mb-2">How was ReadMood?</h1>
            <p className="text-base text-[var(--color-muted)] leading-relaxed mb-8">
              It takes about a minute. Haven’t tried it yet?{' '}
              <a href="/" target="_blank" rel="noopener" className="text-[var(--color-ink)] underline underline-offset-4">
                Open ReadMood
              </a>{' '}
              first.
            </p>

            <fieldset className="mb-8">
              <legend className="font-medium mb-3">Overall, it was…</legend>
              <div className="flex flex-wrap gap-2">
                {RATINGS.map((r) => (
                  <label
                    key={r.value}
                    className="inline-flex items-center min-h-[44px] px-4 rounded-full border border-[var(--color-line)] bg-[var(--color-card)] cursor-pointer transition-colors hover:border-[var(--color-ink)]/40 has-checked:bg-[var(--color-ink)] has-checked:border-[var(--color-ink)] has-checked:text-[var(--color-paper)] has-focus-visible:ring-2 has-focus-visible:ring-[var(--color-ink)] has-focus-visible:ring-offset-2"
                  >
                    <input
                      type="radio"
                      name="rating"
                      value={r.value}
                      checked={rating === r.value}
                      onChange={() => {
                        setRating(r.value);
                        setMessage(null);
                      }}
                      className="sr-only"
                    />
                    {r.label}
                  </label>
                ))}
              </div>
            </fieldset>

            {QUESTIONS.map((q) => (
              <div key={q.id} className="mb-6">
                <label htmlFor={q.id} className="block font-medium mb-2">
                  {q.label} <span className="font-normal text-[var(--color-muted)]">(optional)</span>
                </label>
                <textarea
                  id={q.id}
                  rows={3}
                  maxLength={ANSWER_MAX}
                  value={answers[q.id]}
                  onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                  className="block w-full rounded-[10px] border border-[var(--color-line)] bg-[var(--color-card)] px-4 py-3 text-base focus:outline-none focus:border-[var(--color-ink)]"
                />
              </div>
            ))}

            {message && (
              <p role="alert" className="mb-4 text-sm font-medium text-[#B23F26]">
                {message}
              </p>
            )}
            <Button type="submit" size="lg" isLoading={busy} className="w-full sm:w-auto">
              Send feedback
            </Button>
            <p className="mt-4 text-sm text-[var(--color-muted)]">Your name and email aren’t asked for or saved. Write in any language you like.</p>
          </form>
        )}
      </div>
    </main>
  );
};
