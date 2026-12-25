import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getLanguage, languageAskedFor, languageFromCode, LANGUAGES } from './languages.ts';

/** config/languages.yaml, read by its fixed layout (the app has no YAML parser). */
const yaml = readFileSync(resolve(__dirname, '../config/languages.yaml'), 'utf8').split(/^languages:$/m)[1];
const registry = yaml.split(/^ {2}(?=[a-z]{3}:$)/m).slice(1).map((block) => {
  const field = (name: string) => new RegExp(`^ {4}${name}: (.+)$`, 'm').exec(block)![1];
  return { name: field('name'), nativeName: field('native_name'), code: field('bcp47').split('-')[0], sourceCodes: field('source_codes').slice(1, -1).split(', ').sort() };
});

describe('languages', () => {
  it('matches config/languages.yaml', () => {
    const app = LANGUAGES.map(({ name, nativeName, code, sourceCodes }) => ({ name, nativeName, code, sourceCodes: [...sourceCodes].sort() }));
    const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
    expect(app.sort(byName)).toEqual(registry.sort(byName));
    expect(app).toHaveLength(23);
  });

  it('reads catalogue codes, and does not call an unknown language English', () => {
    expect(['kan', 'kn', 'kn-IN', 'EN', 'ori'].map(languageFromCode)).toEqual(['Kannada', 'Kannada', 'Kannada', 'English', 'Odia']);
    expect(languageFromCode('fre')).toBe('Other');
    expect(getLanguage('Odia')?.sarvamCode).toBe('od-IN');
  });

  it.each([
    ['a Tamil novel for a rainy day', 'Tamil'],
    ['मुझे शांत करने वाली किताब चाहिए', 'Hindi'],
    ['ನನಗೆ ಶಾಂತಿ ಬೇಕು', 'Kannada'],
    ['मला मराठी पुस्तक हवे', 'Marathi'],
    ['something calm', undefined],
    ['books that mix Hindi and Urdu', undefined],
    ['translated from Bengali into English', undefined],
  ])('"%s" asks for %s', (request, language) => expect(languageAskedFor(request)).toBe(language));
});
