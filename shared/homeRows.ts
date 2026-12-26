/**
 * Which personal rows a reader's home page shows, and what to search for to fill
 * them. Pure: the same history always plans the same rows.
 */
import { DEFAULT_FILTERS, DiscoverFilters } from './filters.ts';
import { isLanguageName } from './languages.ts';
import { computeMoodMemory, MoodInsight, MoodSessionInput, recommendationNote } from './moodMemory/insights.ts';
import { getMood } from './moodMemory/moods.ts';
import { TasteBook, TasteProfile } from './taste.ts';

export type RowId = 'finished' | 'helped' | 'different';

export interface RowPlan {
  id: RowId;
  title: string;
  subtitle: string;
  /** The search that fills the row, sent like any other mood search. */
  request: string;
  filters: DiscoverFilters;
}

/** "Something different" needs some history to differ from. */
const MIN_FINISHED_FOR_DIFFERENT = 3;
/** Share of one kind of book from which a reader "mostly" reads it. */
const MOSTLY = 0.6;

const languageFilter = (language?: string): DiscoverFilters['language'] => (isLanguageName(language) ? language : 'any');

function finishedRow(book: TasteBook): RowPlan {
  const title = book.title.slice(0, 120);
  const author = (book.authors[0] || '').slice(0, 80);
  return {
    id: 'finished',
    title: `Because you finished ${book.title}`,
    subtitle: 'Books with a similar feeling.',
    request: `Books with the same feeling and style as "${title}"${author ? ` by ${author}` : ''}, for a reader who just finished it and enjoyed it. Not that book itself. Each by a different author${author ? `, and at most one by ${author}` : ''}.`,
    filters: { ...DEFAULT_FILTERS, language: languageFilter(book.language) },
  };
}

function filtersFor({ kind, value }: MoodInsight): DiscoverFilters {
  const f: DiscoverFilters = { ...DEFAULT_FILTERS };
  const [bucket, language, fiction] = kind === 'combo' ? value.split('|') : [value, value, value];
  if (kind === 'combo' || kind === 'language') f.language = languageFilter(language);
  if ((kind === 'combo' || kind === 'length') && (bucket === 'short' || bucket === 'long')) f.length = bucket;
  if ((kind === 'combo' || kind === 'kind') && (fiction === 'fiction' || fiction === 'nonfiction')) f.kind = fiction;
  return f;
}

function helpedRow(insight: MoodInsight): RowPlan {
  const mood = getMood(insight.moodBefore);
  return {
    id: 'helped',
    title: `For when you feel ${mood.label.toLowerCase()}`,
    subtitle: recommendationNote(insight.moodBefore, insight.kind, insight.value),
    request: `Books to help me ${mood.helpPhrase} when I'm ${mood.whenPhrase}. What has helped me before: ${insight.subject}.`,
    filters: filtersFor(insight),
  };
}

function differentRow(finished: TasteBook[]): RowPlan {
  const share = finished.filter((b) => b.fiction !== false).length / finished.length;
  const toNonfiction = share >= 0.5;
  const mostly = share >= MOSTLY || share <= 1 - MOSTLY;
  const languages = finished.map((b) => b.language).filter(isLanguageName);
  const usual = languages.find((l) => languages.filter((x) => x === l).length > finished.length / 2);
  return {
    id: 'different',
    title: 'Something different',
    subtitle: mostly
      ? toNonfiction
        ? 'You mostly read fiction, so here is some nonfiction.'
        : 'You mostly read nonfiction, so here is some fiction.'
      : 'A change from what you usually read.',
    request: toNonfiction
      ? 'Engaging true stories, such as memoirs, nature writing and history, for a reader who usually reads fiction and wants a change.'
      : 'Absorbing novels that are easy to get into, for a reader who usually reads nonfiction and wants a change.',
    filters: { ...DEFAULT_FILTERS, language: languageFilter(usual), kind: toNonfiction ? 'nonfiction' : 'fiction' },
  };
}

/** The kind of book that has helped this reader most, over all their moods. */
export function bestInsight(sessions: MoodSessionInput[]): MoodInsight | undefined {
  return Object.values(computeMoodMemory(sessions).worksWhen)
    .flat()
    .filter((i) => i.avgLift > 0)
    .sort((a, b) => b.score - a.score || b.n - a.n || a.id.localeCompare(b.id))[0];
}

/** `profile.enjoyed` has the most recently finished book first. */
export function planRows(profile: TasteProfile, sessions: MoodSessionInput[]): RowPlan[] {
  const rows: RowPlan[] = [];
  if (profile.enjoyed[0]) rows.push(finishedRow(profile.enjoyed[0]));
  const insight = bestInsight(sessions);
  if (insight) rows.push(helpedRow(insight));
  if (profile.finished.length >= MIN_FINISHED_FOR_DIFFERENT) rows.push(differentRow(profile.finished));
  return rows;
}
