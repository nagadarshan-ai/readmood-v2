/**
 * Runs moods on a deployed ReadMood and prints Prism's scores for each book,
 * with what it would have done. Readers' searches are not affected.
 *
 *   npx tsx scripts/try-prism-live.ts "I want something calm" "मुझे सुकून चाहिए"
 *   SITE=http://localhost:3000 npx tsx scripts/try-prism-live.ts "..."
 */
const SITE = process.env.SITE || 'https://readmood-v2.vercel.app';

for (const userRequest of process.argv.slice(2)) {
  const started = Date.now();
  const res = await fetch(`${SITE}/api/recommendations/pipeline`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: SITE },
    body: JSON.stringify({ userRequest, scoreMatches: true }),
  });
  const { recommendations = [], error } = await res.json();
  const { tookMs: took, failed } = recommendations[0]?.prism ?? {};
  console.log(`\n${userRequest}: HTTP ${res.status} in ${Date.now() - started} ms, Prism ${took === undefined || failed ? `gave no answer (${failed ?? 'not asked'})` : `took ${took} ms`}${error ? `, ${error}` : ''}`);
  for (const { book, prism } of recommendations) {
    if (!prism || prism.failed) {
      console.log(`  ${book.title}: not checked`);
      continue;
    }
    const outcome = !prism.keep ? 'REMOVE' : prism.matchLabel ?? 'no label';
    console.log(`  ${book.title} (${book.language}): fits ${prism.fits?.toFixed(2)}, reason true ${prism.reasonTrue?.toFixed(2)} → ${outcome}\n    ${prism.checkedReason}`);
  }
}
