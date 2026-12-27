/** The short feedback form at /feedback: what it asks, and what the API accepts. */
import { z } from 'zod';

/** Best first, as the form shows them. */
export const RATINGS = [
  { value: 5, label: 'Loved it' },
  { value: 4, label: 'Good' },
  { value: 3, label: 'Okay' },
  { value: 2, label: 'Not great' },
  { value: 1, label: 'Poor' },
] as const;

export const ratingLabel = (value: number) => RATINGS.find((r) => r.value === value)?.label ?? String(value);

/** Longest answer to one question, in characters. */
export const ANSWER_MAX = 1000;

/** The written questions. All of them are optional. */
export const QUESTIONS = [
  { id: 'liked', label: 'What did you like most?' },
  { id: 'stuck', label: 'Where did you get stuck or confused?' },
  { id: 'improve', label: 'What one thing should I improve?' },
] as const;

export type QuestionId = (typeof QUESTIONS)[number]['id'];

const answer = z.string().trim().max(ANSWER_MAX).default('');

export const FeedbackSchema = z
  .object({ rating: z.number().int().min(1).max(5), liked: answer, stuck: answer, improve: answer })
  .strict();

export type Feedback = z.infer<typeof FeedbackSchema>;

/** One saved answer. `at` is an ISO time. */
export interface FeedbackEntry extends Feedback {
  id: string;
  at: string;
}
