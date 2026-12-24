import React, { useEffect, useState } from 'react';
import { ArrowLeft, Check, CheckCheck, Copy, MessageCircle, Share2 } from 'lucide-react';
import { defaultShareMessage, MESSAGE_MAX, PublicGift, whatsappHref } from '../../shared/gifts/config.ts';
import { MiniEnvelope } from './Envelope';

interface ShareScreenProps {
  gift: PublicGift;
  url: string;
  onBack: () => void;
  onDone: () => void;
  onOpenGiftsSent?: () => void;
}

export const ShareScreen: React.FC<ShareScreenProps> = ({ gift, url, onBack, onDone, onOpenGiftsSent }) => {
  const [message, setMessage] = useState(() => defaultShareMessage(gift.recipientName));
  const [copied, setCopied] = useState(false);
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const href = whatsappHref(message, url);
  const host = (() => {
    try {
      return new URL(url).host;
    } catch {
      return 'readmood';
    }
  })();

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      // Fallback: select the field so the user can copy manually.
      (document.getElementById('gift-link') as HTMLInputElement | null)?.select();
    }
  };

  const share = async () => {
    try {
      await navigator.share({ title: `A book for ${gift.recipientName}`, text: message, url });
    } catch {
      // User cancelled or share failed: nothing to do.
    }
  };

  const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  return (
    <div className="space-y-6">
      <header className="flex items-start gap-3">
        <button type="button" onClick={onBack} aria-label="Back" className="tap w-11 h-11 -ml-2 rounded-full flex items-center justify-center hover:bg-black/5 cursor-pointer">
          <ArrowLeft className="w-5 h-5" strokeWidth={1.75} />
        </button>
        <div>
          <h1 className="f-serif text-[24px] font-bold leading-tight">Your gift is wrapped</h1>
          <p className="text-[14px] text-[var(--g-muted)] mt-0.5">Now send it to {gift.recipientName}</p>
        </div>
      </header>

      <div className="g-card p-4 flex items-center gap-4">
        <MiniEnvelope />
        <div className="min-w-0">
          <p className="text-[15px] font-semibold leading-snug">
            <span className="f-serif italic">{gift.book.title}</span>, with your note
          </p>
          <p className="text-[13px] text-[var(--g-muted)] mt-0.5">Sealed for {gift.recipientName}. They'll unwrap it in one tap.</p>
        </div>
      </div>

      <div className="space-y-2">
        <a href={href} target="_blank" rel="noopener noreferrer" className="g-btn g-btn-wa w-full">
          <MessageCircle className="w-5 h-5" strokeWidth={2} /> Send on WhatsApp
        </a>
        <p className="text-[13px] text-[var(--g-muted)] text-center">Opens WhatsApp with your message and the gift link ready</p>
      </div>

      <div className="space-y-1.5">
        <label htmlFor="share-message" className="text-[13px] font-semibold">
          Your message
        </label>
        <textarea
          id="share-message"
          className="g-field"
          rows={3}
          maxLength={MESSAGE_MAX}
          value={message}
          onChange={(e) => setMessage(e.target.value.slice(0, MESSAGE_MAX))}
        />
        <p className="text-[12px] text-[var(--g-muted)] text-right tabular-nums">
          {message.length}/{MESSAGE_MAX}
        </p>
      </div>

      <div className="space-y-1.5">
        <label htmlFor="gift-link" className="text-[13px] font-semibold">
          Gift link
        </label>
        <div className="flex gap-2">
          <input id="gift-link" readOnly value={url} className="g-field !py-2.5 font-mono !text-[13px] min-w-0" onFocus={(e) => e.currentTarget.select()} />
          <button type="button" onClick={copy} className="g-btn g-btn-ghost !min-h-[48px] !px-4 !text-[14px] shrink-0" aria-live="polite">
            {copied ? <Check className="w-4 h-4" strokeWidth={2} /> : <Copy className="w-4 h-4" strokeWidth={1.75} />}
            {copied ? 'Copied' : 'Copy'}
          </button>
          {canShare && (
            <button type="button" onClick={share} aria-label="Share" className="g-btn g-btn-ghost !min-h-[48px] !w-12 !px-0 shrink-0">
              <Share2 className="w-4 h-4" strokeWidth={1.75} />
            </button>
          )}
        </div>
      </div>

      <figure className="space-y-2">
        <figcaption className="text-[13px] font-semibold">How it looks in their chat</figcaption>
        <div className="rounded-[16px] p-4" style={{ background: '#E8DFD0' }}>
          <div className="ml-auto max-w-[300px] rounded-[12px] rounded-tr-[4px] p-1.5 shadow-sm" style={{ background: '#DCF4D0' }}>
            <div className="rounded-[8px] overflow-hidden bg-white/70">
              <img src={`/api/og/gift/${encodeURIComponent(gift.giftId)}`} alt="Link preview: a sealed envelope" className="w-full aspect-[1200/630] object-cover bg-[var(--g-env-back)]" loading="lazy" />
              <div className="px-2.5 py-2">
                <p className="text-[13px] font-semibold leading-snug">A book picked for you by {gift.senderName}</p>
                <p className="text-[12px] text-[#5E5A51]">Tap to unwrap your gift on ReadMood</p>
                <p className="text-[11px] text-[#8f897d] mt-0.5">{host}</p>
              </div>
            </div>
            <p className="text-[14px] px-1.5 pt-1.5 whitespace-pre-wrap break-words">
              {message.trim()} <span className="text-[#027EB5] break-all">{url}</span>
            </p>
            <p className="flex items-center justify-end gap-1 text-[11px] text-[#667781] px-1.5 pb-0.5">
              {now} <CheckCheck className="w-3.5 h-3.5 text-[#53BDEB]" strokeWidth={2} aria-label="Read" />
            </p>
          </div>
        </div>
      </figure>

      <p className="text-[12px] text-[var(--g-muted)] text-center">
        Works without the app · Link expires in 90 days · You can revoke it anytime from Gifts sent
      </p>

      <div className="flex gap-2">
        {onOpenGiftsSent && (
          <button type="button" className="g-btn g-btn-ghost flex-1" onClick={onOpenGiftsSent}>
            Gifts sent
          </button>
        )}
        <button type="button" className="g-btn g-btn-ink flex-1 !min-h-[48px]" onClick={onDone}>
          Done
        </button>
      </div>
    </div>
  );
};
