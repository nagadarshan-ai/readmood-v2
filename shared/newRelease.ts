/** First published this year or last: shown with a "New" label, and pointed out to Sarvam. */
export function isNewRelease({ firstPublished }: { firstPublished?: number }): boolean {
  return firstPublished !== undefined && firstPublished >= new Date().getFullYear() - 1;
}
