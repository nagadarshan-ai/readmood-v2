/**
 * Bookprint links.
 *
 *   POST   /api/bookprints               verified reader → save the picture, get a link (20/day)
 *   GET    /api/bookprints               reader → their own links
 *   DELETE /api/bookprints               reader → delete them all (account deletion)
 *   DELETE /api/bookprints/:id           reader → turn one link off (it is deleted)
 *   GET    /api/bookprints/:id           anyone → what the link's page shows
 *   GET    /api/bookprints/:id/picture   anyone → the picture
 *   POST   /api/bookprints/:id/report    anyone → the 3rd report hides it
 *   GET    /b/:id                        anyone → the app page, with the picture in its link preview
 *
 * On Vercel one function serves them all (api/bookprint-router.ts, ?route=…).
 *
 * The browser draws the picture, because it already has the fonts for every language a
 * title can be in. The server takes only a 1200 × 630 JPEG, and stores nothing about
 * what the reader hid: the kind, the book's title and the picture are all it gets.
 */
import type { Firestore } from 'firebase-admin/firestore';
import { z } from 'zod';
import {
  BOOKPRINT_KINDS,
  BOOKPRINTS_PER_DAY,
  LINK_PICTURE,
  LINK_PICTURE_MAX_BYTES,
  linkText,
  type BookprintKind,
  type BookprintLink,
} from '../shared/bookprint.ts';
import { GIFT_ID_PATTERN, REPORTS_TO_HIDE } from '../shared/gifts/config.ts';
import { moderateText } from '../shared/gifts/safety.ts';
import { getAdminFirestore } from './firebaseAdmin.ts';
import { newId } from './gifts/service.ts';
import { requestOrigin, sendAppPage } from './gifts/preview.ts';
import { apiRoute, HttpError, queryParam, readJsonBody, type HttpHandler, type HttpRequest } from './http.ts';
import { clientIp, enforceAppCheck, hashKey, rateLimit, requireUser, requireVerifiedUser } from './security.ts';

const DAY = 24 * 60 * 60;

/** The picture is sent as base64 inside JSON. */
export const BOOKPRINT_BODY_BYTES = Math.ceil((LINK_PICTURE_MAX_BYTES * 4) / 3) + 4 * 1024;

interface BookprintDoc {
  uid: string;
  kind: BookprintKind;
  title: string | null;
  createdAt: string;
  reportCount: number;
  hidden: boolean;
}

const NOT_FOUND = () => new HttpError(404, 'This Bookprint isn’t available anymore.', 'bookprint_not_found');

const CreateSchema = z.object({
  kind: z.enum(BOOKPRINT_KINDS),
  title: z.string().trim().max(300).nullish(),
  picture: z.string().min(1).max(BOOKPRINT_BODY_BYTES).regex(/^[A-Za-z0-9+/]+={0,2}$/),
});

/** Width and height from a JPEG's own header; null for anything that isn't a JPEG. */
export function jpegSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8) return null;
  let at = 2;
  while (at + 9 <= bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    if (marker >= 0xc0 && marker <= 0xc2) return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
    const length = bytes.readUInt16BE(at + 2);
    if (length < 2) return null;
    at += 2 + length;
  }
  return null;
}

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
  POST: async (req, res) => {
    await enforceAppCheck(req, { signedIn: true });
    const user = await requireVerifiedUser(req);
    const body = CreateSchema.parse(readJsonBody(req));
    const picture = Buffer.from(body.picture, 'base64');
    const size = jpegSize(picture);
    if (picture.length > LINK_PICTURE_MAX_BYTES || size?.width !== LINK_PICTURE.width || size.height !== LINK_PICTURE.height) {
      throw new HttpError(415, 'That isn’t a Bookprint picture.', 'not_a_bookprint');
    }
    await rateLimit({
      key: `bookprint-create:${user.uid}`,
      limit: BOOKPRINTS_PER_DAY,
      windowSeconds: DAY,
      message: `You’ve made ${BOOKPRINTS_PER_DAY} links today. You can make more tomorrow.`,
    });

    const store = await database();
    const id = newId();
    // A real title can trip the word filter, so the link just goes without one.
    const title = body.title && moderateText(body.title).ok ? body.title : null;
    const doc: BookprintDoc = { uid: user.uid, kind: body.kind, title, createdAt: new Date().toISOString(), reportCount: 0, hidden: false };
    const batch = store.batch();
    batch.set(pictures(store).doc(id), { jpeg: picture });
    batch.set(links(store).doc(id), doc);
    await batch.commit();
    return res.status(201).json({ id });
  },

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
