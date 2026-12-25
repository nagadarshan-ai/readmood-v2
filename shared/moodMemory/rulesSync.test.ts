/**
 * firestore.rules hard-codes the allowed moods and attribute values. If they
 * drift from the TypeScript config, session saves would be rejected — so this
 * test fails first.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LANGUAGE_OPTIONS } from '../filters.ts';
import { MOOD_IDS } from './moods.ts';
import { GENRES, PAGE_BUCKETS, SESSION_LANGUAGES } from './attributes.ts';

const rules = readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8');

function listAfter(marker: RegExp): string[] {
  const m = rules.match(marker);
  if (!m) throw new Error(`Not found in firestore.rules: ${marker}`);
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}

describe('firestore.rules matches the Mood Memory config', () => {
  it('mood ids', () => {
    expect(listAfter(/function isMoodId\(v\) \{\s*return v in \[([^\]]+)\]/)).toEqual([...MOOD_IDS]);
  });
  it('languages', () => {
    expect(listAfter(/a\.language in \[([^\]]+)\]/)).toEqual([...SESSION_LANGUAGES]);
  });
  it('Discover language filter', () => {
    expect(listAfter(/'language', 'any'\) in \[([^\]]+)\]/)).toEqual(LANGUAGE_OPTIONS.map((o) => o.value));
  });
  it('page buckets', () => {
    expect(listAfter(/a\.pageBucket in \[([^\]]+)\]/)).toEqual([...PAGE_BUCKETS]);
  });
  it('genres', () => {
    expect(listAfter(/a\.genre in \[([^\]]+)\]/)).toEqual([...GENRES]);
  });
});
