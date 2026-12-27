import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ANSWER_MAX } from '../shared/feedback.ts';
import { FakeFirestore } from './testing/fakeFirestore.ts';

let db: FakeFirestore | null;
vi.mock('./firebaseAdmin.ts', () => ({ getAdminFirestore: async () => db }));

const { feedbackHandler } = await import('./feedback.ts');

async function send(body: unknown, method = 'POST') {
  const out = { status: 0, json: undefined as any };
  const res = {
    status: (code: number) => ((out.status = code), res),
    json: (b: unknown) => (out.json = b),
    send: () => undefined,
    setHeader: () => undefined,
  };
  await feedbackHandler({ method, body, headers: { 'x-forwarded-for': '203.0.113.7' } }, res);
  return out;
}
const saved = () => Object.values(db!.dump('feedback'));

beforeEach(() => {
  db = new FakeFirestore();
});

describe('POST /api/feedback', () => {
  it('saves the answers and the time, and nothing about the sender', async () => {
    expect(await send({ rating: 4, liked: '  The covers ', stuck: '', improve: 'ಕನ್ನಡ ಪುಸ್ತಕಗಳು' })).toMatchObject({ status: 201, json: { ok: true } });
    expect(saved()).toEqual([{ rating: 4, liked: 'The covers', stuck: '', improve: 'ಕನ್ನಡ ಪುಸ್ತಕಗಳು', at: expect.stringMatching(/^\d{4}-.*Z$/) }]);
  });

  it('needs only a rating', async () => {
    expect((await send({ rating: 5 })).status).toBe(201);
    expect(saved()[0]).toMatchObject({ rating: 5, liked: '', stuck: '', improve: '' });
  });

  it.each([
    ['no rating', { liked: 'All of it' }],
    ['a rating out of range', { rating: 6 }],
    ['an answer that is too long', { rating: 3, stuck: 'a'.repeat(ANSWER_MAX + 1) }],
    ['a field the form does not have', { rating: 3, email: 'someone@example.com' }],
  ])('refuses %s', async (_name, body) => {
    expect((await send(body)).status).toBe(400);
    expect(saved()).toEqual([]);
  });

  it('never says it was saved when there is no database', async () => {
    db = null;
    expect(await send({ rating: 5 })).toMatchObject({ status: 503, json: { code: 'feedback_unavailable' } });
  });

  it('allows 20 an hour from one address', async () => {
    for (let i = 0; i < 20; i++) expect((await send({ rating: 5 })).status).toBe(201);
    expect((await send({ rating: 5 })).status).toBe(429);
    expect(saved()).toHaveLength(20);
  });

  it('cannot be read here', async () => {
    expect((await send(undefined, 'GET')).status).toBe(405);
  });
});
