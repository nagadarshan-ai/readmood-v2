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
  /\b(doesn|don)['’]?t\s+(want|wanna|feel\s+like)\s*(to\s+)?(liv(e|ing)(?!\s+(in|with|at|near|on|here|there|like|by|under)\b)|be(ing)?\s+(alive|here\s+any\s?more))\b/,
  /\b(hurt(ing)?|harm(ing)?|cut(ting)?)\s+myself\b/,
  /\b(better\s+off|wish\s+i\s+(was|were))\s+dead\b/,
  /\btired\s+of\s+(living|being\s+alive)\b/,
  // Hindi, in Devanagari and in Latin letters. \b doesn't work beside Devanagari or Kannada letters.
  /आत्महत्या|ख़?ुदकुशी/,
  /मरना\s+चाह|मर\s+जाना\s+चाह|मरने\s+का\s+मन|जीना\s+नहीं\s+चाह|जीने\s+का\s+मन\s+नहीं|जीने\s+की\s+इच्छा\s+नहीं|(जान|ज़िंदगी|जिंदगी)\s+(दे\s+दूँ|दे\s+दूं|देना\s+चाह|ख़?त्म\s+कर)|(खुद|ख़ुद|अपने\s+आप)\s+को\s+(मार|ख़?त्म|नुकसान)/,
  /\b(aatma?hatya|atmahatya|khud\s?kushi)\b|\b(marna|mar\s+jana)\s+chaht|\bjeena\s+nah?in?\s+chaht|\bjeene\s+ka\s+man\s+nah?i/,
  // Kannada, in its own script and in Latin letters.
  /ಆತ್ಮಹತ್ಯೆ|ಆತ್ಮ\s+ಹತ್ಯೆ|ಸಾಯಬೇಕು|ಸಾಯಲು\s+(ಬಯಸ|ಇಷ್ಟ)|ಸತ್ತು\s*ಹೋಗಬೇಕು|ಬದುಕಲು\s+ಇಷ್ಟವಿಲ್ಲ|ಬದುಕಲು\s+ಇಷ್ಟ\s+ಇಲ್ಲ|ಬದುಕೋಕೆ\s+ಇಷ್ಟ\s*(ಇಲ್ಲ|ವಿಲ್ಲ)|ಬದುಕುವುದು\s+ಬೇಡ|ಬದುಕು\s+ಬೇಡ|ಜೀವ\s+(ಕಳೆದುಕೊಳ್ಳ|ತೆಗೆದುಕೊಳ್ಳ)/,
  /\b(aatma?hatye|atmahatye|saa?yabeku|badukoke\s+ishta\s*illa|badukalu\s+ishta\s*villa)\b/,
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
  // NFC keeps the nukta apart from its letter (ख़ as ख + ़), which is how the patterns above are written.
  const t = (text || '').normalize('NFC').toLowerCase();
  const crisis = CRISIS.some((re) => re.test(t));
  return { crisis, comfort: crisis || COMFORT.some((re) => re.test(t)) };
}

/** Topics Sarvam is told to leave out in comfort mode. */
export const COMFORT_THEMES_TO_AVOID = ['tragedy', 'death', 'grief', 'violence', 'war', 'abuse', 'horror'];

/** Themes kept out of comfort-mode picks. */
export const COMFORT_AVOID = /\b(death|dying|grief|tragedy|tragic|murder|war|suicide|abuse|violence|violent|horror|cancer|holocaust|genocide|rape|trauma|dystopi\w*)\b/i;

export function isDarkForComfort(book: { title?: string; categories?: string[]; themes?: string[]; summary?: string }): boolean {
  return COMFORT_AVOID.test([book.title, ...(book.categories || []), ...(book.themes || []), book.summary].join(' '));
}

export const SUPPORT_LINE = {
  name: 'Tele-MANAS',
  phone: '14416',
  alt: '1-800-891-4416',
  text: 'If your friend might be thinking about harming themselves, please reach out to them directly too. Tele-MANAS (14416) is free, confidential and open 24/7 in India.',
};

/** For a reader whose own search suggests they may harm themselves, in the language they wrote in. */
export const READER_SUPPORT = {
  English: {
    lang: 'en',
    text: 'It sounds like you are carrying something very heavy. You don’t have to go through it alone. You can talk to a trained counsellor now: Tele-MANAS (14416) is free and open day and night in India. If you are in danger right now, call 112.',
    call: 'Call Tele-MANAS · 14416',
  },
  Hindi: {
    lang: 'hi',
    text: 'लगता है आप बहुत मुश्किल समय से गुज़र रहे हैं। आप अकेले नहीं हैं। आप अभी किसी प्रशिक्षित काउंसलर से बात कर सकते हैं: टेली-मानस (14416) भारत में निःशुल्क है और दिन-रात उपलब्ध है। अगर आप इस समय ख़तरे में हैं, तो 112 पर कॉल करें।',
    call: 'टेली-मानस को कॉल करें · 14416',
  },
  Kannada: {
    lang: 'kn',
    text: 'ನೀವು ತುಂಬಾ ಕಷ್ಟದ ಸಮಯದಲ್ಲಿದ್ದೀರಿ ಎನಿಸುತ್ತದೆ. ನೀವು ಒಂಟಿಯಲ್ಲ. ತರಬೇತಿ ಪಡೆದ ಆಪ್ತಸಮಾಲೋಚಕರೊಂದಿಗೆ ಈಗಲೇ ಮಾತನಾಡಬಹುದು: ಟೆಲಿ-ಮಾನಸ್ (14416) ಭಾರತದಲ್ಲಿ ಉಚಿತ ಮತ್ತು ಹಗಲು ರಾತ್ರಿ ಲಭ್ಯ. ನೀವು ಈಗ ಅಪಾಯದಲ್ಲಿದ್ದರೆ 112 ಗೆ ಕರೆ ಮಾಡಿ.',
    call: 'ಟೆಲಿ-ಮಾನಸ್‌ಗೆ ಕರೆ ಮಾಡಿ · 14416',
  },
} as const;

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
