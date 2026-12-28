/**
 * Mood Memory — the fixed mood set.
 *
 * EDIT THIS FILE to change labels, emoji, scores or wording. Everything else
 * (UI rows, insights engine, API validation) reads from here.
 *
 * IMPORTANT: the mood `id`s are also hard-coded in firestore.rules
 * (function isMoodId). If you add, remove or rename an id, update the rules too.
 *
 * Scores use the circumplex model:
 *   valence: unpleasant -2 … pleasant +2
 *   energy:  low -2 … high +2
 */

export const MOOD_IDS = ['stressed', 'anxious', 'sad', 'tired', 'bored', 'calm', 'content', 'inspired'] as const;
export type MoodId = (typeof MOOD_IDS)[number];

export interface MoodDef {
  id: MoodId;
  label: string;
  emoji: string;
  valence: number;
  energy: number;
  /** Completes "when you're ___" in insight copy. */
  whenPhrase: string;
  /** Completes "has helped you ___ before" in recommendation copy. */
  helpPhrase: string;
  /** Gift a Mood: shown to the recipient as "Wrapped for ___". */
  giftPhrase: string;
}

export const MOODS: readonly MoodDef[] = [
  { id: 'stressed', label: 'Stressed', emoji: '😣', valence: -2, energy: 1, whenPhrase: 'stressed', helpPhrase: 'unwind', giftPhrase: 'a slower evening' },
  { id: 'anxious', label: 'Anxious', emoji: '😟', valence: -2, energy: 2, whenPhrase: 'anxious', helpPhrase: 'settle your mind', giftPhrase: 'a quieter mind' },
  { id: 'sad', label: 'Sad', emoji: '😔', valence: -2, energy: -1, whenPhrase: 'feeling low', helpPhrase: 'lift your spirits', giftPhrase: 'a gentle lift' },
  { id: 'tired', label: 'Tired', emoji: '🥱', valence: -1, energy: -2, whenPhrase: 'tired', helpPhrase: 'recharge', giftPhrase: 'an easy, cosy read' },
  { id: 'bored', label: 'Bored', emoji: '😐', valence: -1, energy: -1, whenPhrase: 'bored', helpPhrase: 'get absorbed', giftPhrase: 'a page-turning escape' },
  { id: 'calm', label: 'Calm', emoji: '😌', valence: 1, energy: -1, whenPhrase: 'calm', helpPhrase: 'enjoy a calm stretch', giftPhrase: 'a calm stretch' },
  { id: 'content', label: 'Content', emoji: '🙂', valence: 2, energy: 0, whenPhrase: 'content', helpPhrase: 'keep a good mood going', giftPhrase: 'a happy afternoon' },
  { id: 'inspired', label: 'Inspired', emoji: '🤩', valence: 2, energy: 2, whenPhrase: 'inspired', helpPhrase: 'stay inspired', giftPhrase: 'a spark of inspiration' },
];

const BY_ID = new Map<MoodId, MoodDef>(MOODS.map((m) => [m.id, m]));

export function isMoodId(value: unknown): value is MoodId {
  return typeof value === 'string' && BY_ID.has(value as MoodId);
}

export function getMood(id: MoodId): MoodDef {
  return BY_ID.get(id)!;
}

/** "Did this session help?" — worse / same / better. */
export const HELPED_VALUES = [-1, 0, 1] as const;
export type Helped = (typeof HELPED_VALUES)[number];

export function isHelped(value: unknown): value is Helped {
  return value === -1 || value === 0 || value === 1;
}

export type MoodSource = 'discover' | 'manual';

/**
 * The quick-mood chips on Discover, in display order, with the "before" mood
 * each one records. Chips that describe a positive state map to a positive mood.
 *
 * `search` is what goes in the search box and to the server. A feeling alone gets
 * books about that feeling ("Stressed and tired" found only The Bell Jar), so a
 * low mood also has to say what kind of book would help.
 */
export const DISCOVER_CHIPS: readonly { label: string; search?: string; mood: MoodId }[] = [
  { label: 'Sad, cheer me up', search: 'Sad, cheer me up with something warm and funny', mood: 'sad' },
  { label: 'Stressed and tired', search: 'Stressed and tired, I want something calm and comforting', mood: 'stressed' },
  { label: 'Bored, fast-paced', mood: 'bored' },
  { label: 'Romantic and cozy', search: 'Romantic and cozy, with a happy ending', mood: 'calm' },
  { label: 'Deep and philosophical', mood: 'calm' },
  { label: 'Happy and curious', mood: 'content' },
];

/** What a chip searches for. Any other text is returned as it is. */
export function chipSearch(label: string): string {
  return DISCOVER_CHIPS.find((c) => c.label === label)?.search ?? label;
}

/** Whether a search is exactly what one of the chips sends. */
export function isChipSearch(text: string): boolean {
  return DISCOVER_CHIPS.some((c) => chipSearch(c.label).toLowerCase() === text.trim().toLowerCase());
}

/** Chip label or search text (lower case) → "before" mood. */
export const DISCOVER_CHIP_MOODS: Record<string, MoodId> = Object.fromEntries(
  DISCOVER_CHIPS.flatMap((c) => [c.label, chipSearch(c.label)].map((text) => [text.toLowerCase(), c.mood]))
);

/** Free-text fallback, most specific first. Used for typed Discover queries. */
const TEXT_RULES: [RegExp, MoodId][] = [
  [/\b(anxious|anxiety|nervous|worried|panic\w*|on edge|restless)\b/, 'anxious'],
  [/\b(stress\w*|overwhelm\w*|burn ?out|frazzled|pressure)\b/, 'stressed'],
  [/\b(sad|down|low|gloomy|blue|cry|heartbr\w*|lonely|grie\w*|cheer me up)\b/, 'sad'],
  [/\b(tired|exhausted|sleepy|drained|worn out|bedtime)\b/, 'tired'],
  [/\b(bored|boring|fast[- ]paced|thrill\w*|page[- ]turner|gripping)\b/, 'bored'],
  [/\b(inspir\w*|motivat\w*|driven|ambitio\w*|excited)\b/, 'inspired'],
  [/\b(happy|joy\w*|cheerful|curious|content|good mood)\b/, 'content'],
  [/\b(calm|relax\w*|peace\w*|cozy|cosy|unwind|quiet|philosoph\w*|reflect\w*)\b/, 'calm'],
];

/** Maps a Discover query (chip or typed text) to a before-mood, or null if nothing matches. */
export function moodFromDiscoverQuery(text: string): MoodId | null {
  const lower = (text || '').trim().toLowerCase();
  if (!lower) return null;
  const chip = DISCOVER_CHIP_MOODS[lower];
  if (chip) return chip;
  for (const [re, mood] of TEXT_RULES) {
    if (re.test(lower)) return mood;
  }
  return null;
}
