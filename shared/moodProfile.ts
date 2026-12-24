/**
 * Turns free-text mood ("stressed and tired", "something fast-paced") into a
 * structured profile used for (a) scoring the local catalogue when the live API
 * is unavailable and (b) writing user-facing "why this matches you" copy.
 * Shared by the client and the API so the wording stays consistent.
 */

export type CatalogMood = 'calm' | 'motivated' | 'reflective' | 'funny' | 'emotional';
export type Energy = 'low' | 'medium' | 'high';
export type LengthPref = 'short' | 'any' | 'long';

export interface MoodProfile {
  /** Original text, trimmed. */
  text: string;
  /** Weight per catalogue mood; negative weights push books down. */
  moodWeights: Partial<Record<CatalogMood, number>>;
  energy: Energy;
  length: LengthPref;
  /** Words from the primary (most specific) mood to look for in themes, categories and summary. */
  keywords: string[];
  /** Words from secondary moods in the same request; they count for less. */
  secondaryKeywords: string[];
  /** Completes the sentence "…for when you ___." */
  need: string;
  /** True when at least one rule matched the text. */
  recognised: boolean;
}

interface MoodRule {
  test: RegExp;
  weights: Partial<Record<CatalogMood, number>>;
  energy?: Energy;
  length?: LengthPref;
  keywords: string[];
  need: string;
}

/**
 * Ordered from most to least specific. The first matching rule is the primary
 * mood (full weight, supplies the `need` phrase); later matches count half.
 * So "Romantic and cozy" is led by romance, with "cozy" softening it.
 */
const RULES: MoodRule[] = [
  {
    test: /\b(cry|tears?|tearjerker|weep|grie(f|ving)|heartbr\w*)\b/,
    weights: { emotional: 3, reflective: 1, funny: -1 },
    energy: 'low',
    keywords: ['loss', 'grief', 'love', 'family', 'tragedy', 'drama', 'dignity'],
    need: 'want a story that lets you feel it all',
  },
  {
    test: /\b(cheer|laugh|funny|humou?r|comedy|witty|silly|sad|gloomy|feeling blue)\b/,
    weights: { funny: 3, calm: 1, emotional: -2 },
    keywords: ['humor', 'humour', 'satire', 'wit', 'comedy', 'absurd', 'folly', 'friendship'],
    need: 'need cheering up',
  },
  {
    test: /\b(stress\w*|tired|exhausted|burn ?out|anxious|anxiety|overwhelm\w*|worn out|frazzled)\b/,
    weights: { calm: 3, funny: 1, emotional: -2 },
    energy: 'low',
    length: 'short',
    keywords: ['nature', 'peace', 'calm', 'spiritual', 'gentle', 'cozy', 'cosy', 'healing', 'mindful'],
    need: 'are stressed and tired',
  },
  {
    test: /\b(bored|fast|fast-paced|thrill\w*|exciting|excitement|adventure|page[- ]turner|gripping|action|suspense)\b/,
    weights: { motivated: 2, funny: 1, reflective: -1, calm: -1 },
    energy: 'high',
    length: 'short',
    keywords: ['adventure', 'action', 'suspense', 'thriller', 'mystery', 'quest', 'chase', 'war', 'rebellion'],
    need: 'want something fast-paced',
  },
  {
    test: /\b(romantic|romance|love story|swoon|in love)\b/,
    weights: { emotional: 3, calm: 1 },
    keywords: ['love', 'romance', 'relationship', 'longing', 'marriage', 'desire'],
    need: 'are in the mood for romance',
  },
  {
    test: /\b(deep|philosoph\w*|meaning|existential|reflect\w*|think\w*|contemplat\w*|spiritual|wisdom)\b/,
    weights: { reflective: 3, calm: 1 },
    keywords: ['philosophy', 'identity', 'tradition', 'spiritual', 'moral', 'existential', 'self', 'mythology', 'faith'],
    need: 'want something deep and philosophical',
  },
  {
    test: /\b(motivat\w*|inspir\w*|ambitio\w*|productive|courage|driven|determined)\b/,
    weights: { motivated: 3 },
    energy: 'high',
    keywords: ['resilience', 'courage', 'ambition', 'struggle', 'triumph', 'freedom', 'independence', 'reform'],
    need: 'want to feel inspired and driven',
  },
  {
    test: /\b(curious|wonder|learn\w*|history|science|discover\w*|fascinat\w*)\b/,
    weights: { reflective: 2, motivated: 1 },
    keywords: ['history', 'science', 'nature', 'discovery', 'culture', 'society', 'empire'],
    need: 'feel curious and want to learn something',
  },
  {
    test: /\b(lonely|alone|isolated|homesick)\b/,
    weights: { emotional: 1, calm: 1, funny: 1 },
    keywords: ['friendship', 'community', 'family', 'belonging', 'village', 'home'],
    need: 'could use some warm company',
  },
  {
    test: /\b(angry|furious|rage|frustrat\w*|fed up|irritat\w*)\b/,
    weights: { funny: 2, motivated: 1 },
    keywords: ['satire', 'injustice', 'corruption', 'bureaucracy', 'rebellion'],
    need: 'want to channel some frustration',
  },
  {
    test: /\b(calm|relax\w*|peace\w*|sleep|bedtime|cozy|cosy|soothing|quiet|slow|unwind)\b/,
    weights: { calm: 3, reflective: 1, emotional: -1 },
    energy: 'low',
    keywords: ['nature', 'peace', 'calm', 'spiritual', 'gentle', 'cozy', 'cosy', 'village'],
    need: 'want to slow down and unwind',
  },
  {
    test: /\b(happy|joy\w*|upbeat|cheerful)\b/,
    weights: { funny: 2, motivated: 1, emotional: -1 },
    keywords: ['humor', 'humour', 'friendship', 'adventure', 'wit'],
    need: 'are in a bright, happy mood',
  },
];

const SECONDARY_FACTOR = 0.5;

// Only words about the book's length, so "after a long week" doesn't ask for long books.
const SHORT_WORDS = /\b(short|quick|brief|light read|novella|one sitting|commute|bite[- ]sized)\b/;
const LONG_WORDS = /\b(long (read|book|novel)s?|epic|immersive|saga|chunky|sweeping|doorstopper)\b/;

export function buildMoodProfile(rawText: string): MoodProfile {
  const text = (rawText || '').trim();
  const lower = text.toLowerCase();
  const matched = RULES.filter((rule) => rule.test.test(lower));

  const moodWeights: Partial<Record<CatalogMood, number>> = {};
  let energy: Energy = 'medium';
  let length: LengthPref = 'any';

  matched.forEach((rule, index) => {
    const factor = index === 0 ? 1 : SECONDARY_FACTOR;
    for (const [mood, weight] of Object.entries(rule.weights) as [CatalogMood, number][]) {
      moodWeights[mood] = (moodWeights[mood] ?? 0) + weight * factor;
    }
    // Low energy wins over high if both appear ("tired but bored"): comfort first.
    if (rule.energy === 'low' || (rule.energy === 'high' && energy !== 'low')) energy = rule.energy;
    if (rule.length && length === 'any') length = rule.length;
  });

  if (SHORT_WORDS.test(lower)) length = 'short';
  else if (LONG_WORDS.test(lower)) length = 'long';

  const primary = matched[0];
  const keywords = primary ? [...primary.keywords] : [];
  const secondaryKeywords = [...new Set(matched.slice(1).flatMap((r) => r.keywords))].filter(
    (k) => !keywords.includes(k)
  );

  let need = primary?.need ?? '';
  if (!need) {
    const quoted = text.length > 60 ? `${text.slice(0, 57).trim()}…` : text;
    need = quoted ? `asked for “${quoted}”` : 'want a good read';
  }

  return { text, moodWeights, energy, length, keywords, secondaryKeywords, need, recognised: matched.length > 0 };
}

const MOOD_ADJECTIVES: Record<CatalogMood, [string, string]> = {
  calm: ['calm', 'gentle'],
  reflective: ['reflective', 'unhurried'],
  funny: ['witty', 'light-hearted'],
  emotional: ['moving', 'heartfelt'],
  motivated: ['spirited', 'energising'],
};

function withArticle(phrase: string): string {
  return /^[aeiou]/i.test(phrase) ? `An ${phrase}` : `A ${phrase}`;
}

/**
 * User-facing reason for a catalogue book, e.g.
 * "A reflective, unhurried read for when you want something deep and philosophical."
 */
export function buildBookReason(
  book: { mood?: string; pages?: number; fiction?: boolean },
  profile: MoodProfile
): string {
  const [first, second] = MOOD_ADJECTIVES[(book.mood as CatalogMood) || 'reflective'] ?? MOOD_ADJECTIVES.reflective;
  const pages = book.pages ?? 0;
  const lengthAdj = pages > 0 && pages <= 240 ? 'short' : pages >= 480 ? 'immersive' : '';
  const adjectives = lengthAdj ? [lengthAdj, first] : [first, second];
  return `${withArticle(`${adjectives.join(', ')} read`)} for when you ${profile.need}.`;
}

const TONE_ADJECTIVES: Record<string, string> = {
  light: 'light, easygoing',
  warm: 'warm, comforting',
  emotional: 'moving, heartfelt',
  intense: 'gripping, high-energy',
  dark: 'dark, absorbing',
  funny: 'funny, uplifting',
};

/** Server-side variant: the live pipeline knows the tone rather than a catalogue mood. */
export function buildToneReason(tone: string | undefined, moodText: string, category?: string): string {
  const adjectives = TONE_ADJECTIVES[tone || ''] || 'thoughtful, absorbing';
  const cleanCategory = (category || '').split('/')[0].trim().toLowerCase();
  const noun = cleanCategory && cleanCategory.length < 30 && !/general|literature & fiction/.test(cleanCategory)
    ? `${cleanCategory} pick`
    : 'read';
  return `${withArticle(`${adjectives} ${noun}`)} for when you ${buildMoodProfile(moodText).need}.`;
}
