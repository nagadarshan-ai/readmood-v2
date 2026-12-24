import React, { useCallback, useEffect, useState } from 'react';
import { Bell, BookOpen, Check, Copy, Gift, Heart, MessageCircle, Smile, Undo2 } from 'lucide-react';
import { collection, doc, getDocs, limit as limitTo, orderBy, query, updateDoc } from 'firebase/firestore';
import './gift.css';
import { auth, db } from '../api/firebase';
import { defaultShareMessage, Reaction, SentGift, whatsappHref } from '../../shared/gifts/config.ts';
import { GiftApiError, giftUrl, listSentGifts, revokeGift } from '../api/gifts';
import { GiftCover } from './Envelope';

interface GiftNotification {
  id: string;
  type: 'opened' | 'thanked' | 'replied';
  giftId: string;
  recipientName: string;
  reaction?: Reaction;
  createdAt: string;
  read: boolean;
}

const REACTION_ICON: Record<Reaction, typeof Heart> = { heart: Heart, smile: Smile, book: BookOpen };
const REACTION_LABEL: Record<Reaction, string> = { heart: 'sent love', smile: 'sent a smile', book: "said they'll read it" };

function statusOf(g: SentGift): { label: string; tone: string } {
  if (g.status === 'revoked') return { label: 'Revoked', tone: 'text-[var(--g-muted)] bg-black/5' };
  if (g.hidden) return { label: 'Hidden after reports', tone: 'text-[var(--g-accent)] bg-[var(--g-accent)]/10' };
  if (g.expired) return { label: 'Expired', tone: 'text-[var(--g-muted)] bg-black/5' };
  if (g.openedAt) return { label: 'Opened', tone: 'text-[var(--g-green)] bg-[var(--g-green)]/10' };
  return { label: 'Sealed', tone: 'text-[var(--g-ink)] bg-[var(--g-env-back)]/60' };
}

async function loadNotifications(): Promise<GiftNotification[]> {
  const user = auth.currentUser;
  if (!user) return [];
  try {
    const snap = await getDocs(query(collection(db, 'users', user.uid, 'notifications'), orderBy('createdAt', 'desc'), limitTo(20)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<GiftNotification, 'id'>) }));
  } catch {
    return [];
  }
}

function notificationText(n: GiftNotification): string {
  if (n.type === 'opened') return `${n.recipientName} opened your gift.`;
  if (n.type === 'replied') return `${n.recipientName} replied to your gift.`;
  return `${n.recipientName} ${n.reaction ? REACTION_LABEL[n.reaction] : 'said thanks'}.`;
}

export const GiftsSentPage: React.FC<{ onSendGift: () => void }> = ({ onSendGift }) => {
  const [gifts, setGifts] = useState<SentGift[] | null>(null);
  const [error, setError] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<GiftNotification[]>([]);

  const refresh = useCallback(async () => {
    setError('');
    try {
      setGifts(await listSentGifts());
    } catch (err) {
      setGifts([]);
      setError(err instanceof GiftApiError ? err.message : 'Could not load your gifts.');
    }
  }, []);

  useEffect(() => {
    void refresh();
    loadNotifications().then((list) => {
      setNotifications(list.filter((n) => !n.read));
      const user = auth.currentUser;
      if (!user) return;
      // Seen now: mark read (rules allow changing only `read`).
      list
        .filter((n) => !n.read)
        .forEach((n) => updateDoc(doc(db, 'users', user.uid, 'notifications', n.id), { read: true }).catch(() => {}));
    });
  }, [refresh]);

  const copy = async (g: SentGift) => {
    try {
      await navigator.clipboard.writeText(giftUrl(g.url));
      setCopiedId(g.giftId);
      setTimeout(() => setCopiedId((id) => (id === g.giftId ? null : id)), 2000);
    } catch {}
  };

  const revoke = async (g: SentGift) => {
    if (!window.confirm(`Revoke the gift for ${g.recipientName}? The link will stop working for them. This can't be undone.`)) return;
    try {
      await revokeGift(g.giftId);
      setGifts((list) => list?.map((x) => (x.giftId === g.giftId ? { ...x, status: 'revoked' } : x)) ?? null);
    } catch (err) {
      setError(err instanceof GiftApiError ? err.message : 'Could not revoke this gift.');
    }
  };

  return (
    <div className="gift -mx-4 sm:mx-0 px-4 sm:px-6 py-6 rounded-none sm:rounded-[16px] space-y-6">
      <header className="flex items-center justify-between gap-3">
        <div>
          <h1 className="f-serif text-[28px] font-bold leading-tight">Gifts sent</h1>
          <p className="text-[14px] text-[var(--g-muted)]">See who opened their gift and said thanks.</p>
        </div>
        <button type="button" onClick={onSendGift} className="g-btn g-btn-ink !min-h-[48px] !px-4 !text-[14px] shrink-0">
          <Gift className="w-4 h-4" strokeWidth={1.75} /> Gift a mood
        </button>
      </header>

      {notifications.length > 0 && (
        <ul className="g-card p-3 space-y-1.5" aria-label="New activity">
          {notifications.slice(0, 5).map((n) => (
            <li key={n.id} className="flex items-center gap-2 text-[14px]">
              <Bell className="w-4 h-4 text-[var(--g-accent)] shrink-0" strokeWidth={1.75} />
              {notificationText(n)}
            </li>
          ))}
        </ul>
      )}

      {error && (
        <p className="text-[14px] text-[var(--g-accent)]" role="alert">
          {error}
        </p>
      )}

      {gifts === null ? (
        <p className="text-[14px] text-[var(--g-muted)]" role="status">
          Loading your gifts…
        </p>
      ) : gifts.length === 0 ? (
        <div className="g-card p-6 text-center space-y-3">
          <p className="f-serif text-[20px] font-bold">No gifts yet</p>
          <p className="text-[14px] text-[var(--g-muted)]">Pick a book for a friend, wrap it with a note and send it on WhatsApp.</p>
        </div>
      ) : (
        <ul className="space-y-3">
          {gifts.map((g) => {
            const status = statusOf(g);
            const active = g.status === 'active' && !g.hidden && !g.expired;
            const ReactionIcon = g.reaction ? REACTION_ICON[g.reaction] : null;
            return (
              <li key={g.giftId} className="g-card p-4 space-y-3">
                <div className="flex gap-3.5">
                  <GiftCover book={g.book} width={48} height={70} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-[15px] font-semibold">For {g.recipientName}</p>
                      <span className={`text-[12px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${status.tone}`}>{status.label}</span>
                    </div>
                    <p className="text-[13px] text-[var(--g-muted)] truncate">
                      <span className="f-serif italic">{g.book.title}</span> · {new Date(g.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
                    </p>
                    {ReactionIcon && g.reaction && (
                      <p className="flex items-center gap-1.5 text-[13px] text-[var(--g-green)] mt-1">
                        <ReactionIcon className="w-4 h-4" strokeWidth={1.75} /> {g.recipientName} {REACTION_LABEL[g.reaction]}
                      </p>
                    )}
                    {g.reply && <p className="text-[14px] mt-1.5 bg-[var(--g-paper)] rounded-[10px] px-3 py-2 break-words">“{g.reply}”</p>}
                  </div>
                </div>
                {active && (
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => copy(g)} className="g-btn g-btn-ghost !min-h-[44px] !px-3 !text-[13px]">
                      {copiedId === g.giftId ? <Check className="w-4 h-4" strokeWidth={2} /> : <Copy className="w-4 h-4" strokeWidth={1.75} />}
                      {copiedId === g.giftId ? 'Copied' : 'Copy link'}
                    </button>
                    <a
                      href={whatsappHref(defaultShareMessage(g.recipientName), giftUrl(g.url))}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="g-btn g-btn-ghost !min-h-[44px] !px-3 !text-[13px]"
                    >
                      <MessageCircle className="w-4 h-4" strokeWidth={1.75} /> Resend on WhatsApp
                    </a>
                    <button type="button" onClick={() => revoke(g)} className="g-btn g-btn-ghost !min-h-[44px] !px-3 !text-[13px] !text-[var(--g-accent)]">
                      <Undo2 className="w-4 h-4" strokeWidth={1.75} /> Revoke
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};

export default GiftsSentPage;
