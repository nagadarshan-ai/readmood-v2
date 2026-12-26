/**
 * Per-account device cache, the one-time device-data merge, and the save status.
 * Firebase is mocked: these are the pure rules that keep one account's data
 * away from another on a shared browser.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

class MemoryStorage {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.m.has(k) ? this.m.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, String(v));
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  clear() {
    this.m.clear();
  }
}
const local = new MemoryStorage();
const session = new MemoryStorage();
Object.assign(globalThis, {
  localStorage: local,
  sessionStorage: session,
  window: { localStorage: local, sessionStorage: session, dispatchEvent: () => true, addEventListener: () => {} },
  CustomEvent: class {
    constructor(public type: string, public init?: unknown) {}
  },
});

const fakeAuth: { currentUser: { uid: string; email?: string } | null } = { currentUser: null };
vi.mock('./firebase', () => ({ auth: fakeAuth, db: {} }));

const cache = await import('./readerCache');
const mig = await import('./migrateLegacy');
const sync = await import('./syncStatus');

beforeEach(() => {
  local.clear();
  session.clear();
  fakeAuth.currentUser = null;
});

describe('per-account cache keys', () => {
  it('scopes every key by uid, and uses a visitor scope when signed out', () => {
    cache.writeCache('shelves', [{ bookId: 'v' }]);
    expect(local.getItem('readmood:visitor:shelves')).toBe('[{"bookId":"v"}]');
    fakeAuth.currentUser = { uid: 'alice' };
    expect(cache.readCache('shelves', [])).toEqual([]); // never another scope's data
    cache.writeCache('shelves', [{ bookId: 'a' }]);
    expect(local.getItem('readmood:alice:shelves')).toBe('[{"bookId":"a"}]');
    fakeAuth.currentUser = { uid: 'bob' };
    expect(cache.readCache('shelves', [])).toEqual([]);
  });

  it('clearReaderCache removes one account (local + session) and keeps device settings', () => {
    local.setItem('readmood:alice:shelves', '[]');
    local.setItem('readmood:alice:plan:2026', '{}');
    session.setItem('readmood:alice:discoverSession', '{}');
    local.setItem('readmood:bob:shelves', '[]');
    local.setItem('readmood_first_touch', 'gift');
    cache.clearReaderCache('alice');
    expect(local.getItem('readmood:alice:shelves')).toBeNull();
    expect(local.getItem('readmood:alice:plan:2026')).toBeNull();
    expect(session.getItem('readmood:alice:discoverSession')).toBeNull();
    expect(local.getItem('readmood:bob:shelves')).toBe('[]');
    expect(local.getItem('readmood_first_touch')).toBe('gift');
  });

  it('clearOtherAccounts keeps only the signed-in account and the visitor scope', () => {
    local.setItem('readmood:alice:shelves', '[]');
    local.setItem('readmood:bob:sessions', '[]');
    local.setItem('readmood:visitor:shelves', '[]');
    local.setItem('readmood:device:lastUid', 'alice');
    cache.clearOtherAccounts('alice');
    expect(local.getItem('readmood:alice:shelves')).toBe('[]');
    expect(local.getItem('readmood:bob:sessions')).toBeNull();
    expect(local.getItem('readmood:visitor:shelves')).toBe('[]');
  });
});

// ---------------------------------------------------------------------------

const remote = (over: Partial<import('./migrateLegacy').Remote> = {}): import('./migrateLegacy').Remote => ({
  shelf: new Map(),
  sessions: new Map(),
  plans: new Map(),
  customBooks: new Set(),
  moodFeedback: new Map(),
  discover: null,
  username: null,
  defaultUsername: 'alice',
  ...over,
});
const empty = (): import('./migrateLegacy').DeviceData => ({
  shelves: [],
  sessions: [],
  plans: [],
  customBooks: [],
  moodFeedback: [],
  lastDiscover: null,
  filters: null,
  discovered: [],
  profileUsername: null,
});
const shelf = (bookId: string, extra: Record<string, unknown> = {}) => ({ id: `s-${bookId}`, bookId, shelf: 'want_to_read', pagesRead: 0, totalPages: 100, minutesRead: 0, lastUpdated: 'x', ...extra }) as any;
const sess = (id: string, extra: Record<string, unknown> = {}) => ({ id, bookId: 'b', pagesRead: 5, durationMinutes: 10, date: '2026-11-01', createdAt: '2026-11-01', ...extra }) as any;

describe('impossible numbers saved on the device before there were limits', () => {
  it('are left out of what is uploaded, so the rules accept it', () => {
    const local = { ...empty(), shelves: [shelf('b', { minutesRead: 7.6e26 })], sessions: [sess('bad', { durationMinutes: 7.6e26 }), sess('good')] };
    const writes = mig.planWrites('alice', local, remote());
    expect(writes.map((w) => w.data.minutesRead ?? w.data.durationMinutes)).toEqual([10, 0, 10]);
  });
});

describe('reading the old unscoped keys', () => {
  it('reads every legacy key and removes them all, including plan and search-cache families', () => {
    local.setItem('readmood_local_shelves_v2', JSON.stringify([shelf('b1')]));
    local.setItem('readmood_sessions', JSON.stringify([sess('s1')]));
    local.setItem('readmood_reading_plan_2026', JSON.stringify({ year: '2026', booksGoal: 20 }));
    local.setItem('readmood_custom_books_v1', JSON.stringify([{ id: 'custom-book-1', title: 'Mine' }]));
    local.setItem('readmood_mood_feedback_v1', JSON.stringify([{ bookId: 'b1', bookTitle: 'T', mood: 'calm', fits: true, timestamp: '2026-11-01' }]));
    local.setItem('readmood_last_discover_mood_v1', JSON.stringify({ mood: 'calm', at: '2026-11-01T00:00:00Z' }));
    local.setItem('readmood_discover_filters_v1', JSON.stringify({ language: 'Tamil' }));
    local.setItem('readmood_profile', JSON.stringify({ username: 'alice', photoURL: 'data:image/jpeg;base64,' + 'A'.repeat(1000) }));
    local.setItem('readmood_pipe_v3_calm__', '{}');
    local.setItem('readmood_theme', 'light');
    expect(mig.hasLegacyData()).toBe(true);
    const d = mig.readLegacy();
    expect(d.shelves).toHaveLength(1);
    expect(d.sessions).toHaveLength(1);
    expect(d.plans[0].booksGoal).toBe(20);
    expect(d.customBooks[0].id).toBe('custom-book-1');
    expect(d.moodFeedback[0].fits).toBe(true);
    expect(d.lastDiscover).toEqual({ mood: 'calm', at: '2026-11-01T00:00:00Z' });
    expect(d.filters).toEqual({ language: 'Tamil', length: 'any', kind: 'any' });
    expect(d.profileUsername).toBe('alice');
    mig.removeLegacy();
    expect(mig.hasLegacyData()).toBe(false);
    expect(local.getItem('readmood_pipe_v3_calm__')).toBeNull();
    expect(local.getItem('readmood_theme')).toBe('light');
  });
});

describe('whose legacy data is it?', () => {
  it('mine when the old profile names this account, or nothing contradicts it', () => {
    expect(mig.ownership({ ...empty(), profileUsername: 'alice', shelves: [shelf('b1')] }, remote())).toBe('mine');
    expect(mig.ownership({ ...empty(), shelves: [shelf('b1')] }, remote())).toBe('mine');
    expect(mig.ownership({ ...empty(), shelves: [shelf('b1'), shelf('b2')] }, remote({ shelf: new Map([['b1', shelf('b1')]]) }))).toBe('mine');
  });

  it('foreign when the old profile is another username', () => {
    expect(mig.ownership({ ...empty(), profileUsername: 'bob', shelves: [shelf('b1')] }, remote())).toBe('foreign');
  });

  it('foreign when the account and the device both have books and none overlap', () => {
    expect(mig.ownership({ ...empty(), shelves: [shelf('b9')] }, remote({ shelf: new Map([['b1', shelf('b1')]]) }))).toBe('foreign');
  });
});

describe('merge plan: no duplicates, newest wins', () => {
  it('adds missing shelf items; keeps the account copy unless the device copy is newer', () => {
    const r = remote({ shelf: new Map([['b1', shelf('b1', { updatedAt: '2026-11-05' })], ['b2', shelf('b2', { updatedAt: '2026-11-05' })]]) });
    const w = mig.planWrites('alice', { ...empty(), shelves: [shelf('b1'), shelf('b2', { updatedAt: '2026-11-09' }), shelf('b3')] }, r);
    expect(w.map((x) => x.path.join('/'))).toEqual(['users/alice/shelf/b2', 'users/alice/shelf/b3']);
  });

  it('adds missing sessions (rule-safe fields only) and fills in missing mood answers', () => {
    const r = remote({ sessions: new Map([['s1', sess('s1')]]) });
    const w = mig.planWrites('alice', { ...empty(), sessions: [sess('s1', { moodAfter: 'calm', helped: 1 }), sess('s2', { junk: 'x', moodBefore: 'furious' })] }, r);
    expect(w[0]).toEqual({ path: ['users', 'alice', 'sessions', 's1'], data: { moodAfter: 'calm', helped: 1 }, merge: true });
    expect(w[1].path.join('/')).toBe('users/alice/sessions/s2');
    expect(w[1].data).not.toHaveProperty('junk');
    expect(w[1].data).not.toHaveProperty('moodBefore');
  });

  it('plans, feedback and Discover mood: the newer timestamp wins; custom books and filters only when missing', () => {
    const r = remote({
      plans: new Map([['2026', { year: '2026', booksGoal: 10, pagesPerDayGoal: 5, genres: [], updatedAt: '2026-11-05' }]]),
      moodFeedback: new Map([['b1', { bookId: 'b1', bookTitle: 'T', mood: 'calm', fits: true, timestamp: '2026-11-05' }]]),
      customBooks: new Set(['c1']),
      discover: { filters: { language: 'any' }, lastMoodAt: '2026-11-05' },
    });
    const w = mig.planWrites(
      'alice',
      {
        ...empty(),
        plans: [{ year: '2026', booksGoal: 30, pagesPerDayGoal: 5, genres: [], updatedAt: '2026-11-09' }],
        moodFeedback: [
          { bookId: 'b1', bookTitle: 'T', mood: 'calm', fits: false, timestamp: '2026-11-01' },
          { bookId: 'gb/x y', bookTitle: 'U', mood: 'calm', fits: true, timestamp: '2026-11-01' },
        ],
        customBooks: [{ id: 'c1' } as any, { id: 'c2', title: 'New' } as any],
        filters: { language: 'Tamil', length: 'any', kind: 'any' },
        lastDiscover: { mood: 'tired', at: '2026-11-09' },
      },
      r
    );
    const paths = w.map((x) => x.path.join('/'));
    expect(paths).toContain('users/alice/plans/2026');
    expect(paths).not.toContain('users/alice/moodFeedback/b1'); // the account's answer is newer
    expect(paths).toContain(`users/alice/moodFeedback/${encodeURIComponent('gb/x y')}`);
    expect(paths).toContain('users/alice/customBooks/c2');
    expect(paths).not.toContain('users/alice/customBooks/c1');
    const discover = w.find((x) => x.path.join('/') === 'users/alice/settings/discover')!;
    expect(discover.data).toMatchObject({ lastMood: 'tired', lastMoodAt: '2026-11-09' });
    expect(discover.data).not.toHaveProperty('filters'); // the account already has filters
  });

  it('nothing to write when the account already has everything', () => {
    const r = remote({ shelf: new Map([['b1', shelf('b1')]]), sessions: new Map([['s1', sess('s1')]]) });
    expect(mig.planWrites('alice', { ...empty(), shelves: [shelf('b1')], sessions: [sess('s1')] }, r)).toEqual([]);
  });
});

describe('save status', () => {
  beforeEach(() => sync._resetSyncState());

  it('saving → saved, and a permanent error is shown (not silently dropped)', async () => {
    const seen: string[] = [];
    const off = sync.subscribeSyncState((s) => seen.push(s));
    await sync.persist('shelf', () => Promise.resolve());
    expect(seen).toContain('saving');
    expect(sync.getSyncState()).toBe('saved');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await sync.persist('shelf', () => Promise.reject(Object.assign(new Error('denied'), { code: 'permission-denied' })))).toBe(false);
    expect(sync.getSyncState()).toBe('error');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    off();
  });

  it('retries transient errors and shows "retrying" meanwhile', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const p = sync.persist('shelf', () => (++calls < 3 ? Promise.reject({ code: 'unavailable' }) : Promise.resolve()));
    await vi.advanceTimersByTimeAsync(0);
    expect(sync.getSyncState()).toBe('retrying');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await p).toBe(true);
    expect(calls).toBe(3);
    vi.useRealTimers();
  });

  it('isRetryable knows Firestore transient codes', () => {
    expect(sync.isRetryable({ code: 'unavailable' })).toBe(true);
    expect(sync.isRetryable({ code: 'firestore/deadline-exceeded' })).toBe(true);
    expect(sync.isRetryable({ code: 'permission-denied' })).toBe(false);
  });
});
