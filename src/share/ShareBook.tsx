import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, Share, X } from 'lucide-react';
import { SHARE_BOOK_EVENT } from '../api';
import type { ShelfItem } from '../api/types';
import { Button } from '../components/Button';
import { opening, PLATFORMS, postHref, shareMessage, SIGNATURE, THOUGHTS_MAX, type Platform } from '../../shared/shareBook.ts';
import { CARD, drawCard } from './draw';
import { copyPicture, copyText, PASTE_KEYS, sharesPictures, showPasteStep } from './posting';

const PLATFORM_COLOR: Record<Platform, string> = {
  WhatsApp: '#177A45',
  Instagram: '#A32C6D',
  LinkedIn: '#0A5CAF',
  X: '#1B1A17',
};

const RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)] focus-visible:ring-offset-2';
const LINK = `inline-flex items-center gap-1.5 min-h-[44px] font-semibold underline underline-offset-4 cursor-pointer rounded ${RING}`;

interface Asked {
  item: ShelfItem;
  justFinished: boolean;
}

interface Posted {
  heading: string;
  text: string;
  /** Set when the browser blocked the new window. */
  open?: { platform: Platform; href: string };
}

/**
 * "Finished!" when a book becomes finished, whichever page that happened on, and the
 * share screen behind it. A finished book's Share button opens the share screen directly.
 */
export const ShareBook: React.FC = () => {
  const [asked, setAsked] = useState<Asked | null>(null);

  useEffect(() => {
    const onAsk = (e: Event) => setAsked((e as CustomEvent<Asked>).detail);
    window.addEventListener(SHARE_BOOK_EVENT, onAsk);
    return () => window.removeEventListener(SHARE_BOOK_EVENT, onAsk);
  }, []);

  if (!asked?.item.book) return null;
  return <ShareDialog key={asked.item.bookId} {...asked} onClose={() => setAsked(null)} />;
};

const ShareDialog: React.FC<Asked & { onClose: () => void }> = ({ item, justFinished, onClose }) => {
  const book = item.book!;
  const earlier = item.finishedHow === 'read_earlier';
  const [sharing, setSharing] = useState(!justFinished);
  const [card, setCard] = useState<{ file: File; url: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [thoughts, setThoughts] = useState('');
  const [busy, setBusy] = useState<Platform | null>(null);
  const [posted, setPosted] = useState<Posted | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const dialog = useRef<HTMLDivElement>(null);
  const message = shareMessage(book.title, earlier, thoughts);

  useEffect(() => {
    let active = true;
    let url = '';
    drawCard(book, earlier).then(
      (png) => {
        if (!active) return;
        url = URL.createObjectURL(png);
        setCard({ file: new File([png], 'my-book.png', { type: png.type }), url });
      },
      (err) => {
        console.error('Share card failed:', err);
        if (active) setFailed(true);
      }
    );
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
    // The dialog is made anew for another book.
  }, []);

  useEffect(() => {
    dialog.current?.focus();
    // Before any dialog underneath hears it, so Escape closes one at a time.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  /** Phones: the share menu puts the picture itself in the post. */
  const postFromPhone = async (file: File) => {
    // Started before the share menu, which takes the focus away.
    const copying = copyText(message);
    // iPhones can drop the picture when text comes with it.
    await navigator.share({ files: [file], ...(/Android/i.test(navigator.userAgent) ? { text: message } : {}) });
    setPosted({
      heading: 'Your picture is on its way',
      text: (await copying)
        ? 'Your message is copied. If it’s missing from the post, press and hold there, then tap Paste.'
        : 'If your message is missing from the post, use Copy message below.',
    });
  };

  /**
   * Computers: no site lets a web page attach a picture to a post. So the picture is copied,
   * the site opens with the message written, and the reader pastes.
   */
  const openWithMessage = async (platform: Exclude<Platform, 'Instagram'>, { file, url }: { file: File; url: string }) => {
    const pasteable = await copyPicture(file);
    const href = postHref(platform, message);
    // Opened within the tap, or the browser blocks it.
    const opened = window.open(pasteable ? '' : href, '_blank');
    const shown = opened && pasteable ? showPasteStep(opened, platform, url) : null;
    if (opened) opened.opener = null;
    await shown;
    if (shown && !opened?.closed) opened?.location.replace(href);
    const send = platform === 'WhatsApp' ? 'press Send' : 'press Post';
    const start = platform === 'WhatsApp' ? 'Choose a chat, click in the message' : 'Click in the post';
    setPosted({
      heading: opened ? `${platform} is open` : `Your browser blocked ${platform}`,
      text: pasteable
        ? `Your picture is copied. ${start} and press ${PASTE_KEYS} to add it, then ${send}.`
        : `We couldn’t copy the picture. Save it here and add it to the post, then ${send}.`,
      open: opened ? undefined : { platform, href },
    });
  };

  /** Instagram on a computer takes a picture only from a file. */
  const downloadForInstagram = async ({ file, url }: { file: File; url: string }) => {
    // Copied before the new tab opens, because only the page in front can copy.
    const done = await copyText(message);
    Object.assign(document.createElement('a'), { href: url, download: file.name }).click();
    const href = 'https://www.instagram.com/';
    const opened = window.open(href, '_blank');
    if (opened) opened.opener = null;
    setPosted({
      heading: opened ? 'Instagram is open' : 'Your browser blocked Instagram',
      text: `The picture is in your downloads. Add it to a new post. ${done ? 'Your message is copied. Paste it there.' : 'Then use Copy message below.'}`,
      open: opened ? undefined : { platform: 'Instagram', href },
    });
  };

  const post = async (platform: Platform) => {
    if (!card || busy) return;
    setBusy(platform);
    setError('');
    setPosted(null);
    setCopied(false);
    try {
      if (sharesPictures(card.file)) await postFromPhone(card.file);
      else if (platform === 'Instagram') await downloadForInstagram(card);
      else await openWithMessage(platform, card);
    } catch (err) {
      // Closing the phone's share menu is not an error.
      if ((err as Error)?.name !== 'AbortError') setError('That didn’t work. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center p-4 bg-black/50 backdrop-blur-xs animate-in fade-in duration-150">
      <div
        ref={dialog}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-title"
        className={`w-full ${sharing ? 'max-w-md sm:max-w-3xl' : 'max-w-md'} max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-5 text-[var(--color-ink)] shadow-[0_16px_32px_rgba(0,0,0,0.12)] focus:outline-none`}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id="share-title" className="font-serif text-xl font-bold">
            {sharing ? 'Share this book' : 'Finished!'}
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className={`-mr-2 w-11 h-11 inline-flex items-center justify-center rounded-md text-[var(--color-muted)] hover:text-[var(--color-ink)] cursor-pointer ${RING}`}>
            <X className="w-5 h-5" strokeWidth={1.5} />
          </button>
        </div>

        <div className={sharing ? 'mt-3 grid gap-5 sm:grid-cols-[minmax(0,300px)_minmax(0,1fr)] sm:gap-7' : 'mt-3 space-y-4'}>
          <div
            className={`mx-auto w-full ${sharing ? 'max-w-[200px] sm:max-w-none' : 'max-w-[260px]'} self-start rounded-[10px] overflow-hidden bg-[var(--color-line)]/60`}
            style={{ aspectRatio: `${CARD.width} / ${CARD.height}` }}
          >
            {card ? (
              <img src={card.url} alt={`Your card: ${opening(earlier)} ${book.title}`} className="w-full h-full" />
            ) : (
              <p role="status" className="h-full flex items-center justify-center p-4 text-center text-sm text-[var(--color-muted)]">
                {failed ? 'We couldn’t make the picture. Please close this and try again.' : 'Making your card…'}
              </p>
            )}
          </div>

          {!sharing ? (
            <>
              <p className="text-sm text-center text-[var(--color-muted)]">
                {earlier ? 'It’s on your Finished shelf.' : 'It now counts towards your goal and stats.'}
              </p>
              <div className="space-y-1">
                <Button size="lg" className="w-full" onClick={() => setSharing(true)} icon={<Share className="w-4 h-4" strokeWidth={2} />}>
                  Share this book
                </Button>
                <Button variant="ghost" className="w-full" onClick={onClose}>
                  Not now
                </Button>
              </div>
            </>
          ) : (
            <div className="space-y-4 min-w-0">
              <div role="group" aria-label="Your message" className="rounded-[10px] border border-[var(--color-line)] p-3 space-y-2 text-base sm:text-sm leading-relaxed break-words">
                <p>{opening(earlier)} {book.title}!</p>
                <textarea
                  aria-label="Add your own thoughts"
                  rows={3}
                  maxLength={THOUGHTS_MAX}
                  placeholder="Add your own thoughts…"
                  value={thoughts}
                  onChange={(e) => {
                    setThoughts(e.target.value);
                    setCopied(false);
                  }}
                  className={`block w-full p-2.5 rounded-[8px] text-base sm:text-sm bg-[var(--color-paper)] border border-[var(--color-line)] placeholder:text-[var(--color-muted)] resize-none ${RING}`}
                />
                <p>{SIGNATURE}.</p>
              </div>

              <div role="group" aria-label="Choose where to post" className="grid grid-cols-2 gap-2.5">
                {PLATFORMS.map((platform) => (
                  <button
                    key={platform}
                    type="button"
                    disabled={!card || Boolean(busy)}
                    aria-busy={busy === platform || undefined}
                    onClick={() => post(platform)}
                    style={{ background: PLATFORM_COLOR[platform] }}
                    className={`min-h-[48px] rounded-[10px] text-base font-semibold text-white cursor-pointer hover:brightness-110 disabled:opacity-55 disabled:cursor-not-allowed ${RING}`}
                  >
                    {busy === platform ? 'Opening…' : platform}
                  </button>
                ))}
              </div>

              <div role="status" className="text-sm leading-relaxed">
                {error && <p className="font-medium text-[#B8472C]">{error}</p>}
                {posted && (
                  <div className="rounded-[10px] bg-[#2F6B4F]/10 p-3">
                    <p className="font-semibold">{posted.heading}</p>
                    <p>{posted.text}</p>
                    {posted.open && (
                      <a href={posted.open.href} target="_blank" rel="noopener noreferrer" className={LINK}>
                        Open {posted.open.platform}
                      </a>
                    )}
                  </div>
                )}
              </div>

              {card && (
                <p className="flex flex-wrap gap-x-6 text-sm">
                  <a href={card.url} download={card.file.name} className={LINK}>
                    Save picture
                  </a>
                  <button type="button" onClick={async () => setCopied(await copyText(message))} className={LINK}>
                    {copied ? <Check className="w-4 h-4" aria-hidden="true" /> : <Copy className="w-4 h-4" aria-hidden="true" />}
                    {copied ? 'Copied' : 'Copy message'}
                  </button>
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
