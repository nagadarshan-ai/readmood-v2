import React from 'react';
import { BarChart2, ChevronDown, Gift, Library, Sparkles } from 'lucide-react';
import { Button } from './Button';

interface WelcomeGuideProps {
  isSignedIn: boolean;
  onCreateAccount?: () => void;
}

const STEPS = [
  {
    title: 'Say how you feel',
    text: 'Type a few words or tap a mood above. You can also press Speak and say it in Hindi, Kannada or English.',
  },
  {
    title: 'See books that suit it',
    text: 'Each book comes with a short reason it was picked. Many reasons can be read aloud to you.',
  },
  {
    title: 'Keep track of your reading',
    text: 'Add a book to your shelf, then log your pages and time as you read.',
  },
];

const ACCOUNT_FEATURES = [
  { icon: Library, title: 'Your library', text: 'Books you want to read, are reading and have finished.' },
  { icon: BarChart2, title: 'Your progress', text: 'Pages, reading time, daily streak and a yearly goal.' },
  { icon: Sparkles, title: 'Picks for you', text: 'Suggestions based on the books you finish.' },
  { icon: Gift, title: 'Gift a mood', text: 'Send a friend a book chosen for how they feel, with your note.' },
];

const QUESTIONS = [
  {
    q: 'Do I need an account?',
    a: 'No, anyone can search for books. You need a free account to see your shelf, track your reading and send gifts.',
  },
  {
    q: 'Is ReadMood free?',
    a: 'Yes. Searching is free, and so is an account. You only pay if you buy a book from a shop.',
  },
  {
    q: 'Can I speak instead of typing?',
    a: 'Yes. Press Speak and say how you feel in Hindi, Kannada or English. Your words appear in the box, so you can check them before you press Discover.',
  },
  {
    q: 'Which languages can I read in?',
    a: 'English and 22 Indian languages, including Hindi, Kannada, Tamil and Bengali. Choose one under Language. Some languages have shorter lists, because book catalogues list fewer books in them.',
  },
  {
    q: 'Are these real books?',
    a: 'Yes. AI suggests the books, then ReadMood looks each one up in Google Books or Open Library and leaves out any it can’t find.',
  },
  {
    q: 'What if the books don’t suit me?',
    a: 'Tap Not my mood on a book and your next searches will avoid it. You can also describe your mood in more detail, or choose a language, length or type of book.',
  },
  {
    q: 'Can I read the books here?',
    a: 'No. ReadMood helps you choose a book and gives you links to find it. It doesn’t sell books.',
  },
  {
    q: 'Can I add a book I’m already reading?',
    a: 'Yes. With an account, open Library and press Add books. If the book isn’t listed, you can type in its details yourself.',
  },
  {
    q: 'Can I use it on my phone and my computer?',
    a: 'Yes. Sign in with the same account, and your shelves and reading progress appear on both.',
  },
  {
    q: 'Does my friend need an account to open a gift?',
    a: 'No. You send them a link, on WhatsApp for example, and they can open it straight away. They need an account only to keep the book on their own shelf.',
  },
];

/** What ReadMood is and how to use it, for visitors and for readers with no history yet. */
export const WelcomeGuide: React.FC<WelcomeGuideProps> = ({ isSignedIn, onCreateAccount }) => (
  <div className="space-y-12 text-[var(--color-ink)]">
    <section aria-labelledby="how-it-works" className="space-y-5">
      <h2 id="how-it-works" className="font-serif text-2xl sm:text-[26px] font-bold tracking-tight">
        How ReadMood works
      </h2>
      <ol className="grid gap-5 sm:grid-cols-3 sm:gap-6">
        {STEPS.map(({ title, text }, i) => (
          <li key={title} className="flex gap-3.5 sm:flex-col sm:gap-2">
            <span aria-hidden="true" className="font-serif text-2xl font-bold leading-none text-[#B8472C] w-5 shrink-0">
              {i + 1}
            </span>
            <div className="space-y-1">
              <h3 className="font-serif text-lg font-bold leading-snug">{title}</h3>
              <p className="text-sm text-[var(--color-muted)] leading-relaxed">{text}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>

    {!isSignedIn && (
      <>
        <section
          aria-labelledby="account-features"
          className="rounded-[14px] border border-[var(--color-line)] bg-[var(--color-card)] p-5 sm:p-6 space-y-5"
        >
          <h2 id="account-features" className="font-serif text-xl font-bold tracking-tight">
            What you get with a free account
          </h2>
          <ul className="grid gap-4 sm:grid-cols-2 sm:gap-x-8">
            {ACCOUNT_FEATURES.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex gap-3">
                <Icon className="w-5 h-5 mt-0.5 shrink-0 text-[#2F6B4F]" strokeWidth={1.5} aria-hidden="true" />
                <p className="text-sm leading-relaxed">
                  <strong className="block font-semibold">{title}</strong>
                  <span className="text-[var(--color-muted)]">{text}</span>
                </p>
              </li>
            ))}
          </ul>
          {onCreateAccount && (
            <Button variant="primary" size="md" onClick={onCreateAccount}>
              Create a free account
            </Button>
          )}
        </section>

        <section aria-labelledby="questions" className="space-y-3">
          <h2 id="questions" className="font-serif text-xl font-bold tracking-tight">
            Common questions
          </h2>
          <div className="border-y border-[var(--color-line)] divide-y divide-[var(--color-line)]">
            {QUESTIONS.map(({ q, a }) => (
              <details key={q} className="group">
                <summary className="flex items-center justify-between gap-4 min-h-[48px] py-3 text-sm font-medium cursor-pointer list-none [&::-webkit-details-marker]:hidden rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)]">
                  {q}
                  <ChevronDown
                    className="w-4 h-4 shrink-0 text-[var(--color-muted)] transition-transform group-open:rotate-180"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                </summary>
                <p className="pb-4 pr-8 text-sm text-[var(--color-muted)] leading-relaxed">{a}</p>
              </details>
            ))}
          </div>
        </section>
      </>
    )}
  </div>
);
