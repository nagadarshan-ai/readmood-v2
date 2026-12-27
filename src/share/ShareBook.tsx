import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, Share, X } from 'lucide-react';
import { SHARE_BOOK_EVENT } from '../api';
import type { ShelfItem } from '../api/types';
import { Button } from '../components/Button';
import {
  CARD_COLORS,
  CARD_DESIGNS,
  cardColors,
  cardFileName,
  NAME_MAX,
  opening,
  PLATFORMS,
  postHref,
  shareMessage,
  THOUGHTS_MAX,
  TITLE_MAX,
  type CardDesign,
  type Platform,
} from '../../shared/shareBook.ts';
import { CARD, colorsFor, drawCard, loadCover, loadFonts, toPng } from './draw';
import { copyText, download, sharesPictures } from './posting';

const PLATFORM_COLOR: Record<Platform, string> = {
  WhatsApp: '#177A45',
  Instagram: '#A32C6D',
  LinkedIn: '#0A5CAF',
  X: '#1B1A17',
};

const RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)] focus-visible:ring-offset-2';
const FIELD = `block w-full min-h-[44px] px-3 rounded-[10px] text-base sm:text-sm bg-[var(--color-paper)] border border-[var(--color-line)] placeholder:text-[var(--color-muted)] ${RING}`;
const LABEL = 'block mb-1.5 text-sm font-semibold';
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
 * share page behind it. A finished book's Share button opens the share page directly.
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
  const [design, setDesign] = useState<CardDesign>('cover');
  const [color, setColor] = useState(0);
  const [title, setTitle] = useState(book.title.slice(0, TITLE_MAX));
  const [name, setName] = useState('');
  const [thoughts, setThoughts] = useState('');
  /** Undefined until it has loaded; null for a book with no cover. */
  const [cover, setCover] = useState<ImageBitmap | null>();
  const [busy, setBusy] = useState(false);
  const [posted, setPosted] = useState<Posted | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const dialog = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  const shownTitle = title.trim() || book.title;
  const message = shareMessage(shownTitle, earlier, thoughts);
  const fileName = cardFileName(shownTitle);
  const coverColors = useMemo(() => (cover === undefined ? null : colorsFor(book, cover)), [cover]);

  useEffect(() => {
    let active = true;
    Promise.all([loadCover(book), loadFonts()]).then(([image]) => active && setCover(image));
    return () => {
      active = false;
    };
    // The dialog is made anew for another book.
  }, []);

  // The card changes as the reader types.
  useEffect(() => {
    if (!canvas.current || cover === undefined || !coverColors) return;
    const chosen = CARD_COLORS[color].color;
    const finished = item.completedAt ? new Date(`${item.completedAt}T12:00:00`) : new Date();
    const date = finished.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).toUpperCase();
    drawCard(canvas.current, { design, book: { ...book, title: shownTitle }, earlier, name, thoughts, date, cover, colors: chosen ? cardColors(chosen) : coverColors });
    setCopied(false);
  }, [design, color, shownTitle, name, thoughts, cover, coverColors, sharing]);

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
      heading: 'Your card is on its way',
      text: (await copying)
        ? 'Your message is copied. If it’s missing from the post, press and hold there, then tap Paste.'
        : 'If your message is missing from the post, use Copy message below.',
    });
  };

  /** Computers: no site lets a web page attach a picture, so it is downloaded and the site opens with the message. */
  const postFromComputer = (platform: Platform, file: File) => {
    const href = platform === 'Instagram' ? 'https://www.instagram.com/' : postHref(platform, message);
    download(file);
    const opened = window.open(href, '_blank');
    if (opened) opened.opener = null;
    setPosted({
      heading: opened ? `Card downloaded and ${platform} opened` : `Card downloaded, but your browser blocked ${platform}`,
      text: platform === 'Instagram' ? 'Start a new post there and drag the card into it.' : 'Your message is already there. Drag the card from your downloads into the post.',
      open: opened ? undefined : { platform, href },
    });
  };

  const withCard = async (use: (file: File) => Promise<void> | void) => {
    if (!canvas.current || busy) return;
    setBusy(true);
    setError('');
    setPosted(null);
    try {
      await use(new File([await toPng(canvas.current)], fileName, { type: 'image/png' }));
    } catch (err) {
      // Closing the phone's share menu is not an error.
      if ((err as Error)?.name !== 'AbortError') setError('That didn’t work. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const ready = cover !== undefined;
  const preview = (
    <div className={`relative mx-auto w-full ${sharing ? 'max-w-[250px] lg:max-w-[400px]' : 'max-w-[260px]'} rounded-[10px] overflow-hidden bg-[var(--color-line)]/60`} style={{ aspectRatio: `${CARD.width} / ${CARD.height}` }}>
      <canvas ref={canvas} role="img" aria-label={`Your card: ${opening(earlier, name)} ${shownTitle}`} data-ready={ready || undefined} className="block w-full h-full" />
      {!ready && (
        <p role="status" className="absolute inset-0 flex items-center justify-center p-4 text-center text-sm text-[var(--color-muted)]">
          Making your card…
        </p>
      )}
    </div>
  );

  return (
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center p-3 sm:p-4 bg-black/50 backdrop-blur-xs animate-in fade-in duration-150">
      <div
        ref={dialog}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-title"
        className={`w-full ${sharing ? 'max-w-[1000px]' : 'max-w-md'} max-h-[calc(100dvh-1.5rem)] overflow-y-auto rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-4 sm:p-6 text-[var(--color-ink)] shadow-[0_16px_32px_rgba(0,0,0,0.12)] focus:outline-none`}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="share-title" className={`font-serif font-bold ${sharing ? 'text-2xl sm:text-[30px] leading-tight' : 'text-xl'}`}>
              {sharing ? 'Share your book' : 'Finished!'}
            </h2>
            {sharing && <p className="mt-1 text-sm text-[var(--color-muted)]">Choose a card, make it yours, and post it.</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className={`-mr-2 -mt-1 w-11 h-11 shrink-0 inline-flex items-center justify-center rounded-md text-[var(--color-muted)] hover:text-[var(--color-ink)] cursor-pointer ${RING}`}>
            <X className="w-5 h-5" strokeWidth={1.5} />
          </button>
        </div>

        {!sharing ? (
          <div className="mt-3 space-y-4">
            {preview}
            <p className="text-sm text-center text-[var(--color-muted)]">{earlier ? 'It’s on your Finished shelf.' : 'It now counts towards your goal and stats.'}</p>
            <div className="space-y-1">
              <Button size="lg" className="w-full" onClick={() => setSharing(true)} icon={<Share className="w-4 h-4" strokeWidth={2} />}>
                Share this book
              </Button>
              <Button variant="ghost" className="w-full" onClick={onClose}>
                Not now
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div role="group" aria-label="Card design" className="mt-4 flex flex-wrap gap-1.5 sm:gap-2">
              {CARD_DESIGNS.map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={design === id}
                  onClick={() => setDesign(id)}
                  className={`min-h-[44px] px-2.5 sm:px-5 rounded-full text-[13px] sm:text-sm font-semibold cursor-pointer border ${RING} ${design === id ? 'bg-[#B8472C] border-[#B8472C] text-white' : 'border-[var(--color-line)] hover:border-[var(--color-ink)]/40'}`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="mt-5 grid gap-6 lg:grid-cols-[360px_minmax(0,1fr)] lg:gap-8">
              <div className="space-y-5 min-w-0 order-2 lg:order-1">
                <div>
                  <label htmlFor="share-book-title" className={LABEL}>Book name</label>
                  <input id="share-book-title" value={title} maxLength={TITLE_MAX} placeholder={book.title} onChange={(e) => setTitle(e.target.value)} className={FIELD} />
                </div>
                <div>
                  <label htmlFor="share-name" className={LABEL}>Your name <span className="font-normal text-[var(--color-muted)]">(optional)</span></label>
                  <input id="share-name" value={name} maxLength={NAME_MAX} placeholder="e.g. Asha" autoComplete="given-name" onChange={(e) => setName(e.target.value)} className={FIELD} />
                </div>
                <div>
                  <label htmlFor="share-thoughts" className={LABEL}>Your thoughts <span className="font-normal text-[var(--color-muted)]">(optional)</span></label>
                  <textarea id="share-thoughts" rows={3} value={thoughts} maxLength={THOUGHTS_MAX} placeholder="What did you like about it?" onChange={(e) => setThoughts(e.target.value)} className={`${FIELD} py-2.5 resize-none leading-relaxed`} />
                </div>
                {/* The library pocket keeps its paper colour; this changes what is behind it. */}
                <div role="group" aria-labelledby="share-color">
                  <p id="share-color" className={LABEL}>Colour</p>
                  <div className="flex flex-wrap gap-2">
                    {CARD_COLORS.map((choice, i) => {
                      const ground = choice.color ? cardColors(choice.color).ground : coverColors?.ground;
                      return (
                        <button
                          key={choice.label}
                          type="button"
                          aria-label={choice.label}
                          title={choice.label}
                          aria-pressed={color === i}
                          onClick={() => setColor(i)}
                          style={{ background: ground ? `rgb(${ground.join(',')})` : undefined }}
                          className={`w-11 h-11 rounded-full cursor-pointer border-2 ${RING} ${color === i ? 'border-[var(--color-ink)] shadow-[inset_0_0_0_3px_var(--color-card)]' : 'border-transparent'}`}
                        />
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="min-w-0 order-1 lg:order-2">
                <div className="rounded-[12px] bg-[var(--color-paper)] border border-[var(--color-line)] p-4 sm:p-5">{preview}</div>
              </div>

              <div className="space-y-3 min-w-0 order-3 lg:col-span-2 lg:border-t lg:border-[var(--color-line)] lg:pt-5">
                <div role="group" aria-label="Post your card" className="grid grid-cols-2 lg:flex gap-2.5">
                  <Button variant="secondary" size="lg" className="col-span-2" disabled={!ready || busy} onClick={() => withCard(download)} icon={<Download className="w-4 h-4" strokeWidth={2} />}>
                    Download card
                  </Button>
                  {PLATFORMS.map((platform) => (
                    <button
                      key={platform}
                      type="button"
                      aria-label={`Post on ${platform}`}
                      disabled={!ready || busy}
                      onClick={() => withCard((file) => (sharesPictures(file) ? postFromPhone(file) : postFromComputer(platform, file)))}
                      style={{ background: PLATFORM_COLOR[platform] }}
                      className={`min-h-[48px] lg:flex-1 px-4 rounded-[10px] text-base font-semibold text-white cursor-pointer hover:brightness-110 disabled:opacity-55 disabled:cursor-not-allowed ${RING}`}
                    >
                      {platform}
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
                <div className="flex flex-wrap items-center gap-x-4 text-sm">
                  <p className="min-w-0 break-words text-[var(--color-muted)]">Your message: “{message.replace(/\s+/g, ' ')}”</p>
                  <button type="button" onClick={async () => setCopied(await copyText(message))} className={LINK}>
                    {copied ? <Check className="w-4 h-4" aria-hidden="true" /> : <Copy className="w-4 h-4" aria-hidden="true" />}
                    {copied ? 'Copied' : 'Copy message'}
                  </button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
