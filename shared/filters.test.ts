import { describe, expect, it } from 'vitest';
import { DEFAULT_FILTERS, DiscoverFilters, forAccount, mergeAccountFilters } from './filters.ts';

const withLanguage = (language: DiscoverFilters['language']): DiscoverFilters => ({ ...DEFAULT_FILTERS, language, length: 'short' });

describe('filters saved to the account', () => {
  it('saves only languages firestore.rules accepts', () => {
    expect(forAccount(withLanguage('Kannada'))).toEqual(withLanguage('Kannada'));
    expect(forAccount(withLanguage('Telugu'))).toEqual(withLanguage('any'));
  });

  it('keeps a language only this device holds; otherwise the account wins', () => {
    expect(mergeAccountFilters(withLanguage('any'), withLanguage('Telugu'))).toEqual(withLanguage('Telugu'));
    expect(mergeAccountFilters(withLanguage('Hindi'), withLanguage('Telugu'))).toEqual(withLanguage('Hindi'));
    expect(mergeAccountFilters(withLanguage('any'), withLanguage('Hindi'))).toEqual(withLanguage('any'));
    expect(mergeAccountFilters(withLanguage('Hindi'), null)).toEqual(withLanguage('Hindi'));
  });
});
