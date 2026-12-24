/** Opens the Gift a Mood composer (App listens for this event). */
export const OPEN_GIFT_EVENT = 'readmood:gift-open';

export function openGiftComposer(bookId?: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_GIFT_EVENT, { detail: { bookId } }));
}
