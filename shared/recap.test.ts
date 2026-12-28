import { describe, expect, it } from 'vitest';
import { clipSentences, readRecap, withoutRecap, withRecap } from './recap.ts';

const RECAP = { text: 'You read how Raju became a guide.', revisit: ['why he lied', 'the river; the temple'] };

describe('a recap in the session notes', () => {
  it('is read back as it was saved, and leaves the reader’s own note alone', () => {
    const notes = withRecap('Loved chapter 3.\n\nMore soon.', RECAP);
    expect(notes).toBe(
      'Loved chapter 3.\n\nMore soon.\n\nMy recap: You read how Raju became a guide.\nLook at again: why he lied; the river, the temple'
    );
    expect(readRecap(notes)).toEqual({ text: RECAP.text, revisit: ['why he lied', 'the river, the temple'] });
    expect(withoutRecap(notes)).toBe('Loved chapter 3.\n\nMore soon.');
  });

  it('keeps the language, and works without a note or anything to look at again', () => {
    const notes = withRecap(undefined, { text: 'तुम्ही वाचले.\nछान.', revisit: [], lang: 'mr' });
    expect(notes).toBe('My recap (mr): तुम्ही वाचले. छान.');
    expect(readRecap(notes)).toEqual({ text: 'तुम्ही वाचले. छान.', revisit: [], lang: 'mr' });
    expect(withoutRecap(notes)).toBe('');
  });

  it('replaces an earlier recap', () => {
    const notes = withRecap(withRecap('Mine.', RECAP), { text: 'New.', revisit: [] });
    expect(notes).toBe('Mine.\n\nMy recap: New.');
  });

  it('is not found in ordinary notes', () => {
    expect(readRecap(undefined)).toBeNull();
    expect(readRecap('This is my recap: good book')).toBeNull();
  });
});

describe('clipSentences', () => {
  it('cuts after a whole sentence, in Hindi too', () => {
    expect(clipSentences('One. Two. Three is long.', 12)).toBe('One. Two.');
    expect(clipSentences('एक था। दो लोग थे।', 10)).toBe('एक था।');
    expect(clipSentences('no end at all here', 6)).toBe('no end');
    expect(clipSentences('  short\n text ', 50)).toBe('short text');
  });
});
