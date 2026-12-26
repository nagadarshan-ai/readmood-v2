/** Draws a Bookprint as a picture, in the browser. */
import { getMood, type MoodId } from '../../shared/moodMemory/moods.ts';
import { formatCount } from '../../shared/format.ts';
import {
  coverPath,
  LINK_PICTURE,
  LINK_PICTURE_MAX_BYTES,
  printShape,
  readingTime,
  ridges,
  SITE_HOST,
  type Bookprint,
  type BookprintBook,
  type BookprintKind,
  type PrintShape,
} from '../../shared/bookprint.ts';

const INK = '#1B1A17';
const PAPER = '#F6F1E7';
const SERIF = "Fraunces, Georgia, serif";
const SANS = "'Instrument Sans', system-ui, sans-serif";

type Ctx = CanvasRenderingContext2D;

const RTL = /^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}]/u;

// ------------------------------------------------------------------ Text

interface TextStyle {
  size: number;
  /** Shrinks from `size` down to this to fit in `lines`. */
  minSize?: number;
  weight?: number;
  italic?: boolean;
  family?: string;
  color?: string;
  lineHeight?: number;
  lines?: number;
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
    if ((fit.lines.length <= max && !fit.broken) || size <= (style.minSize ?? style.size)) break;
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
  ctx.fillStyle = style.color ?? INK;
  ctx.textBaseline = 'alphabetic';
  ctx.direction = rtl ? 'rtl' : 'ltr';
  ctx.textAlign = rtl ? 'right' : 'left';
  lines.forEach((l, i) => ctx.fillText(l, rtl ? x + width : x, y + step * i + step / 2 + size * 0.34));
  ctx.direction = 'ltr';
  ctx.textAlign = 'left';
  return y + step * lines.length;
}

// ------------------------------------------------------------------ Pictures

const EYES_FLAT = 'M58 84 H92 M148 84 H182';
const EYES_SHUT = 'M54 80 Q74 102 94 80 M146 80 Q166 102 186 80';
const EYES_HAPPY = 'M54 92 Q74 66 94 92 M146 92 Q166 66 186 92';
const EYES_DOT = 'M74 82 V88 M166 82 V88';
const SMILE = 'M86 134 Q120 168 154 134';

/** One simple face for each mood, drawn in a 200 × 130 box. */
const FACES: Record<MoodId, string> = {
  stressed: 'M56 66 L90 84 L56 102 M184 66 L150 84 L184 102 M78 160 Q89 142 100 157 Q111 172 122 157 Q133 142 144 157 Q152 168 162 156',
  anxious: `${EYES_DOT} M56 66 L88 56 M184 66 L152 56 M82 154 Q94 138 106 152 Q118 166 130 152 Q142 138 156 152`,
  sad: `${EYES_DOT} M54 68 L86 58 M186 68 L154 58 M90 158 Q120 130 150 158`,
  tired: `${EYES_SHUT} M120 134 C104 134 104 164 120 164 C136 164 136 134 120 134`,
  bored: `${EYES_FLAT} M92 148 H148`,
  calm: `${EYES_SHUT} ${SMILE}`,
  content: `${EYES_DOT} ${SMILE}`,
  inspired: `${EYES_HAPPY} M82 130 H158 Q152 170 120 170 Q88 170 82 130 Z`,
};

function drawFace(ctx: Ctx, mood: MoodId, x: number, y: number, width: number, cheeks: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(width / 200, width / 200);
  ctx.translate(-20, -48);
  ctx.fillStyle = cheeks;
  for (const cx of [50, 190]) {
    ctx.beginPath();
    ctx.arc(cx, 120, 17, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = INK;
  ctx.lineWidth = 11;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke(new Path2D(FACES[mood]));
  ctx.restore();
}

const COVER_RATIO = 1.45;

/** The real cover, or ReadMood's own plain one. */
function drawCover(ctx: Ctx, book: BookprintBook, image: ImageBitmap | null, x: number, y: number, width: number, degrees = 0) {
  const height = width * COVER_RATIO;
  ctx.save();
  ctx.translate(x + width / 2, y + height / 2);
  ctx.rotate((degrees * Math.PI) / 180);
  ctx.translate(-width / 2, -height / 2);
  const outline = new Path2D();
  outline.roundRect(0, 0, width, height, width * 0.03);
  ctx.save();
  ctx.shadowColor = 'rgba(27,26,23,.32)';
  ctx.shadowBlur = width * 0.11;
  ctx.shadowOffsetY = width * 0.05;
  ctx.fillStyle = book.coverBgColor || '#2F6B4F';
  ctx.fill(outline);
  ctx.restore();
  ctx.clip(outline);
  if (image) {
    // Fill the box and cut what sticks out, as the app does.
    const scale = Math.max(width / image.width, height / image.height);
    const w = image.width * scale;
    const h = image.height * scale;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
  } else {
    const color = book.coverTextColor || PAPER;
    const left = width * 0.16;
    const inner = width * 0.74;
    const small = width * 0.055;
    write(ctx, 'ReadMood', left, width * 0.1, inner, { size: small, weight: 600, color });
    write(ctx, book.authors.join(', '), left, height - width * 0.21, inner, { size: small, weight: 500, color, lines: 2, lineHeight: 1.25 });
    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = color;
    ctx.fillRect(left, width * 0.21, inner, 2);
    ctx.fillRect(left, height - width * 0.25, inner, 2);
    ctx.restore();
    write(ctx, book.title, left, height * 0.3, inner, { size: width * 0.145, minSize: width * 0.09, weight: 600, family: SERIF, color, lines: 4, lineHeight: 1.12 });
  }
  ctx.fillStyle = 'rgba(0,0,0,.2)';
  ctx.fillRect(0, 0, width * 0.045, height);
  ctx.restore();
}

function drawFooter(ctx: Ctx, x: number, bottom: number, right: number, size: number, { ink, accent, muted }: Colors, name: string | null) {
  const y = bottom - size * 0.2;
  ctx.save();
  ctx.translate(x, bottom - size * 0.94);
  ctx.scale(size / 28, size / 28);
  ctx.fillStyle = accent;
  ctx.fill(new Path2D('M0 0H20V26L10 19L0 26V0Z'));
  ctx.restore();
  ctx.textBaseline = 'alphabetic';
  ctx.font = font({ size, weight: 700, family: SERIF });
  ctx.fillStyle = ink;
  const start = x + size * 1.04;
  ctx.fillText('Read', start, y);
  const read = ctx.measureText('Read').width;
  ctx.font = font({ size, italic: true, family: SERIF });
  ctx.fillStyle = accent;
  ctx.fillText('Mood', start + read, y);
  const logoEnd = start + read + ctx.measureText('Mood').width;
  ctx.font = font({ size: size * 0.6, weight: 500 });
  ctx.fillStyle = muted;
  ctx.textAlign = 'right';
  ctx.fillText(SITE_HOST, right, y);
  const siteStart = right - ctx.measureText(SITE_HOST).width;
  ctx.textAlign = 'left';
  if (name) {
    const space = siteStart - logoEnd - size;
    write(ctx, `From ${name}`, logoEnd + size * 0.5, y - size * 0.55, space, { size: size * 0.6, minSize: size * 0.45, weight: 600, color: muted });
  }
}

function drawPrint(ctx: Ctx, shape: PrintShape, x: number, y: number, width: number, height: number, color: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = color;
  ctx.lineWidth = width * 0.028;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const line of ridges(shape, width, height)) {
    ctx.beginPath();
    line.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
    ctx.stroke();
  }
  ctx.restore();
}

function drawOpenBook(ctx: Ctx, cx: number, cy: number, width: number, color: string) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(width / 120, width / 120);
  ctx.translate(-60, -46);
  ctx.strokeStyle = color;
  ctx.lineWidth = 8;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke(new Path2D('M60 20C46 8 26 6 8 10V76C26 72 46 74 60 84C74 74 94 72 112 76V10C94 6 74 8 60 20ZM60 20V84'));
  ctx.restore();
}

// ------------------------------------------------------------------ The three designs

interface Colors {
  ground: string;
  ink: string;
  print: string;
  accent: string;
  muted: string;
}

const COLORS: Record<BookprintKind, Colors> = {
  mood: { ground: '#E8B431', ink: INK, print: '#B8391F', accent: '#8E2F19', muted: '#3D372A' },
  finished: { ground: '#235740', ink: PAPER, print: '#E8B431', accent: '#F2C44A', muted: '#DCE8E0' },
  reader: { ground: '#F0B9C6', ink: INK, print: '#1F3A5F', accent: '#9A2F1B', muted: '#4A3239' },
};

function headline(print: Bookprint): string {
  if (print.kind === 'finished') return 'I finished it!';
  if (print.kind === 'reader') return print.name ? `${print.name}, reader.` : 'I’m a reader.';
  return print.mood ? `I felt ${getMood(print.mood).label.toLowerCase()}.` : 'My next read.';
}

/** What sits in the middle of the print: the mood's face, the page count, or an open book. */
function drawMiddle(ctx: Ctx, print: Bookprint, cx: number, cy: number, width: number, { ink }: Colors) {
  if (print.kind !== 'finished' && print.mood) {
    const face = width * 0.5;
    drawFace(ctx, print.mood, cx - face / 2, cy - face * 0.33, face, '#D9593D');
    return;
  }
  const pages = print.kind === 'finished' ? print.book.pages : null;
  if (!pages) {
    drawOpenBook(ctx, cx, cy, width * 0.34, ink);
    return;
  }
  const number = String(pages);
  ctx.textAlign = 'center';
  ctx.fillStyle = ink;
  ctx.font = font({ size: width * (number.length > 3 ? 0.2 : 0.24), weight: 700, family: SERIF });
  ctx.fillText(number, cx, cy + width * 0.05);
  ctx.font = font({ size: width * 0.09, weight: 600 });
  ctx.fillText(pages === 1 ? 'page' : 'pages', cx, cy + width * 0.17);
  ctx.textAlign = 'left';
}

/** Words beside or under the print, inside `width`. */
function drawBookWords(ctx: Ctx, print: Extract<Bookprint, { book: BookprintBook }>, x: number, y: number, width: number, big: number, { ink, muted, accent }: Colors) {
  let at = y;
  if (print.kind === 'mood') at = write(ctx, 'ReadMood gave me', x, at, width, { size: big * 0.53, weight: 600, color: muted, lineHeight: 1.3 }) + big * 0.1;
  at = write(ctx, print.book.title, x, at, width, { size: big, minSize: big * 0.62, weight: 700, family: SERIF, color: ink, lines: 2 }) + big * 0.14;
  at = write(ctx, print.book.authors.join(', '), x, at, width, { size: big * 0.48, minSize: big * 0.4, color: muted, lineHeight: 1.3 }) + big * 0.14;
  if (print.kind === 'finished' && print.minutes) {
    write(ctx, `${readingTime(print.minutes)} of reading`, x, at, width, { size: big * 0.56, weight: 600, color: accent, lineHeight: 1.3 });
  }
}

function drawReaderWords(ctx: Ctx, print: Extract<Bookprint, { kind: 'reader' }>, x: number, y: number, right: number, size: number, { ink, muted, accent }: Colors) {
  let at = x;
  const stat = (value: number, label: string) => {
    write(ctx, formatCount(value), at, y, 400, { size, weight: 700, family: SERIF, color: accent });
    const wide = ctx.measureText(formatCount(value)).width;
    write(ctx, label, at, y + size * 1.12, 400, { size: size * 0.3, weight: 500, color: muted });
    at += Math.max(wide, ctx.measureText(label).width) + size * 0.55;
  };
  if (print.books) stat(print.books, print.books === 1 ? 'book' : 'books');
  if (print.minutes) {
    const hours = Math.floor(print.minutes / 60);
    if (hours) stat(hours, hours === 1 ? 'hour' : 'hours');
    else stat(print.minutes, 'minutes');
  }
  const lines = [
    print.mood && `Mostly feels ${getMood(print.mood).label.toLowerCase()} after reading.`,
    print.languages.length > 0 && `Reads in ${print.languages.join(' and ')}.`,
  ].filter((l): l is string => Boolean(l));
  let lineY = y + size * 0.22;
  for (const line of lines) lineY = write(ctx, line, at, lineY, right - at, { size: size * 0.31, minSize: size * 0.24, weight: 600, color: ink, lineHeight: 1.3, lines: 2 });
}

const TITLE = { weight: 700, family: SERIF, lineHeight: 0.98 };

/** 1200 × 630: what a link shows on WhatsApp, LinkedIn and X. */
function drawWide(ctx: Ctx, print: Bookprint, shape: PrintShape, cover: ImageBitmap | null) {
  const colors = COLORS[print.kind];
  drawPrint(ctx, shape, 44, 80, 330, 470, colors.print);
  drawMiddle(ctx, print, 209, 315, 330, colors);
  const x = 420;
  const right = 1144;
  if (print.kind === 'reader') {
    write(ctx, headline(print), x, 58, right - x, { ...TITLE, size: 128, minSize: 84, color: colors.ink, lines: 2 });
    drawReaderWords(ctx, print, x, 352, right, 92, colors);
  } else {
    const y = write(ctx, headline(print), x, 58, 480, { ...TITLE, size: 100, color: colors.ink, lines: 2 });
    drawBookWords(ctx, print, x, y + 34, 480, print.kind === 'mood' ? 56 : 48, colors);
    drawCover(ctx, print.book, cover, 919, 92, 225, print.kind === 'mood' ? -4 : 4);
  }
  drawFooter(ctx, x, 596, right, 40, colors, print.kind === 'reader' ? null : print.name);
}

/** 1080 × 1350: a whole Instagram post. */
function drawTall(ctx: Ctx, print: Bookprint, shape: PrintShape, cover: ImageBitmap | null) {
  const colors = COLORS[print.kind];
  const x = 72;
  const right = 1008;
  const title = { ...TITLE, size: 136, minSize: 90, color: colors.ink, lines: 2 };
  if (print.kind === 'reader') {
    write(ctx, headline(print), x, 72, right - x, title);
    drawPrint(ctx, shape, 305, 350, 470, 620, colors.print);
    drawMiddle(ctx, print, 540, 660, 470, colors);
    drawReaderWords(ctx, print, x, 1010, right, 120, colors);
  } else {
    const finished = print.kind === 'finished';
    write(ctx, headline(print), x, 72, finished ? right - x : 700, title);
    const top = finished ? 300 : 360;
    drawPrint(ctx, shape, 60, top, 420, 550, colors.print);
    drawMiddle(ctx, print, 270, top + 275, 420, colors);
    drawCover(ctx, print.book, cover, 634, top + 20, 350, finished ? 4 : -4);
    drawBookWords(ctx, print, x, finished ? 930 : 955, right - x, finished ? 72 : 78, colors);
  }
  drawFooter(ctx, x, 1290, right, 48, colors, print.kind === 'reader' ? null : print.name);
}

// ------------------------------------------------------------------

/** Null when the book has no cover we can use; the picture then gets the plain one. */
export async function loadCover(book: BookprintBook): Promise<ImageBitmap | null> {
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
async function loadFonts(): Promise<void> {
  const wanted = [`700 48px ${SERIF}`, `600 48px ${SERIF}`, `italic 400 48px ${SERIF}`, `400 36px ${SANS}`, `500 36px ${SANS}`, `600 36px ${SANS}`];
  const loading = Promise.all(wanted.map((f) => document.fonts.load(f))).catch(() => {});
  await Promise.race([loading, new Promise((r) => setTimeout(r, 4000))]);
}

/** `wide` for links, `tall` for Instagram. */
export type PictureShape = 'wide' | 'tall';
export const PICTURE_SIZE: Record<PictureShape, { width: number; height: number }> = {
  wide: LINK_PICTURE,
  tall: { width: 1080, height: 1350 },
};

const toJpeg = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be made.'))), 'image/jpeg', quality)
  );

export async function drawBookprint(print: Bookprint, reader: string, shape: PictureShape, cover: ImageBitmap | null): Promise<Blob> {
  await loadFonts();
  const canvas = document.createElement('canvas');
  Object.assign(canvas, PICTURE_SIZE[shape]);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser can’t draw the picture.');
  ctx.fillStyle = COLORS[print.kind].ground;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  (shape === 'wide' ? drawWide : drawTall)(ctx, print, printShape(print, reader), cover);
  let blob = await toJpeg(canvas, 0.9);
  // A detailed cover can make a link's picture too heavy for WhatsApp.
  for (const quality of [0.8, 0.65]) if (blob.size > LINK_PICTURE_MAX_BYTES) blob = await toJpeg(canvas, quality);
  return blob;
}
