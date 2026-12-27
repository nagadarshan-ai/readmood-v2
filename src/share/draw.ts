/** Draws the card for a finished book, in the browser. */
import { cardColors, coverPath, hexColor, mainColor, opening, SIGNATURE, type CardColors, type CardDesign, type Rgb, type SharedBook } from '../../shared/shareBook.ts';

const PAPER = '#F6F1E7';
const SERIF = 'Fraunces, Georgia, serif';
const SANS = "'Instrument Sans', system-ui, sans-serif";

/** 4:5, the tallest shape all four sites show whole. */
export const CARD = { width: 1080, height: 1350 } as const;

type Ctx = CanvasRenderingContext2D;

// ------------------------------------------------------------------ Text

const RTL = /^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}]/u;

// ------------------------------------------------------------------ Text

interface TextStyle {
  size: number;
  /** Shrinks from `size` down to this to fit in `lines`. */
  minSize?: number;
  weight?: number;
  italic?: boolean;
  family?: string;
  color: string;
  lineHeight?: number;
  lines?: number;
  /** The text gets smaller, down to `minSize`, until it is no taller than this. */
  height?: number;
  center?: boolean;
}

const font = (s: TextStyle, size = s.size) => `${s.italic ? 'italic ' : ''}${s.weight ?? 400} ${size}px ${s.family ?? SANS}`;

/** Breaks a word too long for a line, keeping letters and their marks together. */
function breakWord(ctx: Ctx, word: string, width: number): string[] {
  const letters = Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(word), (s) => s.segment);
  const parts: string[] = [];
  let part = '';
  for (const letter of letters) {
    if (part && ctx.measureText(part + letter).width > width) {
      parts.push(part);
      part = '';
    }
    part += letter;
  }
  return [...parts, part];
}

function wrap(ctx: Ctx, text: string, width: number): { lines: string[]; broken: boolean } {
  const lines: string[] = [];
  let line = '';
  let broken = false;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const joined = line ? `${line} ${word}` : word;
    if (ctx.measureText(joined).width <= width) {
      line = joined;
      continue;
    }
    if (line) lines.push(line);
    line = word;
    if (ctx.measureText(word).width > width) {
      broken = true;
      const parts = breakWord(ctx, word, width);
      line = parts.pop()!;
      lines.push(...parts);
    }
  }
  if (line) lines.push(line);
  return { lines, broken };
}

/** Writes text in a box whose top is `y`, and gives the y below it. */
function write(ctx: Ctx, text: string, x: number, y: number, width: number, style: TextStyle): number {
  const max = style.lines ?? 1;
  let size = style.size;
  let fit: ReturnType<typeof wrap>;
  for (;;) {
    ctx.font = font(style, size);
    fit = wrap(ctx, text, width);
    const tall = fit.lines.length * size * (style.lineHeight ?? 1.1) > (style.height ?? Infinity);
    if ((fit.lines.length <= max && !fit.broken && !tall) || size <= (style.minSize ?? style.size)) break;
    size -= 2;
  }
  let { lines } = fit;
  if (lines.length > max) {
    lines = lines.slice(0, max);
    const letters = Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(lines[max - 1]), (s) => s.segment);
    while (letters.length > 1 && ctx.measureText(`${letters.join('').trimEnd()}…`).width > width) letters.pop();
    lines[max - 1] = `${letters.join('').replace(/[\s.,;:]+$/, '')}…`;
  }
  const rtl = RTL.test(text);
  const step = size * (style.lineHeight ?? 1.1);
  ctx.fillStyle = style.color;
  ctx.textBaseline = 'alphabetic';
  ctx.direction = rtl ? 'rtl' : 'ltr';
  ctx.textAlign = style.center ? 'center' : rtl ? 'right' : 'left';
  const at = style.center ? x + width / 2 : rtl ? x + width : x;
  lines.forEach((l, i) => ctx.fillText(l, at, y + step * i + step / 2 + size * 0.34));
  ctx.direction = 'ltr';
  ctx.textAlign = 'left';
  return y + step * lines.length;
}

// ------------------------------------------------------------------ The book

const css = (c: Rgb) => `rgb(${c.join(',')})`;

/** Covers keep their own shape, within what a book can be. */
function coverSize(image: ImageBitmap | null): { width: number; height: number } {
  const ratio = Math.min(1.7, Math.max(1.15, image ? image.height / image.width : 1.5));
  const height = Math.min(870, 640 * ratio);
  return { width: height / ratio, height };
}

/** For a book with no cover: its title and author on ReadMood's own plain one. */
function drawPlainCover(ctx: Ctx, book: SharedBook, width: number, height: number) {
  const color = book.coverTextColor || PAPER;
  const left = width * 0.13;
  const inner = width * 0.76;
  ctx.fillStyle = css(hexColor(book.coverBgColor));
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = 3;
  ctx.strokeRect(width * 0.085, width * 0.06, width * 0.85, height - width * 0.12);
  ctx.globalAlpha = 1;
  write(ctx, book.title, left, height * 0.16, inner, { size: width * 0.15, minSize: width * 0.08, weight: 600, family: SERIF, color, lines: 5, lineHeight: 1.12 });
  write(ctx, book.authors.join(', '), left, height - width * 0.24, inner, { size: width * 0.055, weight: 500, color, lines: 2, lineHeight: 1.25 });
}

function drawBook(ctx: Ctx, book: SharedBook, image: ImageBitmap | null, x: number, y: number, width: number, height: number) {
  const shape = (left: number, top: number, w: number, h: number) => {
    const path = new Path2D();
    path.roundRect(left, top, w, h, [4, 8, 8, 4]);
    return path;
  };
  ctx.save();
  ctx.translate(x, y);
  // The pages, a little wider and lower than the cover.
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.42)';
  ctx.shadowBlur = 64;
  ctx.shadowOffsetY = 34;
  ctx.fillStyle = '#EDE6D6';
  ctx.fill(shape(10, 14, width + 6, height - 4));
  ctx.restore();
  ctx.strokeStyle = 'rgba(90,75,50,.28)';
  ctx.lineWidth = 1;
  for (const i of [4, 8, 12]) {
    ctx.beginPath();
    ctx.moveTo(width + i, 18);
    ctx.lineTo(width + i, height + 6);
    ctx.stroke();
  }
  ctx.save();
  ctx.clip(shape(0, 0, width, height));
  if (image) {
    // Fill the box and cut what sticks out, as the app does.
    const scale = Math.max(width / image.width, height / image.height);
    const [w, h] = [image.width * scale, image.height * scale];
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
  } else {
    drawPlainCover(ctx, book, width, height);
  }
  const fold = ctx.createLinearGradient(0, 0, width * 0.08, 0);
  fold.addColorStop(0, 'rgba(255,255,255,.25)');
  fold.addColorStop(0.28, 'rgba(0,0,0,.28)');
  fold.addColorStop(0.55, 'rgba(255,255,255,.16)');
  fold.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = fold;
  ctx.fillRect(0, 0, width * 0.08, height);
  ctx.restore();
  ctx.restore();
}

/** "Tracked on ReadMood", with the logo: in the middle, or from `left`, or up to `right`. */
function drawFooter(ctx: Ctx, baseline: number, { ink, accent }: Pick<CardColors, 'ink' | 'accent'>, side: { left?: number; right?: number } = {}) {
  const parts = [
    { text: SIGNATURE.replace(/ReadMood$/, ''), font: font({ size: 31, weight: 500, color: ink }), color: ink },
    { text: 'Read', font: font({ size: 42, weight: 700, family: SERIF, color: ink }), color: ink },
    { text: 'Mood', font: font({ size: 42, italic: true, family: SERIF, color: ink }), color: accent },
  ];
  const widths = parts.map((p) => {
    ctx.font = p.font;
    return ctx.measureText(p.text).width;
  });
  const bookmark = 38;
  const total = widths.reduce((a, b) => a + b, bookmark + 4);
  let x = side.left ?? (side.right !== undefined ? side.right - total : (CARD.width - total) / 2);
  ctx.textBaseline = 'alphabetic';
  parts.forEach((p, i) => {
    if (i === 1) {
      ctx.save();
      ctx.translate(x + 4, baseline - 31);
      ctx.scale(1.25, 1.25);
      ctx.fillStyle = accent;
      ctx.fill(new Path2D('M0 0H20V26L10 19L0 26V0Z'));
      ctx.restore();
      x += bookmark;
    }
    ctx.font = p.font;
    ctx.fillStyle = p.color;
    ctx.fillText(p.text, x, baseline);
    x += widths[i];
  });
}

export function colorsFor(book: SharedBook, image: ImageBitmap | null): CardColors {
  // A paler shade of the plain cover, so the book stands out from the card.
  if (!image) return cardColors(hexColor(book.coverBgColor).map((c) => Math.round(c + (255 - c) * 0.7)) as Rgb);
  const small = Object.assign(document.createElement('canvas'), { width: 32, height: 48 });
  const ctx = small.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0, 32, 48);
  return cardColors(mainColor(ctx.getImageData(0, 0, 32, 48).data));
}

// ------------------------------------------------------------------

/** Null when the book has no cover we can use; the card then gets ReadMood's plain one. */
export async function loadCover(book: SharedBook): Promise<ImageBitmap | null> {
  const path = coverPath(book);
  if (!path) return null;
  try {
    const res = await fetch(path, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const image = await createImageBitmap(await res.blob());
    // Open Library answers a missing cover with a tiny blank picture.
    return image.width > 10 && image.height > 10 ? image : null;
  } catch {
    return null;
  }
}

/** The page's own fonts, which a canvas doesn't wait for. */
export async function loadFonts(): Promise<void> {
  const wanted = [`600 48px ${SERIF}`, `700 48px ${SERIF}`, `italic 400 48px ${SERIF}`, `400 36px ${SANS}`, `500 36px ${SANS}`, `600 36px ${SANS}`];
  const loading = Promise.all(wanted.map((f) => document.fonts.load(f))).catch(() => {});
  await Promise.race([loading, new Promise((r) => setTimeout(r, 4000))]);
}

export interface CardContent {
  design: CardDesign;
  book: SharedBook;
  earlier: boolean;
  name: string;
  thoughts: string;
  /** When it was finished; the library stamp has it. */
  date: string;
  cover: ImageBitmap | null;
  colors: CardColors;
}

type Draw = (ctx: Ctx, content: CardContent) => void;

/** Draws `paint` turned by a few degrees around its own middle. */
function tilted(ctx: Ctx, x: number, y: number, width: number, height: number, degrees: number, paint: () => void) {
  ctx.save();
  ctx.translate(x + width / 2, y + height / 2);
  ctx.rotate((degrees * Math.PI) / 180);
  ctx.translate(-width / 2, -height / 2);
  paint();
  ctx.restore();
}

const bigCover: Draw = (ctx, { book, earlier, name, cover, colors }) => {
  ctx.fillStyle = css(colors.band);
  ctx.fillRect(0, 880, CARD.width, CARD.height - 880);
  const size = coverSize(cover);
  drawBook(ctx, book, cover, (CARD.width - size.width) / 2, 946 - size.height, size.width, size.height);
  const words = { size: 68, minSize: 44, weight: 600, family: SERIF, color: colors.ink, center: true, lineHeight: 1.12 };
  const y = write(ctx, opening(earlier, name), 80, 1006, CARD.width - 160, words);
  write(ctx, book.title, 80, y, CARD.width - 160, { ...words, lines: 2 });
  drawFooter(ctx, 1300, colors);
};

const yourWords: Draw = (ctx, { book, earlier, name, thoughts, cover, colors }) => {
  const size = coverSize(cover);
  const scale = Math.min(690 / size.height, 480 / size.width);
  const [w, h] = [size.width * scale, size.height * scale];
  tilted(ctx, 1000 - w, 90 + (690 - h) / 2, w, h, 4, () => drawBook(ctx, book, cover, 0, 0, w, h));
  const text = { color: colors.ink, lineHeight: 1.1 };
  const width = 900 - w;
  let y = write(ctx, opening(earlier), 72, 230, width, { ...text, size: 38, weight: 600, lineHeight: 1.4 });
  y = write(ctx, book.title, 72, y, width, { ...text, size: 62, minSize: 36, weight: 700, family: SERIF, lines: 5 });
  write(ctx, book.authors.join(', '), 72, y + 16, width, { ...text, size: 32, lines: 3, lineHeight: 1.3 });
  const quote = thoughts.trim() ? `“${thoughts.trim().replace(/\s+/g, ' ')}”` : 'Loved a book lately? Tell me what to read next.';
  write(ctx, quote, 72, 862, CARD.width - 144, { ...text, size: 70, minSize: 38, weight: 500, italic: true, family: SERIF, lines: 8, height: 370, lineHeight: 1.16 });
  if (name.trim()) write(ctx, name.trim(), 72, 1266, 420, { ...text, size: 34, weight: 600 });
  drawFooter(ctx, 1300, colors, { right: 1008 });
};

const POCKET = { paper: '#E3C48F', fold: '#C7A469', line: '#A98852', ink: '#2B2418', accent: '#8E2412', stamp: '#B3261E' };

const libraryPocket: Draw = (ctx, { book, earlier, name, date, cover }) => {
  const size = coverSize(cover);
  const scale = Math.min(790 / size.height, 540 / size.width);
  const [w, h] = [size.width * scale, size.height * scale];
  tilted(ctx, (CARD.width - w) / 2, 860 - h, w, h, -2.5, () => drawBook(ctx, book, cover, 0, 0, w, h));
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.35)';
  ctx.shadowBlur = 36;
  ctx.shadowOffsetY = -12;
  ctx.fillStyle = POCKET.paper;
  ctx.fill(new Path2D('M90 760H330Q350 760 362 782Q400 842 540 842Q680 842 718 782Q730 760 750 760H990L1010 1290H70Z'));
  ctx.restore();
  ctx.strokeStyle = POCKET.fold;
  ctx.lineWidth = 3;
  ctx.stroke(new Path2D('M90 760L110 1290M990 760L970 1290'));
  const text = { color: POCKET.ink, lineHeight: 1.12 };
  let y = write(ctx, book.title, 150, 872, 780, { ...text, size: 58, minSize: 40, weight: 700, family: SERIF, lines: 2 });
  y = write(ctx, book.authors.join(', '), 150, y + 8, 780, { ...text, size: 31, minSize: 24, lineHeight: 1.35 });
  ctx.fillStyle = POCKET.line;
  ctx.fillRect(150, y + 18, 780, 3);
  if (name.trim()) write(ctx, `Read by ${name.trim()}`, 150, y + 36, 440, { ...text, size: 31, minSize: 24, weight: 600, lineHeight: 1.35 });
  drawFooter(ctx, 1252, POCKET, { left: 150 });
  // A book read long ago has no date worth stamping.
  const stamp = { width: 290, height: earlier ? 88 : 126 };
  tilted(ctx, 655, 1246 - stamp.height, stamp.width, stamp.height, -8, () => {
    ctx.globalAlpha = 0.88;
    ctx.strokeStyle = POCKET.stamp;
    ctx.lineWidth = 7;
    const edge = new Path2D();
    edge.roundRect(0, 0, stamp.width, stamp.height, 14);
    ctx.stroke(edge);
    write(ctx, 'I READ IT', 20, 18, stamp.width - 40, { size: 52, weight: 700, color: POCKET.stamp, center: true, lineHeight: 1 });
    if (!earlier) write(ctx, date, 20, 78, stamp.width - 40, { size: 29, weight: 700, color: POCKET.stamp, center: true, lineHeight: 1 });
  });
};

const DRAW: Record<CardDesign, Draw> = { cover: bigCover, words: yourWords, pocket: libraryPocket };

export function drawCard(canvas: HTMLCanvasElement, content: CardContent) {
  Object.assign(canvas, CARD);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser can’t draw the picture.');
  ctx.fillStyle = css(content.colors.ground);
  ctx.fillRect(0, 0, CARD.width, CARD.height);
  DRAW[content.design](ctx, content);
}

export const toPng = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be made.'))), 'image/png'));
