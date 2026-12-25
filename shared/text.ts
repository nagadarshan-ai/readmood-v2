/**
 * Text helpers shared by the client (src/) and the API (server/, api/).
 * Synopses come from Google Books, Open Library, Sarvam and the local catalogue,
 * so everything is normalised here at ingestion time.
 */

const HTML_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
};

/**
 * Clean a synopsis/description: strip HTML, decode common entities, collapse
 * whitespace, and collapse accidental double periods ("..") into one.
 * A genuine ellipsis ("..." or "…") is left alone.
 */
export function normalizeSynopsis(raw?: string | null): string {
  if (!raw) return '';
  let text = String(raw)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (m) => HTML_ENTITIES[m] ?? m)
    .replace(/\s+/g, ' ')
    .trim();

  // ". ." or ".." (but not "...") -> "."
  text = text.replace(/(?<!\.)\.\s*\.(?!\.)/g, '.');
  // No space before punctuation: "word ." -> "word."
  text = text.replace(/\s+([.,;:!?])/g, '$1');
  // Sentence-final "!." / "?." -> "!" / "?"
  text = text.replace(/([!?])\.(?!\.)/g, '$1');

  return text.trim();
}

// Words that end in a period but do not end a sentence.
const NON_TERMINAL = /(?:^|\s)(?:[A-Z]|Mr|Mrs|Ms|Dr|St|Jr|Sr|vs|etc|e\.g|i\.e|No|Vol|Ch)\.$/;

/** Split normalised text into sentences without breaking on initials like "R. K." */
export function splitSentences(text: string): string[] {
  const parts = text.split(/(?<=[.!?…])\s+(?=["“'(]?[A-Z0-9])/);
  const sentences: string[] = [];
  for (const part of parts) {
    const prev = sentences[sentences.length - 1];
    if (prev && NON_TERMINAL.test(prev)) {
      sentences[sentences.length - 1] = `${prev} ${part}`;
    } else {
      sentences.push(part);
    }
  }
  return sentences.filter(Boolean);
}

/**
 * Short overview made of the first `maxSentences` sentences, always ending in
 * exactly one terminal punctuation mark.
 */
export function toOverview(raw?: string | null, maxSentences = 2): string {
  const clean = normalizeSynopsis(raw);
  if (!clean) return '';
  const out = splitSentences(clean).slice(0, maxSentences).join(' ').trim();
  return /[.!?…"”')।॥۔᱾꯫]$/.test(out) ? out : `${out}.`;
}
