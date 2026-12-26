/**
 * Bookprint links that readers shared before the picture went straight into the post.
 * No new ones are made. The old ones work until their reader turns them off.
 *
 *   GET    /api/bookprints               reader → their own links
 *   DELETE /api/bookprints               reader → delete them all (account deletion)
 *   DELETE /api/bookprints/:id           reader → turn one link off (it is deleted)
 *   GET    /api/bookprints/:id           anyone → what the link's page shows
 *   GET    /api/bookprints/:id/picture   anyone → the picture
 *   POST   /api/bookprints/:id/report    anyone → the 3rd report hides it
 *   GET    /b/:id                        anyone → the app page, with the picture in its link preview
 *
 * On Vercel one function serves them all (api/bookprint-router.ts, ?route=…).
 */
import type { Firestore } from 'firebase-admin/firestore';
import { linkText, type BookprintKind, type BookprintLink } from '../shared/bookprint.ts';
import { GIFT_ID_PATTERN, REPORTS_TO_HIDE } from '../shared/gifts/config.ts';
import { getAdminFirestore } from './firebaseAdmin.ts';
import { requestOrigin, sendAppPage } from './gifts/preview.ts';
import { apiRoute, HttpError, queryParam, type HttpHandler, type HttpRequest } from './http.ts';
import { clientIp, enforceAppCheck, hashKey, rateLimit, requireUser } from './security.ts';

interface BookprintDoc {
  uid: string;
  kind: BookprintKind;
  title: string | null;
  createdAt: string;
  reportCount: number;
  hidden: boolean;
}

const NOT_FOUND = () => new HttpError(404, 'This Bookprint isn’t available anymore.', 'bookprint_not_found');

async function database(): Promise<Firestore> {
  const store = await getAdminFirestore();
  if (!store) throw new HttpError(503, 'Links aren’t available right now.', 'bookprints_unconfigured');
  return store;
}

// Pictures are in their own collection, so listing a reader's links doesn't load them.
const links = (store: Firestore) => store.collection('bookprints');
const pictures = (store: Firestore) => store.collection('bookprintPictures');

function idFrom(req: HttpRequest): string {
  const id = queryParam(req, 'id');
  if (!GIFT_ID_PATTERN.test(id)) throw NOT_FOUND();
  return id;
}

async function getVisible(id: string): Promise<BookprintDoc> {
  const doc = (await links(await database()).doc(id).get()).data() as BookprintDoc | undefined;
  if (!doc || doc.hidden) throw NOT_FOUND();
  return doc;
}

/** Deletes every link and picture of one reader. */
export async function purgeBookprints(store: Firestore, uid: string): Promise<number> {
  const mine = await links(store).where('uid', '==', uid).get();
  for (let i = 0; i < mine.docs.length; i += 200) {
    const batch = store.batch();
    for (const d of mine.docs.slice(i, i + 200)) {
      batch.delete(d.ref);
      batch.delete(pictures(store).doc(d.id));
    }
    await batch.commit();
  }
  return mine.docs.length;
}

const collection = apiRoute({
  GET: async (req, res) => {
    const user = await requireUser(req);
    await rateLimit({ key: `bookprint-list:${user.uid}`, limit: 240, windowSeconds: 3600 });
    const mine = await links(await database()).where('uid', '==', user.uid).limit(500).get();
    const list: BookprintLink[] = mine.docs
      .map((d) => {
        const { kind, title, createdAt } = d.data() as BookprintDoc;
        return { id: d.id, kind, title, createdAt };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return res.status(200).json({ links: list });
  },

  DELETE: async (req, res) => {
    const user = await requireUser(req);
    await rateLimit({ key: `bookprint-purge:${user.uid}`, limit: 5, windowSeconds: 3600 });
    return res.status(200).json({ ok: true, deleted: await purgeBookprints(await database(), user.uid) });
  },
});

const one = apiRoute({
  GET: async (req, res) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    await rateLimit({ key: `bookprint-get:${clientIp(req)}`, limit: 120, windowSeconds: 600, local: true });
    const { kind, title } = await getVisible(idFrom(req));
    return res.status(200).json({ kind, title });
  },

  DELETE: async (req, res) => {
    const user = await requireUser(req);
    await rateLimit({ key: `bookprint-off:${user.uid}`, limit: 120, windowSeconds: 3600 });
    const id = idFrom(req);
    const store = await database();
    const doc = (await links(store).doc(id).get()).data() as BookprintDoc | undefined;
    // Someone else's link gets the same answer as a missing one.
    if (!doc || doc.uid !== user.uid) throw NOT_FOUND();
    const batch = store.batch();
    batch.delete(links(store).doc(id));
    batch.delete(pictures(store).doc(id));
    await batch.commit();
    return res.status(200).json({ ok: true });
  },
});

// Short CDN cache, so a link that is turned off stops showing within minutes.
const PUBLIC_CACHE = 'public, max-age=0, s-maxage=300';

const picture = apiRoute({
  GET: async (req, res) => {
    await rateLimit({ key: `bookprint-picture:${clientIp(req)}`, limit: 300, windowSeconds: 600, local: true });
    const id = idFrom(req);
    await getVisible(id);
    const doc = (await pictures(await database()).doc(id).get()).data();
    if (!doc) throw NOT_FOUND();
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', PUBLIC_CACHE);
    return res.status(200).send(Buffer.from(doc.jpeg as Uint8Array));
  },
});

const report = apiRoute({
  POST: async (req, res) => {
    await enforceAppCheck(req);
    const ip = clientIp(req);
    await rateLimit({ key: `bookprint-report:${ip}`, limit: 10, windowSeconds: 3600 });
    const id = idFrom(req);
    const store = await database();
    const reportRef = store.collection('reports').doc(hashKey(`report:${ip}:${id}`));
    await store.runTransaction(async (tx) => {
      const ref = links(store).doc(id);
      const doc = (await tx.get(ref)).data() as BookprintDoc | undefined;
      const before = await tx.get(reportRef);
      if (!doc || doc.hidden) throw NOT_FOUND();
      if (before.exists) return;
      const reportCount = doc.reportCount + 1;
      const hidden = reportCount >= REPORTS_TO_HIDE;
      const createdAt = new Date().toISOString();
      tx.set(reportRef, { bookprintId: id, createdAt });
      tx.update(ref, { reportCount, hidden });
      if (hidden) tx.set(store.collection('adminNotifications').doc(), { type: 'bookprint_hidden_by_reports', bookprintId: id, reportCount, createdAt });
    });
    return res.status(200).json({ ok: true });
  },
});

const page = apiRoute({
  GET: async (req, res) => {
    await rateLimit({ key: `bookprint-page:${clientIp(req)}`, limit: 300, windowSeconds: 600, local: true });
    const id = queryParam(req, 'id');
    const origin = requestOrigin(req);
    const doc = GIFT_ID_PATTERN.test(id) ? await getVisible(id).catch(() => null) : null;
    const text = doc && linkText(doc.kind, doc.title);
    return sendAppPage(req, res, {
      status: doc ? 200 : 404,
      fallback: `/?b=${encodeURIComponent(id.slice(0, 64))}`,
      cache: PUBLIC_CACHE,
      meta: {
        title: text?.title ?? 'This Bookprint isn’t available anymore',
        description: text ? `${text.heading}. Find a book for your mood.` : 'Find a book for your mood on ReadMood',
        image: doc ? `${origin}/api/bookprints/${encodeURIComponent(id)}/picture` : `${origin}/og-image.png`,
        imageType: doc ? 'image/jpeg' : 'image/png',
        imageAlt: 'A Bookprint: a fingerprint made from a reader’s book',
        url: `${origin}/b/${encodeURIComponent(id.slice(0, 64))}`,
      },
    });
  },
});

export const BOOKPRINT_ROUTES: Record<string, { path: string; handler: HttpHandler }> = {
  collection: { path: '/api/bookprints', handler: collection },
  one: { path: '/api/bookprints/:id', handler: one },
  picture: { path: '/api/bookprints/:id/picture', handler: picture },
  report: { path: '/api/bookprints/:id/report', handler: report },
  page: { path: '/b/:id', handler: page },
};

export const bookprintRouter: HttpHandler = (req, res) => {
  const route = queryParam(req, 'route');
  if (!Object.hasOwn(BOOKPRINT_ROUTES, route)) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(404).json({ error: 'Not found.', code: 'not_found' });
  }
  return BOOKPRINT_ROUTES[route].handler(req, res);
};
