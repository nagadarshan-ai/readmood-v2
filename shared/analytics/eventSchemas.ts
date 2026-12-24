/** zod schemas for event props (server-side validation). Strict: unknown keys are rejected. */
import { z } from 'zod';
import {
  CLIENT_EVENT_TYPES,
  EventType,
  LIFTS,
  MINUTE_BUCKETS,
  PAGE_BUCKETS,
  SEARCH_LANGUAGES,
  SEARCH_MOODS,
  SHELVES,
  SIGNUP_SOURCES,
} from './events.ts';

const searchContext = z.object({ mood: z.enum(SEARCH_MOODS), language: z.enum(SEARCH_LANGUAGES) }).strict();
const empty = z.object({}).strict();

export const EVENT_PROPS = {
  signup: z.object({ source: z.enum(SIGNUP_SOURCES) }).strict(),
  session_start: empty,
  mood_search: searchContext,
  results_shown: searchContext,
  fits_my_mood: searchContext,
  not_my_mood: searchContext,
  add_to_shelf: z.object({ shelf: z.enum(SHELVES) }).strict(),
  reading_session_logged: z.object({ minutes: z.enum(MINUTE_BUCKETS), pages: z.enum(PAGE_BUCKETS) }).strict(),
  mood_after_logged: z.object({ lift: z.enum(LIFTS) }).strict(),
  gift_created: empty,
  gift_opened: empty,
  gift_reacted: empty,
  signup_from_gift: empty,
  search_miss: searchContext,
  onboarding_completed: empty,
  account_deleted: empty,
} as const satisfies Record<EventType, z.ZodType>;

export type EventProps<T extends EventType> = z.infer<(typeof EVENT_PROPS)[T]>;

export const ClientEventSchema = z
  .object({
    type: z.enum(CLIENT_EVENT_TYPES),
    props: z.record(z.string(), z.string()).optional().default({}),
    /** search_miss only: the raw query, normalised and k-anonymised server-side, never stored in events. */
    query: z.string().max(200).optional(),
  })
  .strict();

/** Validates props for a type; throws ZodError for unknown keys or values. */
export function parseProps<T extends EventType>(type: T, props: unknown): EventProps<T> {
  return EVENT_PROPS[type].parse(props ?? {}) as EventProps<T>;
}
