/** The browser side of getting a picture into someone's post. */
import type { Platform } from '../../shared/shareBook.ts';

export const PASTE_KEYS = /Mac/i.test(navigator.platform) ? '⌘ V' : 'Ctrl + V';

/** Phones and tablets whose share menu takes pictures. */
export function sharesPictures(file: File): boolean {
  return window.matchMedia('(pointer: coarse)').matches && Boolean(navigator.canShare?.({ files: [file] }));
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export async function copyPicture(png: Blob): Promise<boolean> {
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    return true;
  } catch {
    return false;
  }
}

/** Long enough to read one line. */
const PASTE_STEP_MS = 3000;

/** The new window says how to add the picture, because the reader won't see our own page behind it. */
export function showPasteStep(win: Window, platform: Platform, picture: string): Promise<void> {
  const { document: page } = win;
  const add = <K extends keyof HTMLElementTagNameMap>(tag: K, style: Partial<CSSStyleDeclaration>, props: Partial<HTMLElementTagNameMap[K]>) => {
    const el = Object.assign(page.createElement(tag), props);
    Object.assign(el.style, style);
    page.body.append(el);
  };
  page.title = `Opening ${platform}…`;
  Object.assign(page.body.style, { margin: '0', padding: '6vh 24px 24px', background: '#F6F1E7', color: '#1B1A17', font: "20px/1.5 'Instrument Sans', system-ui, sans-serif", textAlign: 'center' });
  add('img', { height: '58vh', maxWidth: '100%', objectFit: 'contain', borderRadius: '10px' }, { src: picture, alt: 'Your card' });
  add('h1', { margin: '28px 0 6px', font: '700 38px/1.15 Fraunces, Georgia, serif' }, { textContent: `Press ${PASTE_KEYS} in your post` });
  add('p', { margin: '0' }, { textContent: `Your picture is copied. Pasting adds it to your post. Opening ${platform}…` });
  return new Promise((resolve) => setTimeout(resolve, PASTE_STEP_MS));
}
