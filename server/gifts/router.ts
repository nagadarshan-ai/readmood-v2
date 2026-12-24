/**
 * One Vercel function for every Gift a Mood endpoint.
 *
 * The Hobby plan allows at most 12 Serverless Functions per deployment, so the
 * gift routes share a single function (api/gift-router.ts). vercel.json
 * rewrites keep the public URLs unchanged and pass the route name:
 *
 *   /api/gifts/suggest            → ?route=suggest
 *   /api/gifts                    → ?route=collection
 *   /api/gifts/:giftId            → ?route=public&giftId=…
 *   /api/gifts/:giftId/:action    → ?route=action&giftId=…&action=…
 *   /api/og/gift/:giftId          → ?route=og&giftId=…
 *   /g/:giftId                    → ?route=page&giftId=…
 *
 * The local Express server mounts the same handlers directly (server/gifts/routes.ts).
 */
import type { HttpHandler } from '../http.ts';
import { queryParam } from '../http.ts';
import { giftActionHandler, giftsCollectionHandler, publicGiftHandler, suggestGiftHandler } from './handlers.ts';
import { giftOgImageHandler, giftPageHandler } from './preview.ts';

export const GIFT_ROUTE_HANDLERS: Record<string, HttpHandler> = {
  suggest: suggestGiftHandler,
  collection: giftsCollectionHandler,
  public: publicGiftHandler,
  action: giftActionHandler,
  og: giftOgImageHandler,
  page: giftPageHandler,
};

export const giftRouter: HttpHandler = (req, res) => {
  const handler = GIFT_ROUTE_HANDLERS[queryParam(req, 'route')];
  if (!handler) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(404).json({ error: 'Not found.', code: 'not_found' });
  }
  return handler(req, res);
};
