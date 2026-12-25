/**
 * Gift a Mood — shared limits, types and helpers (client + API).
 */
import { LANGUAGE_NAMES, LanguageName } from '../languages.ts';
import { MOODS, MoodId, getMood, isMoodId } from '../moodMemory/moods.ts';

export const SITUATION_MAX = 300;
export const NOTE_MAX = 500;
export const MESSAGE_MAX = 300;
export const REPLY_MAX = 200;
export const NAME_MAX = 40;
export const CITY_MAX = 40;
export const GIFT_EXPIRY_DAYS = 90;
export const GIFTS_PER_DAY = 10;
export const REPORTS_TO_HIDE = 3;
/** Random IDs are base64url of 18 bytes → 24 chars. Anything shorter is rejected outright. */
export const GIFT_ID_PATTERN = /^[A-Za-z0-9_-]{22,64}$/;

export const REACTIONS = ['heart', 'smile', 'book'] as const;
export type Reaction = (typeof REACTIONS)[number];

export const GIFT_LANGUAGES = LANGUAGE_NAMES;
export type GiftLanguage = LanguageName;

/** Mood tags reuse the Mood Memory set; the recipient sees the gift phrase. */
export const GIFT_TAGS = MOODS.map((m) => ({ id: m.id, phrase: m.giftPhrase }));

export function giftTagPhrase(tag: unknown): string {
  return isMoodId(tag) ? getMood(tag).giftPhrase : 'a good read';
}

export interface GiftStoreLink {
  platform: string;
  url: string;
  price: number | null;
  currency: string;
}

/** The book as frozen into the gift at creation time (server-built, never client-supplied). */
export interface GiftBookSnapshot {
  id: string;
  title: string;
  authors: string[];
  coverUrl: string | null;
  language: string;
  pages: number | null;
  tone: string;
  synopsis: string;
  links: GiftStoreLink[];
  minPrice: number | null;
  /** For the typographic fallback cover. */
  coverBgColor: string;
  coverTextColor: string;
}

/** What GET /api/gifts/:id returns. Deliberately has no uid, email or situation. */
export interface PublicGift {
  giftId: string;
  senderName: string;
  senderCity: string | null;
  recipientName: string;
  moodTag: MoodId;
  moodPhrase: string;
  book: GiftBookSnapshot;
  reason: string;
  note: string;
  createdAt: string;
  opened: boolean;
  reaction: Reaction | null;
  replied: boolean;
}

export interface SuggestedBook {
  index: number;
  book: GiftBookSnapshot;
  reason: string;
}

export interface SuggestResponse {
  draftId: string;
  suggestions: SuggestedBook[];
  /** True when the situation suggests crisis: show the sender support info. */
  showSupport: boolean;
  comfortMode: boolean;
}

export interface SentGift {
  giftId: string;
  url: string;
  recipientName: string;
  moodTag: MoodId;
  book: Pick<GiftBookSnapshot, 'title' | 'coverUrl' | 'coverBgColor' | 'coverTextColor' | 'authors'>;
  createdAt: string;
  expiresAt: string;
  status: 'active' | 'revoked';
  hidden: boolean;
  expired: boolean;
  openedAt: string | null;
  reaction: Reaction | null;
  reply: string | null;
}

export function defaultShareMessage(name: string): string {
  const who = name.trim() || 'there';
  return `Hey ${who}, I picked a book for you on ReadMood. It's wrapped and waiting for you.`;
}

/** wa.me link: opens the app on phones and WhatsApp Web on desktop. */
export function whatsappHref(message: string, giftUrl: string): string {
  return `https://wa.me/?text=${encodeURIComponent(`${message.trim()} ${giftUrl}`.trim())}`;
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** "BENGALURU · 06 NOV 26" (city optional). */
export function postmarkText(city: string | null | undefined, iso: string): string {
  const d = new Date(iso);
  const date = Number.isNaN(d.getTime())
    ? ''
    : `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`;
  const place = (city || '').trim().toUpperCase() || 'READMOOD';
  return date ? `${place} · ${date}` : place;
}

/** Warm 2–3 sentence drafts. Takes no situation on purpose, so a draft can never reveal it. */
export function draftNotes(input: { recipientName?: string; bookTitle: string; moodTag: MoodId | null }): string[] {
  const name = (input.recipientName || '').trim();
  const hi = name ? `Hi ${name},` : 'Hi,';
  const title = input.bookTitle.trim();
  const phrase = giftTagPhrase(input.moodTag);
  return [
    `${hi} this one made me think of you. I hope ${title} brings you ${phrase}, whenever you feel like picking it up. No rush at all.`,
    `${hi} I came across ${title} and wanted you to have it. Read it slowly, skip around, or save it for later. I'm thinking of you.`,
    `${hi} a small gift from me. I picked ${title} hoping it feels like ${phrase}. Tell me what you think, if you like.`,
  ];
}
