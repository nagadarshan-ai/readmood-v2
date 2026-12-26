/** Draws a share card as a 1080 × 1350 picture (4:5, which feeds show without cropping). */
import { getMood, type MoodId } from '../../shared/moodMemory/moods.ts';
import { coverPath, pagesLabel, readingTime, SITE_HOST, type ShareBook, type ShareCard } from '../../shared/share.ts';

export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1350;

const EDGE = 72;
const INNER = CARD_WIDTH - EDGE * 2;
const INK = '#1B1A17';
const PAPER = '#F6F1E7';
const MUTED = '#5E5A51';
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
function drawCover(ctx: Ctx, book: ShareBook, image: ImageBitmap | null, x: number, y: number, width: number, degrees = 0) {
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

function drawFooter(ctx: Ctx, ink: string, accent: string, muted: string) {
  const y = CARD_HEIGHT - 60 - 48;
  ctx.save();
  ctx.translate(EDGE, y + 2);
  ctx.scale(1.7, 1.7);
  ctx.fillStyle = accent;
  ctx.fill(new Path2D('M0 0H20V26L10 19L0 26V0Z'));
  ctx.restore();
  ctx.textBaseline = 'alphabetic';
  ctx.font = font({ size: 48, weight: 700, family: SERIF });
  ctx.fillStyle = ink;
  ctx.fillText('Read', EDGE + 50, y + 41);
  const read = ctx.measureText('Read').width;
  ctx.font = font({ size: 48, italic: true, family: SERIF });
  ctx.fillStyle = accent;
  ctx.fillText('Mood', EDGE + 50 + read, y + 41);
  ctx.font = font({ size: 30, weight: 500 });
  ctx.fillStyle = muted;
  ctx.textAlign = 'right';
  ctx.fillText(SITE_HOST, CARD_WIDTH - EDGE, y + 36);
  ctx.textAlign = 'left';
}

function fill(ctx: Ctx, color: string, y = 0, height = CARD_HEIGHT) {
  ctx.fillStyle = color;
  ctx.fillRect(0, y, CARD_WIDTH, height);
}

// ------------------------------------------------------------------ The three cards

const HEADLINE = { size: 148, weight: 700, family: SERIF, lineHeight: 0.98 };

type CardOf<K extends ShareCard['kind']> = Extract<ShareCard, { kind: K }>;

function drawMood(ctx: Ctx, card: CardOf<'mood'>, hide: boolean, cover: ImageBitmap | null) {
  const mood = hide ? null : card.mood;
  fill(ctx, PAPER);
  fill(ctx, '#E8B431', 0, 600);
  if (mood) {
    const next = write(ctx, 'I felt', EDGE, 72, INNER, HEADLINE);
    write(ctx, `${getMood(mood).label.toLowerCase()}.`, EDGE, next, 540, { ...HEADLINE, minSize: 100 });
    drawFace(ctx, mood, 616, 262, 400, '#D9593D');
  } else {
    write(ctx, 'My next read.', EDGE, 72, 600, { ...HEADLINE, lines: 2 });
  }
  drawCover(ctx, card.book, cover, EDGE, 450, 390, -3);
  const x = EDGE + 390 + 56;
  const width = CARD_WIDTH - EDGE - x;
  let y = write(ctx, 'ReadMood gave me', x, 660, width, { size: 36, weight: 500, color: MUTED, lineHeight: 1.3 });
  y = write(ctx, card.book.title, x, y + 14, width, { size: 80, minSize: 46, weight: 700, family: SERIF, lineHeight: 1.05, lines: 3 });
  y = write(ctx, card.book.authors.join(', '), x, y + 14, width, { size: 34, color: MUTED, lineHeight: 1.3, lines: 2 });
  // The reason is written for the mood, so without the mood the card says what the book is.
  const text = mood ? card.reason : card.about;
  const lines = Math.min(6, Math.floor((1200 - (y + 26)) / (36 * 1.38)));
  if (text && lines > 0) write(ctx, text, x, y + 26, width, { size: 36, minSize: 30, lineHeight: 1.38, lines });
  drawFooter(ctx, INK, '#C24A2F', MUTED);
}

function drawFinished(ctx: Ctx, card: CardOf<'finished'>, hide: boolean, cover: ImageBitmap | null) {
  const minutes = hide ? null : card.minutes;
  fill(ctx, '#235740');
  write(ctx, 'I finished it!', EDGE, 72, INNER, { ...HEADLINE, color: PAPER });
  const shelf = 777;
  const spines: [number, number, number, string, string][] = [
    [120, 74, 410, '#D9593D', PAPER],
    [200, 58, 460, '#E8B431', INK],
    [264, 88, 380, PAPER, '#2F6B4F'],
    [742, 66, 440, '#E58AA6', INK],
    [814, 90, 390, '#1F3A5F', '#E8B431'],
    [910, 60, 470, PAPER, '#D9593D'],
  ];
  for (const [x, w, h, color, stripe] of spines) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x, shelf - h, w, h, [6, 6, 0, 0]);
    ctx.fill();
    ctx.fillStyle = stripe;
    ctx.fillRect(x, shelf - h + 46, w, 12);
    ctx.fillRect(x, shelf - h + 70, w, 5);
  }
  drawCover(ctx, card.book, cover, 372, shelf - 350 * COVER_RATIO, 350);
  fill(ctx, '#C98F4E', shelf, 26);
  fill(ctx, '#16402E', shelf + 26, 14);

  const y = write(ctx, card.book.title, EDGE, 850, INNER, { size: 62, minSize: 46, weight: 600, family: SERIF, color: PAPER, lines: 2 }) + 28;
  let x = EDGE;
  const stat = (value: string, label: string) => {
    write(ctx, value, x, y, INNER, { size: 92, weight: 700, family: SERIF, color: '#F2C44A' });
    const width = ctx.measureText(value).width;
    write(ctx, label, x, y + 106, INNER, { size: 34, color: PAPER });
    x += Math.max(width, ctx.measureText(label).width) + 72;
  };
  if (card.pages) stat(String(card.pages), pagesLabel(card.pages));
  if (minutes) stat(readingTime(minutes), 'of reading');
  drawFooter(ctx, PAPER, '#F2C44A', '#DCE8E0');
}

function drawChange(ctx: Ctx, card: CardOf<'change'>, hide: boolean, cover: ImageBitmap | null) {
  const big = { size: 140, weight: 700, family: SERIF, lineHeight: 1 };
  const label = { size: 40, weight: 600, lineHeight: 1.25 };
  fill(ctx, '#BFE0CF');
  fill(ctx, '#E2694D', 0, 590);
  if (hide) {
    write(ctx, 'One book later.', EDGE, 72, 640, { ...big, lines: 2 });
  } else {
    write(ctx, 'Before', EDGE, 72, INNER, label);
    write(ctx, getMood(card.before).label, EDGE, 126, INNER, big);
    drawFace(ctx, card.before, EDGE, 318, 370, '#B93F25');
  }
  drawFace(ctx, card.after, EDGE, 690, 430, '#6FB391');
  write(ctx, 'After', EDGE, 980, 500, label);
  write(ctx, getMood(card.after).label, EDGE, 1034, 540, { ...big, minSize: 90 });
  drawCover(ctx, card.book, cover, 630, 345, 370, 4);
  const x = 648;
  const width = CARD_WIDTH - EDGE - x;
  let y = write(ctx, 'What helped:', x, 950, width, { size: 36, lineHeight: 1.35 });
  y = write(ctx, card.book.title, x, y + 4, width, { size: 48, minSize: 38, weight: 700, family: SERIF, lines: 2, lineHeight: 1.12 });
  write(ctx, card.book.authors.join(', '), x, y + 8, width, { size: 34, lineHeight: 1.35 });
  drawFooter(ctx, INK, '#A83A20', '#2E3B34');
}

// ------------------------------------------------------------------

/** Null when the book has no cover we can use; the card then gets the plain one. */
export async function loadCover(book: ShareBook): Promise<ImageBitmap | null> {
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

export async function drawCard(card: ShareCard, hide: boolean, cover: ImageBitmap | null): Promise<Blob> {
  await loadFonts();
  const canvas = document.createElement('canvas');
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser can’t draw the picture.');
  if (card.kind === 'mood') drawMood(ctx, card, hide, cover);
  else if (card.kind === 'finished') drawFinished(ctx, card, hide, cover);
  else drawChange(ctx, card, hide, cover);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be made.'))), 'image/png')
  );
}
