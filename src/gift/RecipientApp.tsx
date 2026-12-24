import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, BookOpen, Flag, Gift, Heart, MapPin, RotateCcw, Smile, Search, Check } from 'lucide-react';
import './gift.css';
import type { PublicGift, Reaction } from '../../shared/gifts/config.ts';
import { REPLY_MAX } from '../../shared/gifts/config.ts';
import {
  fetchPublicGift,
  GiftApiError,
  markGiftOpened,
  reportGift,
  savePendingClaim,
  sendGiftReaction,
  sendGiftReply,
} from '../api/giftsPublic';
import { Envelope, EnvelopePhase, GiftCover } from './Envelope';
import { httpsUrl } from '../../shared/safeUrl.ts';

type View = 'loading' | 'missing' | 'sealed' | 'opening' | 'rising' | 'opened';

const OPEN_PHASE_MS = 650;
const RISE_PHASE_MS = 850;

const openedKey = (id: string) => `readmood_gift_opened_${id}`;
function readOpened(id: string): boolean {
  try {
    return localStorage.getItem(openedKey(id)) === '1';
  } catch {
    return false;
  }
}
function writeOpened(id: string, value: boolean): void {
  try {
    if (value) localStorage.setItem(openedKey(id), '1');
    else localStorage.removeItem(openedKey(id));
  } catch {}
}

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function useNoIndex() {
  useEffect(() => {
    const tags = [
      ['robots', 'noindex, nofollow'],
      ['referrer', 'no-referrer'],
    ].map(([name, content]) => {
      let el = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
      if (!el) {
        el = document.createElement('meta');
        el.name = name;
        document.head.appendChild(el);
      }
      el.content = content;
      return el;
    });
    return () => void tags;
  }, []);
}

const Wordmark: React.FC = () => (
  <a href="/" className="inline-flex items-center gap-2 tap" aria-label="ReadMood home">
    <svg viewBox="0 0 20 26" width="16" height="21" aria-hidden="true">
      <path d="M0 0H20V26L10 19L0 26V0Z" fill="#D9593D" />
    </svg>
    <span className="f-serif text-[22px] font-bold tracking-tight text-[var(--g-ink)]">
      Read<span className="italic font-normal text-[#D9593D]">Mood</span>
    </span>
  </a>
);

export const RecipientApp: React.FC<{ giftId: string }> = ({ giftId }) => {
  useNoIndex();
  const [gift, setGift] = useState<PublicGift | null>(null);
  const [view, setView] = useState<View>('loading');
  const timers = useRef<number[]>([]);

  useEffect(() => {
    let alive = true;
    fetchPublicGift(giftId)
      .then((g) => {
        if (!alive) return;
        setGift(g);
        document.title = `A gift from ${g.senderName} · ReadMood`;
        setView(readOpened(giftId) ? 'opened' : 'sealed');
      })
      .catch(() => alive && setView('missing'));
    return () => {
      alive = false;
      timers.current.forEach((t) => clearTimeout(t));
    };
  }, [giftId]);

  const unwrap = () => {
    if (!gift || view !== 'sealed') return;
    try {
      navigator.vibrate?.(30);
    } catch {}
    writeOpened(giftId, true);
    // First open is recorded server-side; repeat opens are ignored there.
    markGiftOpened(giftId).catch(() => {});
    if (prefersReducedMotion()) {
      setView('opened');
      return;
    }
    setView('opening');
    timers.current.push(window.setTimeout(() => setView('rising'), OPEN_PHASE_MS));
    timers.current.push(window.setTimeout(() => setView('opened'), OPEN_PHASE_MS + RISE_PHASE_MS));
  };

  const unwrapAgain = () => {
    writeOpened(giftId, false);
    window.scrollTo({ top: 0 });
    setView('sealed');
  };

  return (
    <div className="gift min-h-[100dvh]">
      <div className="mx-auto max-w-[460px] px-5 pb-12">
        {view === 'loading' && <Loading />}
        {view === 'missing' && <Missing />}
        {gift && (view === 'sealed' || view === 'opening' || view === 'rising') && (
          <Sealed gift={gift} phase={view === 'sealed' ? 'sealed' : view} onUnwrap={unwrap} />
        )}
        {gift && view === 'opened' && <Opened gift={gift} onUnwrapAgain={unwrapAgain} onGiftChange={setGift} />}
      </div>
    </div>
  );
};

const Loading: React.FC = () => (
  <div className="pt-24 flex flex-col items-center gap-4" role="status" aria-live="polite">
    <div className="w-[120px] h-[82px] rounded-[10px] bg-[var(--g-env-back)] opacity-60" />
    <p className="text-sm text-[var(--g-muted)]">Fetching your gift…</p>
  </div>
);

const Missing: React.FC = () => (
  <>
    <header className="flex items-center justify-between py-4">
      <Wordmark />
    </header>
    <main className="pt-16 text-center space-y-5">
      <h1 className="f-serif text-[30px] leading-tight font-bold">This gift isn't available anymore</h1>
      <p className="text-[15px] text-[var(--g-muted)]">The link may have expired or been taken back by the sender.</p>
      <a href="/" className="g-btn g-btn-ink w-full">
        <Search className="w-5 h-5" strokeWidth={1.75} /> Find a book for your mood
      </a>
    </main>
  </>
);

const Sealed: React.FC<{ gift: PublicGift; phase: EnvelopePhase; onUnwrap: () => void }> = ({ gift, phase, onUnwrap }) => {
  const leaving = phase !== 'sealed';
  return (
    <>
      <header className="flex items-center justify-between py-4">
        <Wordmark />
        <span className="text-[13px] text-[var(--g-muted)]">A gift for you</span>
      </header>
      <main className="text-center">
        <div className="g-fade pt-6 space-y-3" data-hidden={leaving}>
          <p className="g-eyebrow">Delivered by hand</p>
          <h1 className="f-serif text-[34px] leading-[1.1] font-bold tracking-tight">
            {gift.recipientName}, a book is waiting for you
          </h1>
          <p className="text-[15px] text-[var(--g-muted)] leading-relaxed">
            {gift.senderName} picked it with you in mind. Break the seal to see what's inside.
          </p>
        </div>

        <div className="flex justify-center mt-10 mb-8">
          <Envelope recipientName={gift.recipientName} senderCity={gift.senderCity} createdAt={gift.createdAt} book={gift.book} phase={phase} />
        </div>

        <div className="g-fade space-y-4" data-hidden={leaving}>
          <span className="g-chip">
            <Gift className="w-4 h-4" strokeWidth={1.5} /> Wrapped for {gift.moodPhrase}
          </span>
          <button type="button" className="g-btn g-btn-ink w-full" onClick={onUnwrap} disabled={leaving}>
            Break the seal <ArrowRight className="w-5 h-5" strokeWidth={1.75} />
          </button>
          <p className="text-[13px] text-[var(--g-muted)]">No app needed. It opens right here.</p>
        </div>
      </main>
    </>
  );
};

const REACTION_BUTTONS: { id: Reaction; label: string; Icon: typeof Heart }[] = [
  { id: 'heart', label: 'Send love', Icon: Heart },
  { id: 'smile', label: 'Send a smile', Icon: Smile },
  { id: 'book', label: "Say you'll read it", Icon: BookOpen },
];

const Opened: React.FC<{ gift: PublicGift; onUnwrapAgain: () => void; onGiftChange: (g: PublicGift) => void }> = ({
  gift,
  onUnwrapAgain,
  onGiftChange,
}) => {
  const [reactionState, setReactionState] = useState<'idle' | 'sending' | 'sent' | 'error'>(gift.reaction ? 'sent' : 'idle');
  const [reactionError, setReactionError] = useState('');
  const [reply, setReply] = useState('');
  const [replyState, setReplyState] = useState<'idle' | 'sending' | 'sent'>(gift.replied ? 'sent' : 'idle');
  const [replyError, setReplyError] = useState('');
  const [showStores, setShowStores] = useState(false);
  const [reporting, setReporting] = useState<'closed' | 'open' | 'sent'>('closed');
  const { book } = gift;
  const initial = (gift.senderName.trim()[0] || '?').toUpperCase();

  const react = async (reaction: Reaction) => {
    setReactionState('sending');
    setReactionError('');
    try {
      await sendGiftReaction(gift.giftId, reaction);
      setReactionState('sent');
      onGiftChange({ ...gift, reaction });
    } catch (err) {
      if (err instanceof GiftApiError && err.code === 'already_reacted') {
        setReactionState('sent');
        return;
      }
      setReactionState('error');
      setReactionError(err instanceof GiftApiError ? err.message : 'Could not send. Please try again.');
    }
  };

  const submitReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reply.trim()) return;
    setReplyState('sending');
    setReplyError('');
    try {
      await sendGiftReply(gift.giftId, reply.trim());
      setReplyState('sent');
      onGiftChange({ ...gift, replied: true });
    } catch (err) {
      setReplyState('idle');
      setReplyError(err instanceof GiftApiError ? err.message : 'Could not send. Please try again.');
    }
  };

  const addToShelf = () => {
    savePendingClaim(gift);
    window.location.href = '/?gift=claim';
  };

  const chips = [book.language, book.pages ? `${book.pages} pages` : null, book.tone].filter(Boolean) as string[];

  return (
    <>
      <header className="flex items-center justify-between py-4">
        <Wordmark />
        <span className="flex items-center gap-2 text-[13px] text-[var(--g-muted)]">
          Gift from {gift.senderName}
          <span
            className="w-8 h-8 rounded-full bg-[var(--g-accent)] text-[#FFF8EF] flex items-center justify-center f-serif font-bold text-sm"
            aria-hidden="true"
          >
            {initial}
          </span>
        </span>
      </header>

      <main className="space-y-6 pt-2">
        {/* Hero */}
        <section className="g-rise flex gap-5 items-end" style={{ animationDelay: '0ms' }} aria-labelledby="gift-title">
          <GiftCover book={book} width={116} height={170} />
          <div className="min-w-0 pb-1">
            <p className="g-eyebrow">Picked for you</p>
            <h1 id="gift-title" className="f-serif text-[30px] leading-[1.1] font-bold tracking-tight mt-1.5">
              {book.title}
            </h1>
            {book.authors.length > 0 && <p className="text-[14px] text-[var(--g-muted)] mt-1">{book.authors.join(', ')}</p>}
            <div className="flex flex-wrap gap-1.5 mt-3">
              {chips.map((c) => (
                <span key={c} className="g-chip !py-1 !text-[12px]">
                  {c}
                </span>
              ))}
            </div>
          </div>
        </section>

        {/* Note */}
        <section className="g-rise" style={{ animationDelay: '160ms' }} aria-label={`A note from ${gift.senderName}`}>
          <div className="g-note g-card p-5 shadow-[0_10px_24px_rgba(27,26,23,0.08)]">
            <p className="text-[12px] uppercase tracking-[0.14em] text-[var(--g-muted)] font-semibold">A note from {gift.senderName}</p>
            {/* Plain text only: React escapes it, and nothing is linkified. */}
            <p className="f-hand text-[24px] leading-[1.25] mt-3 whitespace-pre-wrap break-words">{gift.note || 'Thought you might like this one.'}</p>
            <p className="f-hand text-[24px] text-right text-[var(--g-accent)] mt-2">— {gift.senderName}</p>
          </div>
        </section>

        <section className="g-rise space-y-6" style={{ animationDelay: '320ms' }}>
          <div>
            <h2 className="f-serif text-[20px] font-bold">Why this book</h2>
            <p className="text-[15px] leading-relaxed text-[var(--g-ink)]/90 mt-1.5">{gift.reason}</p>
            {book.synopsis && <p className="text-[14px] leading-relaxed text-[var(--g-muted)] mt-2">{book.synopsis}</p>}
          </div>

          <button type="button" className="g-btn g-btn-accent w-full" onClick={addToShelf}>
            <BookOpen className="w-5 h-5" strokeWidth={1.75} /> Add to my shelf
          </button>

          {/* Thanks */}
          <div className="g-card p-4 space-y-3">
            {reactionState === 'sent' ? (
              <p className="flex items-center gap-2 text-[15px] text-[var(--g-green)] font-medium" role="status">
                <Check className="w-5 h-5" strokeWidth={2} /> Sent. {gift.senderName} will see your thanks.
              </p>
            ) : (
              <>
                <p className="text-[15px] font-semibold">Say thanks to {gift.senderName}</p>
                <div className="flex gap-3">
                  {REACTION_BUTTONS.map(({ id, label, Icon }) => (
                    <button
                      key={id}
                      type="button"
                      aria-label={label}
                      disabled={reactionState === 'sending'}
                      onClick={() => react(id)}
                      className="tap w-12 h-12 rounded-full border border-[var(--g-border-strong)] bg-[var(--g-paper)] flex items-center justify-center cursor-pointer disabled:opacity-50 hover:border-[var(--g-accent)]"
                    >
                      <Icon className="w-5 h-5" strokeWidth={1.75} />
                    </button>
                  ))}
                </div>
                {reactionError && <p className="text-[13px] text-[var(--g-accent)]" role="alert">{reactionError}</p>}
              </>
            )}

            {replyState === 'sent' ? (
              <p className="text-[13px] text-[var(--g-muted)]">Your reply is on its way.</p>
            ) : (
              <form onSubmit={submitReply} className="space-y-2 pt-1">
                <label htmlFor="gift-reply" className="text-[13px] text-[var(--g-muted)]">
                  Add a short reply (optional)
                </label>
                <textarea
                  id="gift-reply"
                  className="g-field"
                  rows={2}
                  maxLength={REPLY_MAX}
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  placeholder={`Thank you, ${gift.senderName}!`}
                />
                <div className="flex items-center justify-between">
                  <span className="text-[12px] text-[var(--g-muted)] tabular-nums">
                    {reply.length}/{REPLY_MAX}
                  </span>
                  <button type="submit" className="g-btn g-btn-ghost !min-h-[44px] !px-4 !text-[14px]" disabled={!reply.trim() || replyState === 'sending'}>
                    Send reply
                  </button>
                </div>
                {replyError && <p className="text-[13px] text-[var(--g-accent)]" role="alert">{replyError}</p>}
              </form>
            )}
          </div>

          {/* Links */}
          <nav className="space-y-1 text-[14px]" aria-label="More">
            {book.links.length > 0 && (
              <div>
                <button type="button" className="tap flex items-center gap-2 text-[var(--g-ink)] underline underline-offset-4 decoration-[var(--g-border-strong)]" aria-expanded={showStores} onClick={() => setShowStores((v) => !v)}>
                  <MapPin className="w-4 h-4" strokeWidth={1.5} />
                  Where to find it{book.minPrice ? ` · from ₹${book.minPrice}` : ''}
                </button>
                {showStores && (
                  <ul className="pl-6 pb-2 space-y-1">
                    {book.links
                      .filter((l) => l.url.startsWith('https://'))
                      .map((l) => (
                        <li key={l.platform}>
                          <a href={httpsUrl(l.url) ?? undefined} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" className="tap inline-flex items-center text-[var(--g-ink)] underline underline-offset-4">
                            {l.platform}
                            {l.price ? <span className="text-[var(--g-muted)] ml-1">· ₹{l.price}</span> : null}
                          </a>
                        </li>
                      ))}
                  </ul>
                )}
              </div>
            )}
            <a href="/" className="tap flex items-center gap-2 text-[var(--g-ink)] underline underline-offset-4 decoration-[var(--g-border-strong)]">
              <Search className="w-4 h-4" strokeWidth={1.5} /> Find my mood too
            </a>
            <ReportLink giftId={gift.giftId} state={reporting} setState={setReporting} />
            <button type="button" onClick={onUnwrapAgain} className="tap flex items-center gap-2 text-[13px] text-[var(--g-muted)]">
              <RotateCcw className="w-4 h-4" strokeWidth={1.5} /> Unwrap again
            </button>
          </nav>
        </section>
      </main>
    </>
  );
};

const ReportLink: React.FC<{ giftId: string; state: 'closed' | 'open' | 'sent'; setState: (s: 'closed' | 'open' | 'sent') => void }> = ({ giftId, state, setState }) => {
  const [reason, setReason] = useState<'harassment' | 'explicit' | 'spam' | 'other'>('harassment');
  const [busy, setBusy] = useState(false);
  if (state === 'sent') return <p className="text-[13px] text-[var(--g-muted)] py-2">Thanks for telling us. We'll take a look.</p>;
  if (state === 'closed')
    return (
      <button type="button" onClick={() => setState('open')} className="tap flex items-center gap-2 text-[var(--g-muted)]">
        <Flag className="w-4 h-4" strokeWidth={1.5} /> Report this gift
      </button>
    );
  return (
    <form
      className="g-card p-4 space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await reportGift(giftId, reason);
        } catch {}
        setState('sent');
      }}
    >
      <fieldset className="space-y-1">
        <legend className="text-[14px] font-semibold mb-1">What's wrong with this gift?</legend>
        {(
          [
            ['harassment', 'Harassing or hurtful'],
            ['explicit', 'Sexual or explicit'],
            ['spam', 'Spam or a scam'],
            ['other', 'Something else'],
          ] as const
        ).map(([value, label]) => (
          <label key={value} className="tap flex items-center gap-3 text-[14px]">
            <input type="radio" name="report-reason" value={value} checked={reason === value} onChange={() => setReason(value)} className="w-4 h-4 accent-[#B8472C]" />
            {label}
          </label>
        ))}
      </fieldset>
      <div className="flex gap-2">
        <button type="submit" className="g-btn g-btn-ink !min-h-[44px] !text-[14px] flex-1" disabled={busy}>
          Send report
        </button>
        <button type="button" className="g-btn g-btn-ghost !min-h-[44px] !text-[14px]" onClick={() => setState('closed')}>
          Cancel
        </button>
      </div>
    </form>
  );
};

export default RecipientApp;
