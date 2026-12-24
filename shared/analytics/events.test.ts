import { describe, expect, it } from 'vitest';
import { addDays, dayOf, isoWeek, liftFromHelped, minutesBucket, normalizeMissQuery, pagesBucket } from './events.ts';
import { ClientEventSchema, parseProps } from './eventSchemas.ts';
import { decideAdminGate, REAUTH_AFTER_MS } from '../admin/gate.ts';

describe('event props are enums only', () => {
  it('rejects free text and unknown keys', () => {
    expect(() => parseProps('mood_search', { mood: 'stressed', language: 'English', text: 'my boss yelled at me' })).toThrow();
    expect(() => parseProps('mood_search', { mood: 'I feel awful', language: 'English' })).toThrow();
    expect(() => parseProps('gift_created', { note: 'Thinking of you' })).toThrow();
    expect(() => parseProps('signup', { source: 'gift', email: 'a@b.co' })).toThrow();
    expect(parseProps('mood_after_logged', { lift: 'better' })).toEqual({ lift: 'better' });
  });

  it('the browser cannot send server-only events', () => {
    expect(ClientEventSchema.safeParse({ type: 'gift_created' }).success).toBe(false);
    expect(ClientEventSchema.safeParse({ type: 'signup_from_gift' }).success).toBe(false);
    expect(ClientEventSchema.safeParse({ type: 'session_start', uid: 'abc' }).success).toBe(false);
  });
});

describe('buckets', () => {
  it('maps minutes, pages and helped', () => {
    expect([0, 5, 30, 45, 200].map(minutesBucket)).toEqual(['0', '1-15', '16-30', '31-60', '60+']);
    expect([0, 10, 11, 60, 61].map(pagesBucket)).toEqual(['0', '1-10', '11-30', '31-60', '60+']);
    expect([1, 0, -1, 2].map(liftFromHelped)).toEqual(['better', 'same', 'worse', null]);
  });
});

describe('normalizeMissQuery', () => {
  it('lower-cases, strips punctuation and caps length', () => {
    expect(normalizeMissQuery('  Books like  THE Alchemist!! ')).toBe('books like the alchemist');
    expect(normalizeMissQuery('ಕನ್ನಡ ಕವನ')).toBe('ಕನ್ನಡ ಕವನ');
    expect(normalizeMissQuery('one two three four five six seven eight')).toBe('one two three four five six');
  });
  it('drops anything that looks personal', () => {
    expect(normalizeMissQuery('call me 9876543210')).toBeNull();
    expect(normalizeMissQuery('mail me at x@y.com')).toBeNull();
    expect(normalizeMissQuery('https://example.com')).toBeNull();
    expect(normalizeMissQuery('a')).toBeNull();
  });
});

describe('days', () => {
  it('uses India time for day boundaries', () => {
    expect(dayOf(new Date('2026-11-10T19:00:00Z'))).toBe('2026-11-11'); // 00:30 IST
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(isoWeek('2026-11-11')).toBe('2026-W46');
  });
});

describe('/admin gate (client decision)', () => {
  const now = Date.parse('2026-11-11T12:00:00Z');
  const fresh = new Date(now - 60_000).toUTCString();
  it('signed-out and non-admin users get the 404 page', () => {
    expect(decideAdminGate(null, now)).toBe('not_found');
    expect(decideAdminGate({ claims: {}, authTime: fresh }, now)).toBe('not_found');
    expect(decideAdminGate({ claims: { role: 'editor' }, authTime: fresh }, now)).toBe('not_found');
  });
  it('admins with an old sign-in must re-authenticate', () => {
    expect(decideAdminGate({ claims: { role: 'admin' }, authTime: new Date(now - REAUTH_AFTER_MS - 1000).toUTCString() }, now)).toBe('reauth');
    expect(decideAdminGate({ claims: { role: 'owner' }, authTime: fresh }, now)).toBe('check_server');
  });
});
