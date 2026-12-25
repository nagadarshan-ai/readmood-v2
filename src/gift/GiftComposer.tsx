import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Gift, HeartHandshake, Lock, PenLine, Phone, X } from 'lucide-react';
import './gift.css';
import {
  draftNotes,
  GIFT_TAGS,
  GiftLanguage,
  NAME_MAX,
  NOTE_MAX,
  PublicGift,
  SITUATION_MAX,
  SuggestResponse,
  CITY_MAX,
} from '../../shared/gifts/config.ts';
import { LANGUAGES, languageLabel } from '../../shared/languages.ts';
import { SUPPORT_LINE } from '../../shared/gifts/safety.ts';
import type { MoodId } from '../../shared/moodMemory/moods.ts';
import { createGift, GiftApiError, giftUrl, suggestGiftBooks } from '../api/gifts';
import { GiftCover } from './Envelope';
import { ShareScreen } from './ShareScreen';

type Step = 'situation' | 'books' | 'note' | 'share';

interface GiftComposerProps {
  /** Started from a book's detail page. */
  initialBookId?: string;
  senderFirstName?: string;
  onClose: () => void;
  onOpenGiftsSent: () => void;
}

const firstName = (s?: string | null) => (s || '').trim().split(/\s+/)[0] || '';

export const GiftComposer: React.FC<GiftComposerProps> = ({ initialBookId, senderFirstName, onClose, onOpenGiftsSent }) => {
  const [step, setStep] = useState<Step>('situation');
  const [situation, setSituation] = useState('');
  const [recipientName, setRecipientName] = useState('');
  const [language, setLanguage] = useState<GiftLanguage | ''>('');
  const [suggest, setSuggest] = useState<SuggestResponse | null>(null);
  const [bookIndex, setBookIndex] = useState<number | null>(null);
  const [moodTag, setMoodTag] = useState<MoodId | null>(null);
  const [note, setNote] = useState('');
  const [draftIdx, setDraftIdx] = useState(0);
  const [senderName, setSenderName] = useState(firstName(senderFirstName));
  const [senderCity, setSenderCity] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [created, setCreated] = useState<{ gift: PublicGift; url: string } | null>(null);
  const topRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    topRef.current?.scrollIntoView({ block: 'start' });
  }, [step]);

  // Lock the page behind the full-screen composer.
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && step !== 'share' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, step]);

  const fail = (err: unknown) =>
    setError(err instanceof GiftApiError ? { message: err.message, field: err.field } : { message: 'Something went wrong. Please try again.' });

  const findBooks = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!situation.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const result = await suggestGiftBooks({
        situation: situation.trim(),
        recipientName: recipientName.trim() || undefined,
        language: language || undefined,
        bookId: initialBookId,
      });
      setSuggest(result);
      setBookIndex(result.suggestions[0]?.index ?? null);
      setStep('books');
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const chosen = suggest?.suggestions.find((s) => s.index === bookIndex) ?? null;

  const suggestNote = () => {
    if (!chosen) return;
    const drafts = draftNotes({ recipientName, bookTitle: chosen.book.title, moodTag });
    setNote(drafts[draftIdx % drafts.length]);
    setDraftIdx((i) => i + 1);
  };

  const wrap = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!suggest || bookIndex === null || !moodTag || !recipientName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await createGift({
        draftId: suggest.draftId,
        bookIndex,
        moodTag,
        note: note.trim(),
        recipientName: recipientName.trim(),
        senderName: senderName.trim() || undefined,
        senderCity: senderCity.trim() || undefined,
      });
      setCreated({ gift: res.gift, url: giftUrl(res.url) });
      setStep('share');
    } catch (err) {
      if (err instanceof GiftApiError && err.code === 'draft_expired') {
        setStep('situation');
        setSuggest(null);
      }
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const back = () => {
    setError(null);
    if (step === 'books') setStep('situation');
    else if (step === 'note') setStep('books');
    else onClose();
  };

  const stepNumber = step === 'situation' ? 1 : step === 'books' ? 2 : 3;

  return (
    <div className="gift fixed inset-0 z-[70] overflow-y-auto" role="dialog" aria-modal="true" aria-labelledby="gift-composer-title">
      <div ref={topRef} className="mx-auto max-w-[520px] px-5 pt-3 pb-16">
        {step === 'share' && created ? (
          <ShareScreen gift={created.gift} url={created.url} onBack={onClose} onDone={onClose} onOpenGiftsSent={onOpenGiftsSent} />
        ) : (
          <>
            <header className="flex items-center justify-between gap-3 py-2">
              <button type="button" onClick={back} aria-label={step === 'situation' ? 'Close' : 'Back'} className="tap w-11 h-11 -ml-2 rounded-full flex items-center justify-center hover:bg-black/5 cursor-pointer">
                {step === 'situation' ? <X className="w-5 h-5" strokeWidth={1.75} /> : <ArrowLeft className="w-5 h-5" strokeWidth={1.75} />}
              </button>
              <span className="text-[13px] text-[var(--g-muted)] tabular-nums">Step {stepNumber} of 3</span>
            </header>

            {error && (
              <div className="g-card !border-[var(--g-accent)]/40 p-3 mb-4 text-[14px] text-[var(--g-accent)]" role="alert">
                {error.message}
              </div>
            )}

            {step === 'situation' && (
              <form onSubmit={findBooks} className="space-y-5">
                <div>
                  <p className="g-eyebrow flex items-center gap-1.5">
                    <Gift className="w-3.5 h-3.5" strokeWidth={2} /> Gift a mood
                  </p>
                  <h1 id="gift-composer-title" className="f-serif text-[28px] font-bold leading-tight mt-2">
                    What's going on with your friend?
                  </h1>
                </div>
                <div className="space-y-1.5">
                  <textarea
                    className="g-field"
                    rows={4}
                    maxLength={SITUATION_MAX}
                    required
                    value={situation}
                    onChange={(e) => setSituation(e.target.value)}
                    placeholder="My friend is going through a breakup, she loves Tamil novels"
                    aria-label="Your friend's situation"
                    aria-describedby="situation-private"
                  />
                  <div className="flex items-center justify-between text-[12px] text-[var(--g-muted)]">
                    <span id="situation-private" className="flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5" strokeWidth={1.75} /> Only you see this. It's never shown to your friend.
                    </span>
                    <span className="tabular-nums">
                      {situation.length}/{SITUATION_MAX}
                    </span>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1.5 block">
                    <span className="text-[13px] font-semibold">Their first name (optional)</span>
                    <input className="g-field" maxLength={NAME_MAX} value={recipientName} onChange={(e) => setRecipientName(e.target.value)} autoComplete="off" />
                  </label>
                  <label className="space-y-1.5 block">
                    <span className="text-[13px] font-semibold">Book language (optional)</span>
                    <select className="g-field" value={language} onChange={(e) => setLanguage(e.target.value as GiftLanguage | '')}>
                      <option value="">Any language</option>
                      {LANGUAGES.map((l) => (
                        <option key={l.name} value={l.name}>
                          {languageLabel(l)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <button type="submit" className="g-btn g-btn-ink w-full" disabled={busy || !situation.trim()}>
                  {busy ? 'Finding three books…' : 'Find three books'} {!busy && <ArrowRight className="w-5 h-5" strokeWidth={1.75} />}
                </button>
              </form>
            )}

            {step === 'books' && suggest && (
              <div className="space-y-5">
                <h1 id="gift-composer-title" className="f-serif text-[28px] font-bold leading-tight">
                  Pick the one that feels right
                </h1>
                {suggest.showSupport && (
                  <div className="g-card p-4 flex gap-3 !bg-[#FFF8EF]" role="note">
                    <HeartHandshake className="w-5 h-5 shrink-0 text-[var(--g-green)] mt-0.5" strokeWidth={1.75} />
                    <div className="text-[14px] leading-relaxed space-y-2">
                      <p>{SUPPORT_LINE.text}</p>
                      <a href={`tel:${SUPPORT_LINE.phone}`} className="tap inline-flex items-center gap-2 font-semibold text-[var(--g-green)]">
                        <Phone className="w-4 h-4" strokeWidth={1.75} /> Call {SUPPORT_LINE.name} · {SUPPORT_LINE.phone}
                      </a>
                    </div>
                  </div>
                )}
                {suggest.comfortMode && !suggest.showSupport && (
                  <p className="text-[13px] text-[var(--g-muted)]">We kept these gentle and comforting.</p>
                )}
                <div className="space-y-3" role="radiogroup" aria-label="Suggested books">
                  {suggest.suggestions.map((s) => {
                    const selected = s.index === bookIndex;
                    return (
                      <button
                        key={s.index}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setBookIndex(s.index)}
                        className={`w-full text-left g-card p-3.5 flex gap-4 cursor-pointer transition-colors ${selected ? '!border-[var(--g-ink)] ring-1 ring-[var(--g-ink)]' : 'hover:!border-[var(--g-border-strong)]'}`}
                      >
                        <GiftCover book={s.book} width={64} height={94} />
                        <div className="min-w-0 flex-1">
                          <p className="f-serif text-[18px] font-bold leading-snug">{s.book.title}</p>
                          <p className="text-[13px] text-[var(--g-muted)]">{s.book.authors.join(', ')}</p>
                          <p className="text-[14px] mt-1.5 leading-snug">{s.reason}</p>
                        </div>
                        <span className={`w-6 h-6 rounded-full border shrink-0 flex items-center justify-center ${selected ? 'bg-[var(--g-ink)] border-[var(--g-ink)]' : 'border-[var(--g-border-strong)]'}`} aria-hidden="true">
                          {selected && <Check className="w-3.5 h-3.5 text-white" strokeWidth={3} />}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <button type="button" className="g-btn g-btn-ink w-full" disabled={bookIndex === null} onClick={() => setStep('note')}>
                  Next: wrap it <ArrowRight className="w-5 h-5" strokeWidth={1.75} />
                </button>
              </div>
            )}

            {step === 'note' && chosen && (
              <form onSubmit={wrap} className="space-y-6">
                <h1 id="gift-composer-title" className="f-serif text-[28px] font-bold leading-tight">
                  Wrap it with a note
                </h1>

                <fieldset className="space-y-2">
                  <legend className="text-[13px] font-semibold mb-2">Wrapped for…</legend>
                  <div className="flex flex-wrap gap-2">
                    {GIFT_TAGS.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        aria-pressed={moodTag === t.id}
                        onClick={() => setMoodTag(t.id)}
                        className={`tap px-4 rounded-full border text-[14px] cursor-pointer ${moodTag === t.id ? 'bg-[var(--g-ink)] text-[#FFF8EF] border-[var(--g-ink)]' : 'bg-[var(--g-card)] border-[var(--g-border-strong)]'}`}
                      >
                        {t.phrase}
                      </button>
                    ))}
                  </div>
                  <p className="text-[12px] text-[var(--g-muted)]">They'll see "Wrapped for {moodTag ? GIFT_TAGS.find((t) => t.id === moodTag)?.phrase : '…'}".</p>
                </fieldset>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="gift-note" className="text-[13px] font-semibold">
                      Your note
                    </label>
                    <button type="button" onClick={suggestNote} className="tap inline-flex items-center gap-1.5 text-[13px] text-[var(--g-accent)] font-semibold">
                      <PenLine className="w-4 h-4" strokeWidth={1.75} /> Suggest a note
                    </button>
                  </div>
                  <textarea
                    id="gift-note"
                    className={`g-field f-hand !text-[22px] !leading-snug ${error?.field === 'note' ? '!border-[var(--g-accent)]' : ''}`}
                    rows={5}
                    maxLength={NOTE_MAX}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Write something warm…"
                  />
                  <p className="text-[12px] text-[var(--g-muted)] text-right tabular-nums">
                    {note.length}/{NOTE_MAX}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="space-y-1.5 block">
                    <span className="text-[13px] font-semibold">Their first name</span>
                    <input className="g-field" required maxLength={NAME_MAX} value={recipientName} onChange={(e) => setRecipientName(e.target.value)} />
                  </label>
                  <label className="space-y-1.5 block">
                    <span className="text-[13px] font-semibold">Sign as</span>
                    <input className="g-field" maxLength={NAME_MAX} value={senderName} onChange={(e) => setSenderName(e.target.value)} placeholder="Your first name" />
                  </label>
                  <label className="space-y-1.5 block">
                    <span className="text-[13px] font-semibold">Your city (optional)</span>
                    <input className="g-field" maxLength={CITY_MAX} value={senderCity} onChange={(e) => setSenderCity(e.target.value)} placeholder="For the postmark" />
                  </label>
                </div>

                <button type="submit" className="g-btn g-btn-accent w-full" disabled={busy || !moodTag || !recipientName.trim()}>
                  {busy ? 'Wrapping…' : 'Wrap the gift'}
                </button>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default GiftComposer;
