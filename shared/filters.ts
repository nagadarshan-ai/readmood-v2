/**
 * Discover filters shared by the client, the API and the offline fallback so a
 * book is judged the same way everywhere.
 */

import { ACCOUNT_LANGUAGES, LANGUAGES, LanguageName, languageLabel } from './languages.ts';

export type FilterLanguage = 'any' | LanguageName;
export type FilterLength = 'any' | 'short' | 'medium' | 'long';
export type FilterKind = 'any' | 'fiction' | 'nonfiction';

export interface DiscoverFilters {
  language: FilterLanguage;
  length: FilterLength;
  kind: FilterKind;
}

export const DEFAULT_FILTERS: DiscoverFilters = { language: 'any', length: 'any', kind: 'any' };

export const LANGUAGE_OPTIONS: { value: FilterLanguage; label: string }[] = [
  { value: 'any', label: 'Any language' },
  ...LANGUAGES.map((l) => ({ value: l.name, label: languageLabel(l) })),
];

export const LENGTH_OPTIONS: { value: FilterLength; label: string; maxPages?: number; minPages?: number }[] = [
  { value: 'any', label: 'Any length' },
  { value: 'short', label: 'An evening or two (under 250 pages)', maxPages: 250 },
  { value: 'medium', label: 'A week or so (250–450 pages)', minPages: 251, maxPages: 450 },
  { value: 'long', label: 'Something to sink into (450+ pages)', minPages: 451 },
];

export const KIND_OPTIONS: { value: FilterKind; label: string }[] = [
  { value: 'any', label: 'Fiction or nonfiction' },
  { value: 'fiction', label: 'Fiction' },
  { value: 'nonfiction', label: 'Nonfiction' },
];

export function hasActiveFilters(f: DiscoverFilters): boolean {
  return f.language !== 'any' || f.length !== 'any' || f.kind !== 'any';
}

/** Coerces untrusted input (request bodies, storage) into valid filters. */
export function sanitizeFilters(input: unknown): DiscoverFilters {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
    allowed.includes(value as T) ? (value as T) : fallback;
  return {
    language: pick(raw.language, LANGUAGE_OPTIONS.map((o) => o.value), 'any'),
    length: pick(raw.length, LENGTH_OPTIONS.map((o) => o.value), 'any'),
    kind: pick(raw.kind, KIND_OPTIONS.map((o) => o.value), 'any'),
  };
}

const isAccountLanguage = (language: unknown) => language === 'any' || (ACCOUNT_LANGUAGES as readonly unknown[]).includes(language);

/** What the account can hold: a language the rules don't accept is saved as "any". */
export const forAccount = (f: DiscoverFilters): DiscoverFilters => (isAccountLanguage(f.language) ? f : { ...f, language: 'any' });

/** The account's filters, keeping a language that only this device holds. */
export function mergeAccountFilters(remote: unknown, local: unknown): DiscoverFilters {
  const [account, device] = [sanitizeFilters(remote), sanitizeFilters(local)];
  return account.language === 'any' && !isAccountLanguage(device.language) ? { ...account, language: device.language } : account;
}

/** Stable key for caches. */
export function filtersKey(f: DiscoverFilters): string {
  return hasActiveFilters(f) ? `${f.language}|${f.length}|${f.kind}` : '';
}

export interface FilterableBook {
  language?: string;
  availableLanguages?: string[];
  pages?: number;
  /** True when the page count is a placeholder, not real data. */
  pagesEstimated?: boolean;
  fiction?: boolean;
}

/**
 * Whether a book passes the filters. Unknown data (no page count) passes the
 * length filter rather than being dropped on a guess.
 */
export function matchesFilters(book: FilterableBook, f: DiscoverFilters): boolean {
  if (f.language !== 'any') {
    const languages = new Set([book.language, ...(book.availableLanguages || [])].filter(Boolean));
    if (!languages.has(f.language)) return false;
  }
  if (f.kind !== 'any' && typeof book.fiction === 'boolean') {
    if ((f.kind === 'fiction') !== book.fiction) return false;
  }
  if (f.length !== 'any' && book.pages && !book.pagesEstimated) {
    const range = LENGTH_OPTIONS.find((o) => o.value === f.length);
    if (range?.minPages && book.pages < range.minPages) return false;
    if (range?.maxPages && book.pages > range.maxPages) return false;
  }
  return true;
}

/** Plain-English constraints for the LLM prompt, e.g. "written in or translated into Hindi; nonfiction only". */
export function describeFiltersForPrompt(f: DiscoverFilters): string {
  const parts: string[] = [];
  if (f.language !== 'any') parts.push(`originally written in or widely available in ${f.language}`);
  if (f.kind !== 'any') parts.push(`${f.kind} only`);
  const range = LENGTH_OPTIONS.find((o) => o.value === f.length);
  if (range && f.length !== 'any') {
    parts.push(range.maxPages && range.minPages ? `between ${range.minPages} and ${range.maxPages} pages` : range.maxPages ? `under ${range.maxPages} pages` : `over ${range.minPages} pages`);
  }
  return parts.join('; ');
}
