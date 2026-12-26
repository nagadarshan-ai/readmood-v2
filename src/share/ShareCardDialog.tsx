import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, Share, X } from 'lucide-react';
import { hideLabel, SHARE_MESSAGE_MAX, shareMessage, xPostHref, type ShareCard } from '../../shared/share.ts';
import { whatsappHref } from '../../shared/gifts/config.ts';
import { Button } from '../components/Button';
import { CARD_HEIGHT, CARD_WIDTH, drawCard, loadCover } from './drawCard';

const FILE_NAME = 'readmood-card.png';

/** Phones and tablets whose share menu takes pictures. Computers get Download instead. */
function canSharePicture(file: File): boolean {
  return window.matchMedia('(pointer: coarse)').matches && Boolean(navigator.canShare?.({ files: [file] }));
}

/** Sites that open with the message typed in, and sites where the reader pastes it. */
const FILLS_MESSAGE = [
  { name: 'WhatsApp', href: (message: string) => whatsappHref(message, '') },
  { name: 'X', href: xPostHref },
];
const PASTE_MESSAGE = [
  { name: 'LinkedIn', href: 'https://www.linkedin.com/feed/' },
  { name: 'Facebook', href: 'https://www.facebook.com/' },
];

const linkClass =
  'inline-flex items-center min-h-[44px] font-semibold underline underline-offset-4 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)]';

interface ShareCardDialogProps {
  card: ShareCard;
  onClose: () => void;
}

/** The reader's picture and message. Nothing leaves the device until they share it. */
const ShareCardDialog: React.FC<ShareCardDialogProps> = ({ card, onClose }) => {
  const [hide, setHide] = useState(false);
  const [message, setMessage] = useState(() => shareMessage(card, false));
  const [picture, setPicture] = useState<{ file: File; url: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [isSharing, setIsSharing] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const cover = useMemo(() => loadCover(card.book), [card]);
  const toggle = hideLabel(card);

  // The old picture is dropped at once, so a hidden mood can't be shared by a quick tap.
  useEffect(() => {
    let current = true;
    let url = '';
    setPicture(null);
    setFailed(false);
    cover
      .then((image) => drawCard(card, hide, image))
      .then((blob) => {
        if (!current) return;
        url = URL.createObjectURL(blob);
        setPicture({ file: new File([blob], FILE_NAME, { type: 'image/png' }), url });
      })
      .catch((err) => {
        console.error('Share card failed:', err);
        if (current) setFailed(true);
      });
    return () => {
      current = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [card, hide, cover]);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => before?.focus?.();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const flip = () => {
    setHide(!hide);
    // The message names the hidden thing too, so it is written again.
    setMessage(shareMessage(card, !hide));
    setStatus(null);
  };

  const copy = async (done: string) => {
    try {
      await navigator.clipboard.writeText(message);
      setStatus({ ok: true, text: done });
    } catch {
      setStatus({ ok: false, text: 'We couldn’t copy the message. Please select it and copy it yourself.' });
    }
  };

  const share = async () => {
    if (!picture) return;
    setIsSharing(true);
    setStatus(null);
    // Not awaited: the share menu must open in the same tap.
    const copied = navigator.clipboard?.writeText(message).then(() => true, () => false) ?? Promise.resolve(false);
    // iPhones can drop the picture when a message comes with it, so there the message is only copied.
    const text = /Android/i.test(navigator.userAgent) ? { text: message } : {};
    try {
      await navigator.share({ files: [picture.file], ...text });
      if (await copied) setStatus({ ok: true, text: 'Message copied. If it’s missing from your post, press and hold there, then tap Paste.' });
    } catch (err) {
      // Closing the share menu is not an error.
      if ((err as Error)?.name !== 'AbortError') setStatus({ ok: false, text: 'Sharing didn’t work. You can save the picture instead.' });
    } finally {
      setIsSharing(false);
    }
  };

  const onPhone = picture ? canSharePicture(picture.file) : window.matchMedia('(pointer: coarse)').matches;

  const download = (label: string, variant: 'primary' | 'secondary') =>
    picture ? (
      <a
        href={picture.url}
        download={FILE_NAME}
        onClick={() => setStatus({ ok: true, text: 'Picture saved to your downloads.' })}
        className={`inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-[10px] text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)] focus-visible:ring-offset-2 ${
          variant === 'primary'
            ? 'bg-[#B8472C] text-[#FFFDF8] hover:bg-[#A33D25]'
            : 'bg-[var(--color-card)] border border-[var(--color-line)] hover:border-[var(--color-ink)]/40'
        }`}
      >
        <Download className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" /> {label}
      </a>
    ) : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-title"
      onClick={onClose}
      className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center p-4 bg-black/50 backdrop-blur-xs animate-in fade-in duration-150"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md md:max-w-3xl max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-5 md:p-7 text-[var(--color-ink)] shadow-[0_16px_40px_rgba(0,0,0,0.12)]"
      >
        <div className="flex items-center justify-between mb-3">
          <h3 id="share-title" className="font-serif text-xl font-bold">
            Your picture
          </h3>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-11 h-11 -mr-2 flex items-center justify-center rounded-full text-[var(--color-muted)] hover:text-[var(--color-ink)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)]"
          >
            <X className="w-5 h-5" strokeWidth={1.5} />
          </button>
        </div>

        <div className="flex flex-col md:flex-row gap-5 md:gap-8">
          <div
            className="w-full max-w-[250px] md:max-w-[300px] mx-auto md:mx-0 shrink-0 self-start rounded-[8px] overflow-hidden bg-[var(--color-line)]/50 shadow-[0_4px_16px_rgba(27,26,23,0.18)]"
            style={{ aspectRatio: `${CARD_WIDTH} / ${CARD_HEIGHT}` }}
          >
            {picture ? (
              <img src={picture.url} alt={`Share card for ${card.book.title}`} className="w-full h-full" />
            ) : (
              <p role="status" className="h-full flex items-center justify-center p-4 text-center text-sm text-[var(--color-muted)]">
                {failed ? 'We couldn’t make the picture. You can still copy the message.' : 'Making your picture…'}
              </p>
            )}
          </div>

          <div className="flex-1 min-w-0 space-y-3">
            {toggle && (
              <button
                type="button"
                role="switch"
                aria-checked={hide}
                onClick={flip}
                className="w-full min-h-[44px] flex items-center justify-between gap-3 text-sm font-semibold text-left cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)]"
              >
                {toggle}
                <span aria-hidden="true" className={`relative shrink-0 w-[46px] h-[26px] rounded-full transition-colors ${hide ? 'bg-[#2F6B4F]' : 'bg-[#8A8375]'}`}>
                  <span className={`absolute top-[2px] w-[22px] h-[22px] rounded-full bg-[#FFFDF8] transition-[left] ${hide ? 'left-[22px]' : 'left-[2px]'}`} />
                </span>
              </button>
            )}

            <div className="space-y-1.5">
              <label htmlFor="share-card-message" className="block text-sm font-semibold">
                Your message (you can change it)
              </label>
              <textarea
                id="share-card-message"
                rows={5}
                maxLength={SHARE_MESSAGE_MAX}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                className="w-full px-3 py-2 text-base sm:text-sm leading-relaxed rounded-[10px] bg-[var(--color-paper)] border border-[var(--color-line)] focus:outline-none focus:ring-2 focus:ring-[var(--color-ink)] resize-none"
              />
            </div>

            {onPhone ? (
              <>
                <Button
                  onClick={share}
                  disabled={!picture}
                  isLoading={isSharing}
                  icon={<Share className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />}
                  className="w-full !bg-[#B8472C] !text-[#FFFDF8]"
                >
                  Share
                </Button>
                <div className="grid grid-cols-2 gap-2">
                  {download('Save picture', 'secondary')}
                  <Button variant="secondary" onClick={() => copy('Message copied.')} className="!px-2">
                    Copy message
                  </Button>
                </div>
              </>
            ) : (
              <div className="flex flex-wrap gap-2">
                {download('Download picture', 'primary')}
                <Button
                  variant="secondary"
                  onClick={() => copy('Message copied. Now paste it in your post.')}
                  icon={<Copy className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />}
                >
                  Copy message
                </Button>
              </div>
            )}

            <p role="status" className={`min-h-5 text-sm font-medium flex items-start gap-1.5 ${status?.ok === false ? 'text-[#B8472C]' : 'text-[#2F6B4F]'}`}>
              {status?.ok && <Check className="w-4 h-4 mt-0.5 shrink-0" strokeWidth={2} aria-hidden="true" />}
              {status?.text}
            </p>

            {!onPhone && (
              <div className="text-sm">
                <p className="font-semibold pb-2">Then post it from your own account</p>
                <p className="py-1.5 border-t border-[var(--color-line)]">
                  {FILLS_MESSAGE.map(({ name, href }) => (
                    <a key={name} href={href(message)} target="_blank" rel="noopener noreferrer" className={`${linkClass} mr-4`}>
                      {name}
                    </a>
                  ))}
                  <span className="block text-[var(--color-muted)]">Opens with your message typed in. You add the picture.</span>
                </p>
                <p className="py-1.5 border-t border-[var(--color-line)]">
                  {PASTE_MESSAGE.map(({ name, href }) => (
                    <a
                      key={name}
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => void copy('Message copied. Now paste it in your post.')}
                      className={`${linkClass} mr-4`}
                    >
                      {name}
                    </a>
                  ))}
                  <span className="block text-[var(--color-muted)]">We copy your message. You paste it and add the picture.</span>
                </p>
                <p className="py-2.5 border-t border-[var(--color-line)] text-[var(--color-muted)]">Instagram is easiest from your phone.</p>
              </div>
            )}

            <p className="text-xs text-[var(--color-muted)]">Only you can see this until you share it.</p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ShareCardDialog;
