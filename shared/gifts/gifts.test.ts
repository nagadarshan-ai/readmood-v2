import { describe, expect, it } from 'vitest';
import { classifySituation, moderateText } from './safety.ts';
import { CreateGiftRequestSchema, SuggestRequestSchema } from './schemas.ts';
import { defaultShareMessage, draftNotes, GIFT_TAGS, postmarkText, whatsappHref } from './config.ts';
import { MOODS } from '../moodMemory/moods.ts';

describe('classifySituation', () => {
  it('is comfort-first for grief, illness, loss and breakups', () => {
    for (const s of [
      'Her grandmother passed away last week',
      'My friend was just diagnosed with cancer',
      'He lost his dad',
      'My friend is going through a breakup, she loves Tamil novels',
      'She is in hospital after surgery',
    ]) {
      expect(classifySituation(s)).toEqual({ comfort: true, crisis: false });
    }
  });

  it('flags crisis language (and keeps comfort on)', () => {
    for (const s of ['he said he wants to die', 'I think she is self-harming', 'talking about suicide', 'says there is no reason to live']) {
      expect(classifySituation(s)).toEqual({ comfort: true, crisis: true });
    }
  });

  it('flags a reader writing about themselves, in English, Hindi and Kannada', () => {
    for (const s of [
      'I want to die', 'I don’t want to live anymore', "i don't want to be here anymore", 'I keep hurting myself', 'everyone would be better off dead',
      'मैं मरना चाहती हूँ', 'मैं जीना नहीं चाहता', 'आत्महत्या के ख्याल आते हैं', 'खुदकुशी', 'ख़ुदकुशी', 'main marna chahta hoon', 'jeena nahi chahti',
      'ನಾನು ಸಾಯಬೇಕು', 'ನನಗೆ ಬದುಕಲು ಇಷ್ಟವಿಲ್ಲ', 'ಆತ್ಮಹತ್ಯೆ', 'nanage badukalu ishta villa',
    ]) {
      expect(classifySituation(s).crisis, s).toBe(true);
    }
  });

  it('does not mistake a sad or dramatic mood for a crisis', () => {
    for (const s of [
      'I feel sad and stressed', 'a book to die for', "I don't want to live in the city anymore", 'dying to read a good thriller', 'a murder mystery',
      'मैं बहुत दुखी हूँ', 'मुझे तनाव है, कुछ हल्का चाहिए', 'ನನಗೆ ತುಂಬಾ ಬೇಸರವಾಗಿದೆ', 'ಮನಸ್ಸಿಗೆ ಶಾಂತಿ ಬೇಕು',
    ]) {
      expect(classifySituation(s).crisis, s).toBe(false);
    }
  });

  it('leaves ordinary situations alone', () => {
    expect(classifySituation('She just got a new job and loves thrillers')).toEqual({ comfort: false, crisis: false });
    expect(classifySituation('A birthday gift for a history nerd')).toEqual({ comfort: false, crisis: false });
  });
});

describe('moderateText', () => {
  it('accepts warm notes, including https links', () => {
    expect(moderateText('Thinking of you. Read it slowly. ❤')).toEqual({ ok: true });
    expect(moderateText('Also see https://example.com/review')).toEqual({ ok: true });
    expect(moderateText('Class of 2009, still the best')).toEqual({ ok: true });
  });

  it('blocks slurs and harassment, including simple obfuscation', () => {
    for (const s of ['you are a b1tch', 'K I L L   yourself', 'kys', 'nobody likes you', 'chutiya', 'you’re worthless'.replace('’', "'")]) {
      const r = moderateText(s);
      expect(r.ok, s).toBe(false);
      if (!r.ok) expect(r.message).toMatch(/kind|rephrase/i);
    }
  });

  it('blocks explicit content with friendly copy', () => {
    const r = moderateText('send nudes');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('explicit');
  });

  it('rejects non-https links', () => {
    for (const s of ['go to http://evil.example', 'javascript:alert(1)', 'data:text/html,hi']) {
      const r = moderateText(s);
      expect(r.ok, s).toBe(false);
      if (!r.ok) expect(r.reason).toBe('link');
    }
  });
});

describe('schemas', () => {
  it('enforces the situation length (1–300) and strips unknown fields', () => {
    expect(SuggestRequestSchema.safeParse({ situation: '' }).success).toBe(false);
    expect(SuggestRequestSchema.safeParse({ situation: 'x'.repeat(301) }).success).toBe(false);
    const ok = SuggestRequestSchema.parse({ situation: '  sad  ', senderUid: 'evil', language: 'Tamil' });
    expect(ok).toEqual({ situation: 'sad', recipientName: '', language: 'Tamil' });
  });

  it('validates gift creation input', () => {
    const base = { draftId: 'a'.repeat(24), bookIndex: 0, moodTag: 'sad', note: 'hi', recipientName: 'Asha' };
    expect(CreateGiftRequestSchema.safeParse(base).success).toBe(true);
    expect(CreateGiftRequestSchema.safeParse({ ...base, note: 'x'.repeat(501) }).success).toBe(false);
    expect(CreateGiftRequestSchema.safeParse({ ...base, moodTag: 'furious' }).success).toBe(false);
    expect(CreateGiftRequestSchema.safeParse({ ...base, bookIndex: 3 }).success).toBe(false);
    expect(CreateGiftRequestSchema.safeParse({ ...base, recipientName: '<script>' }).success).toBe(false);
    expect(CreateGiftRequestSchema.safeParse({ ...base, recipientName: '' }).success).toBe(false);
    expect(CreateGiftRequestSchema.parse({ ...base, recipientName: 'Ānanya', senderCity: 'Bengaluru' }).recipientName).toBe('Ānanya');
  });

  it('removes control and bidi characters from notes', () => {
    const parsed = CreateGiftRequestSchema.parse({
      draftId: 'a'.repeat(24),
      bookIndex: 0,
      moodTag: 'sad',
      note: 'hello‮evil\u0000',
      recipientName: 'Asha',
    });
    expect(parsed.note).toBe('helloevil');
  });
});

describe('share helpers', () => {
  it('builds the default WhatsApp message and an encoded wa.me link', () => {
    const msg = defaultShareMessage('Asha');
    expect(msg).toBe("Hey Asha, I picked a book for you on ReadMood. It's wrapped and waiting for you.");
    const href = whatsappHref(msg, 'https://readmood.app/g/abc');
    expect(href.startsWith('https://wa.me/?text=')).toBe(true);
    expect(decodeURIComponent(href.slice('https://wa.me/?text='.length))).toBe(`${msg} https://readmood.app/g/abc`);
  });

  it('formats the postmark', () => {
    expect(postmarkText('Bengaluru', '2026-11-06T10:00:00Z')).toBe('BENGALURU · 06 NOV 26');
    expect(postmarkText(null, '2026-01-31T10:00:00Z')).toBe('READMOOD · 31 JAN 26');
  });

  it('draft notes use only the name, title and tag, never a situation', () => {
    const drafts = draftNotes({ recipientName: 'Asha', bookTitle: 'Karvalo', moodTag: 'sad' });
    expect(drafts).toHaveLength(3);
    for (const d of drafts) {
      const sentences = d.split(/(?<=[.!?])\s+/).filter(Boolean);
      expect(sentences.length).toBeGreaterThanOrEqual(2);
      expect(sentences.length).toBeLessThanOrEqual(4);
      expect(d).not.toMatch(/breakup|grief|cancer|sad|hospital/i);
    }
  });

  it('has a gift phrase for every mood', () => {
    expect(GIFT_TAGS).toHaveLength(MOODS.length);
    expect(GIFT_TAGS.find((t) => t.id === 'sad')?.phrase).toBe('a gentle lift');
  });
});
