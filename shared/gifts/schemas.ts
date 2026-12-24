/**
 * zod schemas for every Gift a Mood request body. The API parses with these;
 * anything not listed is stripped.
 */
import { z } from 'zod';
import { MOOD_IDS } from '../moodMemory/moods.ts';
import {
  CITY_MAX,
  GIFT_ID_PATTERN,
  GIFT_LANGUAGES,
  NAME_MAX,
  NOTE_MAX,
  REACTIONS,
  REPLY_MAX,
  SITUATION_MAX,
} from './config.ts';

/** Collapse whitespace runs, strip control characters, trim. */
const clean = (s: string) =>
  s
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const text = (max: number) => z.string().transform(clean).pipe(z.string().max(max));
const requiredText = (min: number, max: number) => z.string().transform(clean).pipe(z.string().min(min).max(max));
/** First names / cities: one line, letters and simple punctuation. */
const shortName = (max: number) =>
  z
    .string()
    .transform((s) => clean(s).replace(/\s+/g, ' '))
    .pipe(z.string().max(max).regex(/^[\p{L}\p{M} .'-]*$/u, 'Use letters only.'));

export const GiftIdSchema = z.string().regex(GIFT_ID_PATTERN);

export const SuggestRequestSchema = z.object({
  situation: requiredText(1, SITUATION_MAX),
  recipientName: shortName(NAME_MAX).optional().default(''),
  language: z.enum(GIFT_LANGUAGES).optional(),
  /** Started from a book's detail page: include this book if it can be verified. */
  bookId: z.string().max(120).regex(/^[A-Za-z0-9_:.-]+$/).optional(),
});
export type SuggestRequest = z.infer<typeof SuggestRequestSchema>;

export const CreateGiftRequestSchema = z.object({
  draftId: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  bookIndex: z.number().int().min(0).max(2),
  moodTag: z.enum(MOOD_IDS),
  note: text(NOTE_MAX),
  recipientName: shortName(NAME_MAX).pipe(z.string().min(1, 'Add their first name.')),
  senderName: shortName(NAME_MAX).optional(),
  senderCity: shortName(CITY_MAX).optional(),
});
export type CreateGiftRequest = z.infer<typeof CreateGiftRequestSchema>;

export const ReactRequestSchema = z.object({ reaction: z.enum(REACTIONS) });
export const ReplyRequestSchema = z.object({ reply: requiredText(1, REPLY_MAX) });
export const ReportRequestSchema = z.object({
  reason: z.enum(['harassment', 'explicit', 'spam', 'other']).default('other'),
  details: text(300).optional(),
});

/** First human-readable zod issue, for friendly 400s. */
export function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return 'Invalid request.';
  const field = issue.path.join('.');
  if (issue.code === 'too_big') return `${field || 'Text'} is too long.`;
  if (issue.code === 'too_small') return issue.message.startsWith('Add') ? issue.message : `${field || 'Text'} is required.`;
  return field ? `${field}: ${issue.message}` : issue.message;
}
