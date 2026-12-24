/** Gift routes for the local Express server, mirroring the Vercel /api file layout. */
import type { HttpHandler } from '../http.ts';
import { giftActionHandler, giftsCollectionHandler, publicGiftHandler, suggestGiftHandler } from './handlers.ts';
import { giftOgImageHandler, giftPageHandler } from './preview.ts';

export const GIFT_ROUTES: { path: string; handler: HttpHandler }[] = [
  { path: '/api/gifts/suggest', handler: suggestGiftHandler },
  { path: '/api/gifts', handler: giftsCollectionHandler },
  { path: '/api/gifts/:giftId', handler: publicGiftHandler },
  { path: '/api/gifts/:giftId/:action', handler: giftActionHandler },
  { path: '/api/og/gift/:giftId', handler: giftOgImageHandler },
];

/** Served outside /api so links look like readmood.app/g/<id>. */
export const GIFT_PAGE_ROUTE = { path: '/g/:giftId', handler: giftPageHandler };
