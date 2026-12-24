/**
 * Gift a Mood safety helpers. Deterministic and server-side (also usable on the
 * client for instant feedback, but the API is the authority).
 *
 * - classifySituation: comfort-first picks for grief/illness/loss; crisis flag
 *   for self-harm language (the gift is still allowed; the sender sees support info).
 * - moderateText: blocks harassment, slurs and explicit content in notes,
 *   replies and names, with friendly copy. A word-list filter is a first line,
 *   not a complete moderation system.
 */

export interface SituationSignals {
  comfort: boolean;
  crisis: boolean;
}

const CRISIS = [
  /\bsuicid\w*/,
  /\bkill(ing)?\s+(him|her|them|my|your)?\s*sel(f|ves)\b/,
  /\bend(ing)?\s+(his|her|their|my)\s+life\b/,
  /\bself[\s-]?harm\w*/,
  /\bcutting\s+(him|her|them)sel(f|ves)\b/,
  /\bwants?\s+to\s+die\b/,
  /\bno\s+(reason|point)\s+(to|in)\s+(live|living)\b/,
  /\boverdos\w*/,
  /\bdoesn'?t\s+want\s+to\s+(live|be\s+alive)\b/,
];

const COMFORT = [
  /\bgrie(f|v\w*)/,
  /\bpassed\s+away\b/,
  /\b(died|death|dying|funeral|bereave\w*|mourning)\b/,
  /\b(lost|losing)\s+(her|his|their|a|my)\b/,
  /\bloss\b/,
  /\b(cancer|chemo\w*|tumou?r|hospital\w*|surgery|ill|illness|sick|diagnos\w*|terminal)\b/,
  /\bmiscarr\w*/,
  /\b(break\s?up|broke\s+up|breaking\s+up|divorce\w*|heartbr\w*|dumped)\b/,
  /\b(depress\w*|lonely|anxiety|panic)\b/,
  /\b(laid\s+off|lost\s+(her|his|their)\s+job)\b/,
];

export function classifySituation(text: string): SituationSignals {
  const t = (text || '').toLowerCase();
  const crisis = CRISIS.some((re) => re.test(t));
  return { crisis, comfort: crisis || COMFORT.some((re) => re.test(t)) };
}

/** Themes kept out of comfort-mode picks. */
export const COMFORT_AVOID = /\b(death|dying|grief|tragedy|tragic|murder|war|suicide|abuse|violence|violent|horror|cancer|holocaust|genocide|rape|trauma|dystopi\w*)\b/i;

export const SUPPORT_LINE = {
  name: 'Tele-MANAS',
  phone: '14416',
  alt: '1-800-891-4416',
  text: 'If your friend might be thinking about harming themselves, please reach out to them directly too. Tele-MANAS (14416) is free, confidential and open 24/7 in India.',
};

// ---------------------------------------------------------------------------
// Moderation

export type ModerationResult = { ok: true } | { ok: false; reason: 'abuse' | 'explicit' | 'link'; message: string };

/** Fold common obfuscation: l33t, repeated letters, separators between letters. */
function normalise(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[@4]/g, 'a')
    .replace(/3/g, 'e')
    .replace(/[1!|]/g, 'i')
    .replace(/0/g, 'o')
    .replace(/[$5]/g, 's')
    .replace(/7/g, 't')
    .replace(/(\w)\1{2,}/g, '$1$1');
}

/** Phrases aimed at the reader. */
const HARASSMENT = [
  /\bkill\s*(yo)?u?r?\s*sel(f|ves)\b/,
  /\bkys\b/,
  /\bgo\s+die\b/,
  /\b(hope|wish)\s+(you|u)\s+(die|suffer|rot)\b/,
  /\byou('?re| are)\s+(worthless|pathetic|disgusting|ugly|a\s+waste)\b/,
  /\bnobody\s+(likes|loves|wants)\s+(you|u)\b/,
  /\bi\s*('ll| will)\s+(kill|hurt|find)\s+(you|u)\b/,
  /\bshut\s+up\s+(and\s+)?die\b/,
];

/** Slurs and strong abuse (English and common Hindi/Indian-English). Matched as whole words. */
const SLURS = [
  'nigger', 'nigga', 'faggot', 'fag', 'retard', 'retarded', 'tranny', 'chink', 'paki', 'kike', 'spic',
  'whore', 'slut', 'cunt', 'bitch', 'bastard', 'motherfucker', 'fucker',
  'chutiya', 'chutiye', 'madarchod', 'behenchod', 'bhenchod', 'randi', 'harami', 'bhosdike', 'gaandu', 'chakka', 'hijra',
];

const EXPLICIT = [
  'porn', 'porno', 'xxx', 'nude', 'nudes', 'naked', 'blowjob', 'handjob', 'cum', 'dick', 'cock', 'pussy', 'boobs',
  'tits', 'horny', 'sexting', 'onlyfans', 'dildo', 'anal', 'orgasm',
];

const wordList = (words: string[]) => new RegExp(`\\b(${words.join('|')})s?\\b`);
const SLUR_RE = wordList(SLURS);
const EXPLICIT_RE = wordList(EXPLICIT);

const KIND = "Let's keep it kind. Your message has words we can't send. Could you rephrase it?";

export function moderateText(text: string): ModerationResult {
  const raw = text || '';
  // Links are fine only as plain https:// text. No other schemes.
  // `\bhttp:` does not match "https:", so only non-https schemes are caught.
  if (/\b(http|ftp|javascript|data|file|vbscript):/i.test(raw)) {
    return { ok: false, reason: 'link', message: 'Links in a note need to start with https://.' };
  }
  const t = normalise(raw);
  // "k i l l" / "b.i.t.c.h" → "kill" / "bitch": join runs of single letters, then collapse separators.
  const squashed = t.replace(/\b(\w)[\s._*-]+(?=\w\b)/g, '$1').replace(/[\s._*-]+/g, ' ');
  if (HARASSMENT.some((re) => re.test(squashed))) return { ok: false, reason: 'abuse', message: KIND };
  if (SLUR_RE.test(squashed)) return { ok: false, reason: 'abuse', message: KIND };
  if (EXPLICIT_RE.test(squashed)) {
    return { ok: false, reason: 'explicit', message: "This is a gift note, so let's keep it friendly for everyone. Could you rephrase it?" };
  }
  return { ok: true };
}
