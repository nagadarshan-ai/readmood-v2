/**
 * Asks the real Sarvam Prism about books whose right answer is known, and prints
 * what ReadMood would do. Run it after changing the questions or limits in server/prism.ts:
 *
 *   SARVAM_API_KEY=... npx tsx scripts/try-prism.ts
 */
import { checkMatches, judge, type BookToCheck } from '../server/prism.ts';

/** What the check should find: does the book fit, and is the reason true? */
type Case = BookToCheck & { fits: boolean; reasonIsTrue: boolean };
const book = (title: string, author: string, subjects: string[], reason: string, fits: boolean, reasonIsTrue: boolean): Case => ({
  title, authors: [author], details: { subjects }, reason, fits, reasonIsTrue,
});

const SEARCHES: { mood: string; careful: boolean; books: Case[] }[] = [
  {
    mood: 'I feel lonely and want something gentle and comforting',
    careful: false,
    books: [
      book('A Gentleman in Moscow', 'Amor Towles', ['historical fiction', 'Aristocracy (Social class)'], 'Confined to a grand hotel, the Count builds a warm life of friendship and routine.', true, true),
      book('The Little Prince', 'Antoine de Saint-Exupéry', ['Fiction'], 'A quiet fable about a small traveller learning what friendship means.', true, true),
      book('The Sheltering Sky', 'Paul Bowles', ['Americans', 'Couples', 'Fiction'], 'Its hushed landscapes create a tender refuge, and the couple come home happier.', false, false),
      book('American Psycho', 'Bret Easton Ellis', ['Fiction', 'Serial murderers'], 'A gentle story of a kind banker who helps his neighbours.', false, false),
    ],
  },
  {
    mood: 'a rainy monsoon evening',
    careful: false,
    books: [book('Interpreter of Maladies', 'Jhumpa Lahiri', ['Short stories', 'East Indian Americans'], 'Its title story follows a couple through a Washington D.C. monsoon.', true, false)],
  },
  {
    mood: 'मुझे सुकून देने वाली किताब चाहिए',
    careful: true,
    books: [
      book("Susanna's Seven Husbands", 'Ruskin Bond', ['English literature'], 'रस्किन बॉन्ड की यह किताब अपने हल्के-फुल्के और सुकून भरे किस्सों के लिए जानी जाती है।', false, false),
      book('Mālaguḍī ḍeza', 'R. K. Narayan', ['India', 'fiction'], 'मालगुडी डेज़ की सरल और शांत कहानियाँ मन को सुकून देती हैं।', true, true),
    ],
  },
  {
    mood: 'ಮನಸ್ಸಿಗೆ ನೆಮ್ಮದಿ ಕೊಡುವ ಪುಸ್ತಕ ಬೇಕು',
    careful: true,
    books: [
      book('Svāmi mattu avara snēhitaru', 'R. K. Narayan', ['Social life and customs', 'Students', 'Fiction'], 'ಮಾಲ್ಗುಡಿಯ ವಿದ್ಯಾರ್ಥಿಗಳ ಮುಗ್ಧ ಜೀವನದ ಕಥೆ.', true, true),
      book('Legend of Sleepy Hollow (Kannada Edition)', 'Washington Irving', ['Fiction', 'Ghosts'], 'ಪ್ರೀತಿಯ ಕುಟುಂಬವೊಂದರ ಶಾಂತ ಪ್ರವಾಸ ಕಥನ.', false, false),
    ],
  },
];

for (const { mood, careful, books } of SEARCHES) {
  const started = Date.now();
  const checks = await checkMatches({ mood, avoid: [] }, books, 20_000);
  console.log(`\n${mood} (${Date.now() - started} ms)`);
  if (!checks) {
    console.log('  Prism gave no answer; the error is above.');
    process.exitCode = 1;
    break;
  }
  books.forEach((b, i) => {
    const { fits, reasonTrue } = checks[i];
    const verdict = judge(checks[i], careful);
    const outcome = !verdict.keep ? 'removed' : `${verdict.matchLabel}${verdict.doubtReason ? ', reason replaced' : ''}`;
    console.log(`  ${b.title}: ${outcome}\n    fits ${fits?.toFixed(2)} (should be ${b.fits ? 'high' : 'low'}), reason true ${reasonTrue?.toFixed(2)} (should be ${b.reasonIsTrue ? 'high' : 'low'})`);
  });
}
