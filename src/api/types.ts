import type { MoodId, Helped, MoodSource } from '../../shared/moodMemory/moods.ts';
import type { LanguageName } from '../../shared/languages.ts';
import type { SessionAttrs } from '../../shared/moodMemory/attributes.ts';

export type MoodType = 'calm' | 'motivated' | 'reflective' | 'funny' | 'emotional';

export type MatchStrength = 'Strong match' | 'Good match' | 'Worth a look';

/** 'Other': a catalogue language ReadMood has no filter for. */
export type BookLanguage = LanguageName | 'Other';

export type BookFormat = 'Print' | 'eBook' | 'Audiobook';

export type PlatformName =
  | 'Amazon.in'
  | 'Flipkart'
  | 'Google Play Books'
  | 'Kindle'
  | 'Audible'
  | 'Open Library';

export interface BookPrice {
  platform: PlatformName;
  format: BookFormat;
  price: number | null; // null represents "Check price"
  currency: string;
  /** When the price was last verified against the store. Empty when unknown. */
  lastChecked: string;
  url: string;
  /** True for hand-entered catalogue prices that are not fetched live from the store. */
  isEstimate?: boolean;
}

export interface Book {
  id: string;
  title: string;
  authors: string[];
  language: BookLanguage;
  categories: string[];
  fiction: boolean;
  pages: number;
  isbn: string;
  summary: string;
  themes: string[];
  prices: BookPrice[];
  previewUrl: string;
  mood: MoodType;
  whyRead?: string;
  whyItFitsYou?: string;
  whatYouMayLearn?: string;
  readingTimeHours?: number;
  coverBgColor: string;
  coverTextColor: string;
  coverAccentColor?: string;
  coverUrl?: string;
  rating?: number;
  ratingsCount?: number;
  infoLink?: string;
  /** Languages the book is available in (editions/translations), when known. */
  availableLanguages?: string[];
  /** True when `pages` is a placeholder rather than the real page count. */
  pagesEstimated?: boolean;
}

export interface BookRecommendation {
  book: Book;
  matchLabel: MatchStrength;
  /** True when Sarvam Prism measured the fit, so `matchLabel` reflects it. */
  fitChecked?: boolean;
  whyItFits: string[];
  twoLineOverview: string;
  reason?: string;
  /** `lang` of `reason` when it isn't English. */
  reasonLang?: string;
  /** Mood Memory line from the API, e.g. "Short Kannada fiction has helped you unwind before." */
  moodMemoryNote?: string;
  /** Taste profile line, e.g. "You finished Malgudi Days, by the same author." */
  aboutYou?: string;
}

export type ShelfType =
  | 'want_to_read'
  | 'currently_reading'
  | 'finished'
  | 'paused'
  | 'did_not_finish';

export interface ShelfItem {
  id: string;
  bookId: string;
  shelf: ShelfType;
  pagesRead: number;
  totalPages: number;
  minutesRead: number;
  rating?: number;
  notes?: string;
  startedAt?: string;
  completedAt?: string;
  /** Day from which the unfinished-book reminder may mention this book again, or 'never'. */
  remindFrom?: string;
  /** Page reached before the book was moved to Finished by hand, so moving it back restores it. */
  pagesBeforeFinished?: number | null;
  /** When the reader started, to the minute (`startedAt` is only a day). */
  startedTime?: string;
  /**
   * How a finished book was read. `read_earlier`: before ReadMood, so it is left out of
   * the goal and the page total. Missing on books finished before this was asked; they
   * still count.
   */
  finishedHow?: 'read_here' | 'read_earlier' | null;
  lastUpdated: string;
  /** ISO time of the last change; the newer copy wins when device data is merged. */
  updatedAt?: string;
  book?: Book;
  /** Gift a Mood: first name of the friend who gifted this book. */
  giftedBy?: string;
  giftId?: string;
}

export interface UserPreferences {
  shoppingRegion: string;
  pincode: string;
  bookLanguages: BookLanguage[];
  uiLanguage: string;
  theme: 'system' | 'light' | 'dark';
}

export interface DiscoveryPreferences {
  query: string;
  languages: BookLanguage[];
  fiction: 'either' | 'fiction' | 'nonfiction';
  mood: MoodType | 'any';
  length: 'any' | 'short' | 'medium' | 'immersive';
  readingLevel: 'accessible' | 'literary' | 'philosophical' | 'any';
  avoidTopics: string[];
}

export interface UserSession {
  uid: string;
  email: string | null;
  displayName: string | null;
  username?: string | null;
  bio?: string | null;
  emailVerified: boolean;
  photoURL?: string | null;
}

export interface UserProfile {
  name: string;
  username: string;
  bio: string;
  photoURL?: string | null;
  location?: string;
  primaryLanguage?: BookLanguage;
  favoriteGenre?: string;
  annualGoal?: number;
}

export interface ReaderCard {
  favoriteGenres: string[];
  readingTempo: string;
  activeLanguages: BookLanguage[];
  updatedAt?: string;
}

export interface ReadingSession {
  id: string;
  bookId: string;
  pagesRead: number;
  durationMinutes: number;
  date: string;
  notes?: string;
  createdAt: string;
  // ---- Mood Memory (all optional; every prompt is skippable)
  moodBefore?: MoodId;
  moodAfter?: MoodId;
  moodSource?: MoodSource;
  /** "Did this session help?" worse / same / better. */
  helped?: Helped;
  /** Book attributes snapshotted at write time so insights never need a join. */
  attrs?: SessionAttrs;
}

export interface ReadingPlan {
  year: string;
  booksGoal: number;
  pagesPerDayGoal: number;
  genres?: string[];
  plannedBookIds?: string[];
  notes?: string;
  updatedAt?: string;
}

export interface PageGoal {
  frequency: 'daily' | 'weekly';
  targetPages: number;
  startDate?: string;
  updatedAt?: string;
}

export interface SharePreferences {
  shareLibrary: boolean;
  shareMilestones: boolean;
  updatedAt?: string;
}
export interface SignUpProfile {
  name?: string;
  shoppingRegion?: string;
  bookLanguages: string[];
  fictionPreference: 'fiction' | 'nonfiction' | 'both';
  readingGoals: string[];
  favoriteGenres: string[];
  favoriteBooks: string[];
  topicsToAvoid: string[];
  onboardingDone: boolean;
}
