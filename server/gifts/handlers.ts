/**
 * Gift a Mood API.
 *
 *   POST   /api/gifts/suggest             verified sender → 3 books (draft kept server-side)
 *   POST   /api/gifts                     verified sender → create gift (10/day)
 *   GET    /api/gifts                     sender → gifts sent
 *   DELETE /api/gifts                     sender → revoke all + delete private data (account deletion)
 *   GET    /api/gifts/:giftId             anyone → public payload (rate-limited per IP)
 *   POST   /api/gifts/:giftId/:action     open | react | reply | report (anyone), claim | revoke (signed in)
 *
 * Order in every handler: App Check → auth → zod → moderation → rate limit → write.
 */
import { CreateGiftRequestSchema, GiftIdSchema, ReactRequestSchema, ReplyRequestSchema, ReportRequestSchema, SuggestRequestSchema } from '../../shared/gifts/schemas.ts';
import { GIFTS_PER_DAY, SuggestResponse } from '../../shared/gifts/config.ts';
import { moderateText } from '../../shared/gifts/safety.ts';
import { apiRoute, HttpError, HttpRequest, queryParam, readJsonBody } from '../http.ts';
import { clientIp, enforceAppCheck, rateLimit, requireUser, requireVerifiedUser } from '../security.ts';
import { getAdminFirestore } from '../firebaseAdmin.ts';
import { suggestGiftBooks } from './books.ts';
import { hasNoBooksYet } from '../core.ts';
import { trackEvent } from '../analytics/track.ts';
import {
  createGift,
  getAvailableGift,
  GIFT_NOT_FOUND,
  listSentGifts,
  purgeSenderData,
  recordClaim,
  recordOpen,
  recordReaction,
  recordReply,
  reportGift,
  revokeGift,
  saveDraft,
  toPublicGift,
} from './service.ts';

const DAY = 24 * 60 * 60;

function moderated(field: string, value: string | undefined): void {
  if (!value) return;
  const result = moderateText(value);
  if (!result.ok) throw new HttpError(422, result.message, 'moderation_rejected', { field });
}

function giftIdFrom(req: HttpRequest): string {
  const parsed = GiftIdSchema.safeParse(queryParam(req, 'giftId'));
  if (!parsed.success) throw GIFT_NOT_FOUND; // same 404 as a missing gift
  return parsed.data;
}

const firstName = (s: string | undefined | null) => {
  const word = (s || '').trim().split(/\s+/)[0] || '';
  const clean = word.replace(/[^\p{L}\p{M}'-]/gu, '').slice(0, 40);
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : '';
};

async function senderNameFor(uid: string, tokenName: string | undefined, typed: string | undefined): Promise<string> {
  const fromTyped = firstName(typed);
  if (fromTyped) return fromTyped;
  const fromToken = firstName(tokenName);
  if (fromToken) return fromToken;
  try {
    const store = await getAdminFirestore();
    const profile = store ? (await store.collection('users').doc(uid).get()).data() : undefined;
    const fromProfile = firstName(profile?.name);
    if (fromProfile) return fromProfile;
  } catch {}
  return 'A friend';
}

// ---------------------------------------------------------------------------

export const suggestGiftHandler = apiRoute({
  POST: async (req, res) => {
    await enforceAppCheck(req, { signedIn: true });
    const user = await requireVerifiedUser(req);
    const body = SuggestRequestSchema.parse(readJsonBody(req));
    await rateLimit({ key: `gift-suggest:${user.uid}`, limit: 40, windowSeconds: DAY });

    const { suggestions, signals } = await suggestGiftBooks({
      situation: body.situation,
      language: body.language,
      bookId: body.bookId,
    });
    if (suggestions.length === 0) {
      if (hasNoBooksYet()) {
        throw new HttpError(503, "There are no books to gift yet. We're building a new collection, so please check back soon.", 'no_books_yet');
      }
      throw new HttpError(503, "We couldn't find books right now. Please try again in a minute.", 'no_suggestions');
    }
    const draftId = await saveDraft({
      uid: user.uid,
      situation: body.situation,
      recipientName: body.recipientName,
      suggestions,
      comfort: signals.comfort,
      crisis: signals.crisis,
    });
    const payload: SuggestResponse = {
      draftId,
      suggestions,
      showSupport: signals.crisis,
      comfortMode: signals.comfort,
    };
    return res.status(200).json(payload);
  },
});

export const giftsCollectionHandler = apiRoute({
  POST: async (req, res) => {
    await enforceAppCheck(req, { signedIn: true });
    const user = await requireVerifiedUser(req);
    const body = CreateGiftRequestSchema.parse(readJsonBody(req));
    moderated('note', body.note);
    moderated('recipientName', body.recipientName);
    moderated('senderName', body.senderName);
    moderated('senderCity', body.senderCity);
    await rateLimit({
      key: `gift-create:${user.uid}`,
      limit: GIFTS_PER_DAY,
      windowSeconds: DAY,
      message: `You've sent ${GIFTS_PER_DAY} gifts today. You can send more tomorrow.`,
    });
    const gift = await createGift({
      uid: user.uid,
      draftId: body.draftId,
      bookIndex: body.bookIndex,
      moodTag: body.moodTag,
      note: body.note,
      recipientName: body.recipientName,
      senderDisplayName: await senderNameFor(user.uid, user.name, body.senderName),
      senderCity: body.senderCity || null,
    });
    await trackEvent({ uid: user.uid, type: 'gift_created' });
    return res.status(201).json({ giftId: gift.giftId, url: `/g/${gift.giftId}`, gift: toPublicGift(gift) });
  },

  GET: async (req, res) => {
    await enforceAppCheck(req, { signedIn: true });
    const user = await requireUser(req);
    await rateLimit({ key: `gift-list:${user.uid}`, limit: 240, windowSeconds: 3600 });
    return res.status(200).json({ gifts: await listSentGifts(user.uid) });
  },

  DELETE: async (req, res) => {
    const user = await requireUser(req);
    await rateLimit({ key: `gift-purge:${user.uid}`, limit: 5, windowSeconds: 3600 });
    const revoked = await purgeSenderData(user.uid);
    return res.status(200).json({ ok: true, revoked });
  },
});

export const publicGiftHandler = apiRoute({
  GET: async (req, res) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    await enforceAppCheck(req);
    await rateLimit({ key: `gift-get:${clientIp(req)}`, limit: 60, windowSeconds: 600 });
    const gift = await getAvailableGift(giftIdFrom(req));
    return res.status(200).json({ gift: toPublicGift(gift) });
  },
});

export const giftActionHandler = apiRoute({
  POST: async (req, res) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    await enforceAppCheck(req);
    const giftId = giftIdFrom(req);
    const action = queryParam(req, 'action');
    const ip = clientIp(req);

    switch (action) {
      case 'open': {
        await rateLimit({ key: `gift-open:${ip}`, limit: 30, windowSeconds: 600 });
        const first = await recordOpen(giftId);
        // The recipient is usually signed out: counted with no reader attached.
        if (first) await trackEvent({ uid: null, type: 'gift_opened' });
        return res.status(200).json({ ok: true, first });
      }
      case 'react': {
        const { reaction } = ReactRequestSchema.parse(readJsonBody(req));
        await rateLimit({ key: `gift-react:${ip}`, limit: 20, windowSeconds: 600 });
        await recordReaction(giftId, reaction);
        await trackEvent({ uid: null, type: 'gift_reacted' });
        return res.status(200).json({ ok: true });
      }
      case 'reply': {
        const { reply } = ReplyRequestSchema.parse(readJsonBody(req));
        moderated('reply', reply);
        await rateLimit({ key: `gift-reply:${ip}`, limit: 10, windowSeconds: 600 });
        await recordReply(giftId, reply);
        return res.status(200).json({ ok: true });
      }
      case 'report': {
        const { reason, details } = ReportRequestSchema.parse(readJsonBody(req));
        await rateLimit({ key: `gift-report:${ip}`, limit: 10, windowSeconds: 3600 });
        await reportGift(giftId, ip, reason, details);
        // Same answer either way, so reporters can't probe the threshold.
        return res.status(200).json({ ok: true });
      }
      case 'claim': {
        const user = await requireUser(req);
        await rateLimit({ key: `gift-claim:${user.uid}`, limit: 30, windowSeconds: 3600 });
        return res.status(200).json({ gift: await recordClaim(user.uid, giftId) });
      }
      case 'revoke': {
        const user = await requireUser(req);
        await rateLimit({ key: `gift-revoke:${user.uid}`, limit: 60, windowSeconds: 3600 });
        await revokeGift(user.uid, giftId);
        return res.status(200).json({ ok: true });
      }
      default:
        throw new HttpError(404, 'Not found.', 'not_found');
    }
  },
});
