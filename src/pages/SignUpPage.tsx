import React, { useState } from 'react';
import { Eye, EyeOff, ArrowLeft, Plus, X } from 'lucide-react';
import {
  signUpWithEmail,
  signInWithGoogle,
  saveProfile,
  getProfile,
  getCurrentUserSession,
} from '../api';
import { track } from '../api/analytics';
import { UserSession } from '../api/types';
import { LANGUAGE_NAMES } from '../../shared/languages.ts';
import { TermsPrivacyModal } from '../components/TermsPrivacyModal';
import { GoogleSignInButton } from '../components/GoogleSignInButton';
import { AVOID_TOPIC_MAX, EMAIL_MAX, FAVORITE_BOOK_MAX, PASSWORD_MAX, PROFILE_NAME_MAX } from '../../shared/limits.ts';

interface SignUpPageProps {
  onSuccess: (session: UserSession) => void;
  onNavigateToSignIn: () => void;
  pendingQuery?: string;
}

const LANGUAGES = [...LANGUAGE_NAMES, 'Spanish', 'French', 'Arabic'];

const FICTION_OPTIONS = [
  { value: 'fiction', label: 'Fiction' },
  { value: 'nonfiction', label: 'Nonfiction' },
  { value: 'both', label: 'Both' },
] as const;

const GOALS = ['Learn', 'Relax', 'Escape', 'Grow', 'Focus', 'Get inspired'];

const GENRES = [
  'Literary fiction', 'Mystery and thriller', 'Romance', 'Fantasy and sci-fi',
  'Spiritual', 'Self-help', 'Philosophy', 'Psychology', 'Business',
  'History', 'Science', 'Biography', 'Poetry', 'Comics',
];

function friendlyError(err: unknown): string {
  const message = (err as Error)?.message;
  return message && !message.startsWith('{')
    ? message
    : 'Something went wrong. Please try again.';
}

interface ChoiceProps {
  label: string;
  selected: boolean;
  onClick: () => void;
}

const Choice: React.FC<ChoiceProps> = ({ label, selected, onClick }) => (
  <button
    type="button"
    aria-pressed={selected}
    onClick={onClick}
    className={
      'min-h-[44px] px-3.5 py-1.5 rounded-[4px] border text-sm cursor-pointer transition-colors ' +
      (selected
        ? 'border-[var(--color-ink)] bg-[var(--color-ink)] text-[var(--color-paper)] font-medium'
        : 'border-[var(--color-line)] text-[var(--color-ink)] hover:border-[var(--color-ink)]')
    }
  >
    {label}
  </button>
);

function toggle(list: string[], value: string, max?: number): string[] {
  if (list.includes(value)) return list.filter((v) => v !== value);
  if (max && list.length >= max) return list;
  return [...list, value];
}

export const SignUpPage: React.FC<SignUpPageProps> = ({
  onSuccess,
  onNavigateToSignIn,
  pendingQuery,
}) => {
  const [step, setStep] = useState<'account' | 'taste'>('account');
  const [session, setSession] = useState<UserSession | null>(null);

  // Screen 1: account
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [consent, setConsent] = useState(false);

  // Screen 2: reading taste (Country/Region selector removed)
  const [languages, setLanguages] = useState<string[]>(['English']);
  const [fiction, setFiction] = useState<'fiction' | 'nonfiction' | 'both'>('both');
  const [goals, setGoals] = useState<string[]>(['Get inspired']);
  const [genres, setGenres] = useState<string[]>([]);
  const [bookInput, setBookInput] = useState('');
  const [favoriteBooks, setFavoriteBooks] = useState<string[]>([]);
  const [avoidInput, setAvoidInput] = useState('');
  const [topicsToAvoid, setTopicsToAvoid] = useState<string[]>([]);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [legalModalOpen, setLegalModalOpen] = useState(false);
  const [legalModalTab, setLegalModalTab] = useState<'terms' | 'privacy'>('terms');

  const handleAccountSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setErrorMessage('Please tell us what to call you.');
      return;
    }
    if (!email || !password) {
      setErrorMessage('Please provide an email and password.');
      return;
    }
    if (password.length < 8) {
      setErrorMessage('Your password needs at least 8 characters.');
      return;
    }
    if (!consent) {
      setErrorMessage('Please confirm the terms and your age to continue.');
      return;
    }
    setErrorMessage(null);
    setIsSubmitting(true);
    try {
      const created = await signUpWithEmail(email, password);
      setSession(created);
      setStep('taste');
    } catch (err) {
      setErrorMessage(friendlyError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleGoogle = async (idToken?: string) => {
    if (!consent) {
      setErrorMessage('Please confirm the terms and your age to continue.');
      return;
    }
    setErrorMessage(null);
    setIsSubmitting(true);
    try {
      const signedIn = await signInWithGoogle(idToken);
      let existing = null;
      try {
        existing = await getProfile();
      } catch {
        existing = null;
      }
      if (existing && existing.onboardingDone) {
        onSuccess(signedIn);
      } else {
        setSession(signedIn);
        if (signedIn.displayName && !name) {
          setName(signedIn.displayName);
        }
        setStep('taste');
      }
    } catch (err) {
      setErrorMessage(friendlyError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const addToken = (
    value: string,
    list: string[],
    setList: (v: string[]) => void,
    clear: () => void,
    max: number,
  ) => {
    const v = value.trim();
    if (!v || list.includes(v) || list.length >= max) return;
    setList([...list, v]);
    clear();
  };

  const handleFinish = async (skip = false) => {
    if (!session) return;
    if (!skip && languages.length === 0) {
      setErrorMessage('Please pick at least one language.');
      return;
    }
    setErrorMessage(null);
    setIsSubmitting(true);
    try {
      await saveProfile({
        name: name.trim() || undefined,
        bookLanguages: languages.length > 0 ? languages : ['English'],
        fictionPreference: fiction,
        readingGoals: goals.length > 0 ? goals : ['Get inspired'],
        favoriteGenres: genres,
        favoriteBooks,
        topicsToAvoid,
        onboardingDone: true,
      });
      // Skipping the taste step doesn't count as completing onboarding.
      if (!skip) track('onboarding_completed');
      onSuccess(getCurrentUserSession() ?? session);
    } catch (err) {
      setErrorMessage(friendlyError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const labelClass =
    'block text-xs uppercase tracking-[0.08em] text-[var(--color-muted)] mb-2';
  const inputClass =
    'w-full py-2 bg-transparent border-b border-[var(--color-line)] focus:border-[var(--color-ink)] focus:outline-none text-[var(--color-ink)] text-base placeholder:text-[var(--color-muted)]/50 transition-colors';
  const googleButton =
    'w-full min-h-[44px] flex items-center justify-center py-2.5 px-4 rounded-[4px] border border-[var(--color-line)] hover:border-[var(--color-ink)] text-sm font-medium text-[var(--color-ink)] transition-colors cursor-pointer disabled:opacity-50';
  const primaryButton =
    'w-full min-h-[44px] py-2.5 px-4 rounded-[4px] bg-[var(--color-ink)] text-[var(--color-paper)] text-sm font-medium hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50';

  return (
    <div className="max-w-md mx-auto pt-6 sm:pt-12 pb-16 animate-in fade-in duration-200">
      {/* Step Indicator and Progress Line */}
      <div className="mb-8">
        <div className="flex items-center justify-between text-xs text-[var(--color-muted)] mb-2">
          <span>{step === 'account' ? 'Step 1 of 2: Account' : 'Step 2 of 2: Reading taste'}</span>
          {step === 'taste' && (
            <button
              type="button"
              onClick={() => setStep('account')}
              className="inline-flex items-center gap-1 text-[var(--color-ink)] hover:underline cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back</span>
            </button>
          )}
        </div>
        <div className="h-px bg-[var(--color-line)]">
          <div
            className="h-px bg-[var(--color-ink)] transition-all duration-300"
            style={{ width: step === 'account' ? '50%' : '100%' }}
          />
        </div>
      </div>

      {pendingQuery && (
        <div className="mb-6 p-3 rounded-[4px] border border-[var(--color-line)] text-xs text-[var(--color-ink)] leading-relaxed">
          <span className="text-[var(--color-muted)]">Your request: </span>
          <span className="italic">"{pendingQuery}"</span>
          <p className="text-[var(--color-muted)] mt-1">
            Create an account and we'll show you the results.
          </p>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="mb-6 p-3 rounded-[4px] border border-[var(--color-line)] text-xs text-[var(--color-ink)] leading-relaxed"
        >
          {errorMessage}
        </div>
      )}

      {step === 'account' && (
        <>
          <h1 className="font-serif text-3xl sm:text-4xl tracking-tight text-[var(--color-ink)] mb-2">
            Create your account
          </h1>
          <p className="text-sm text-[var(--color-muted)] mb-8 leading-relaxed">
            Your shelves and reading plans stay with you on every device.
          </p>

          <label className="flex items-start gap-3 mb-6 text-xs text-[var(--color-muted)] leading-relaxed cursor-pointer">
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-ink)]"
            />
            <span>
              I agree to ReadMood's{' '}
              <button
                type="button"
                onClick={() => {
                  setLegalModalTab('terms');
                  setLegalModalOpen(true);
                }}
                className="underline text-[var(--color-ink)] cursor-pointer"
              >
                Terms of Service
              </button>{' '}
              and{' '}
              <button
                type="button"
                onClick={() => {
                  setLegalModalTab('privacy');
                  setLegalModalOpen(true);
                }}
                className="underline text-[var(--color-ink)] cursor-pointer"
              >
                Privacy Policy
              </button>
              , and I am 18 or older, or have a parent or guardian's permission.
            </span>
          </label>

          {/* Google's own button can't check the box above, so it appears once that is ticked. */}
          {consent ? (
            <GoogleSignInButton onSignIn={handleGoogle} disabled={isSubmitting} className={googleButton} />
          ) : (
            <button type="button" onClick={() => handleGoogle()} disabled={isSubmitting} className={googleButton}>
              Continue with Google
            </button>
          )}

          <div className="flex items-center gap-3 my-6">
            <div className="flex-1 h-px bg-[var(--color-line)]" />
            <span className="text-[11px] uppercase tracking-wider text-[var(--color-muted)]">
              or with email
            </span>
            <div className="flex-1 h-px bg-[var(--color-line)]" />
          </div>

          <form onSubmit={handleAccountSubmit} className="space-y-6">
            <div>
              <label htmlFor="signup-name" className={labelClass}>
                What should we call you?
              </label>
              <input
                id="signup-name"
                maxLength={PROFILE_NAME_MAX}
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="name"
                placeholder="Your name or reading alias"
                className={inputClass}
              />
            </div>

            <div>
              <label htmlFor="signup-email" className={labelClass}>
                Email address
              </label>
              <input
                id="signup-email"
                maxLength={EMAIL_MAX}
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                placeholder="reader@example.com"
                className={inputClass}
              />
            </div>

            <div>
              <label htmlFor="signup-password" className={labelClass}>
                Password
              </label>
              <div className="relative">
                <input
                  id="signup-password"
                  maxLength={PASSWORD_MAX}
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                  placeholder="At least 8 characters"
                  className={`${inputClass} pr-10`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-1 top-2.5 text-[var(--color-muted)] hover:text-[var(--color-ink)] transition-colors cursor-pointer"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button type="submit" disabled={isSubmitting} className={primaryButton}>
              {isSubmitting ? 'Creating account…' : 'Continue'}
            </button>
          </form>

          <p className="mt-8 text-center text-xs text-[var(--color-muted)]">
            Already have an account?{' '}
            <button
              type="button"
              onClick={onNavigateToSignIn}
              className="text-[var(--color-ink)] underline cursor-pointer"
            >
              Sign in
            </button>
          </p>
        </>
      )}

      {step === 'taste' && (
        <>
          <h1 className="font-serif text-3xl sm:text-4xl tracking-tight text-[var(--color-ink)] mb-2">
            What do you like to read?
          </h1>
          <p className="text-sm text-[var(--color-muted)] mb-8 leading-relaxed">
            A few quick taps so your first results fit. You can adjust all of
            this later in your profile.
          </p>

          <div className="space-y-8">
            {/* Book Languages */}
            <div>
              <span className={labelClass}>Languages you read in</span>
              <div className="flex flex-wrap gap-2">
                {LANGUAGES.map((l) => (
                  <Choice
                    key={l}
                    label={l}
                    selected={languages.includes(l)}
                    onClick={() => setLanguages(toggle(languages, l))}
                  />
                ))}
              </div>
            </div>

            {/* Fiction vs Nonfiction */}
            <div>
              <span className={labelClass}>Fiction or nonfiction?</span>
              <div className="flex flex-wrap gap-2">
                {FICTION_OPTIONS.map((o) => (
                  <Choice
                    key={o.value}
                    label={o.label}
                    selected={fiction === o.value}
                    onClick={() => setFiction(o.value)}
                  />
                ))}
              </div>
            </div>

            {/* Reading Goals */}
            <div>
              <span className={labelClass}>What do you read for? (Pick up to 3)</span>
              <div className="flex flex-wrap gap-2">
                {GOALS.map((g) => (
                  <Choice
                    key={g}
                    label={g}
                    selected={goals.includes(g)}
                    onClick={() => setGoals(toggle(goals, g, 3))}
                  />
                ))}
              </div>
            </div>

            {/* Genres */}
            <div>
              <span className={labelClass}>Genres you enjoy (optional, up to 3)</span>
              <div className="flex flex-wrap gap-2">
                {GENRES.map((g) => (
                  <Choice
                    key={g}
                    label={g}
                    selected={genres.includes(g)}
                    onClick={() => setGenres(toggle(genres, g, 3))}
                  />
                ))}
              </div>
            </div>

            {/* Favorite Books */}
            <div>
              <label htmlFor="fav-books" className={labelClass}>
                Books you loved (optional, up to 3)
              </label>
              <div className="flex gap-2">
                <input
                  id="fav-books"
                  maxLength={FAVORITE_BOOK_MAX}
                  type="text"
                  value={bookInput}
                  onChange={(e) => setBookInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addToken(bookInput, favoriteBooks, setFavoriteBooks, () => setBookInput(''), 3);
                    }
                  }}
                  placeholder="e.g. Midnight's Children, 1984"
                  className={inputClass}
                />
                <button
                  type="button"
                  onClick={() =>
                    addToken(bookInput, favoriteBooks, setFavoriteBooks, () => setBookInput(''), 3)
                  }
                  disabled={!bookInput.trim() || favoriteBooks.length >= 3}
                  className="px-3.5 py-1.5 rounded-[4px] border border-[var(--color-line)] text-xs font-medium text-[var(--color-ink)] hover:border-[var(--color-ink)] transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shrink-0 inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              </div>
              <p className="text-xs text-[var(--color-muted)] mt-1.5">
                Press Enter or tap Add. Your first recommendations will be tuned to these.
              </p>
              {favoriteBooks.length > 0 && (
                <div className="flex flex-wrap gap-2 mt-3">
                  {favoriteBooks.map((b) => (
                    <span
                      key={b}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] border border-[var(--color-line)] bg-[var(--color-card)] text-xs text-[var(--color-ink)]"
                    >
                      <span>{b}</span>
                      <button
                        type="button"
                        onClick={() => setFavoriteBooks(favoriteBooks.filter((x) => x !== b))}
                        className="text-[var(--color-muted)] hover:text-[var(--color-ink)] transition-colors cursor-pointer"
                        aria-label={'Remove ' + b}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Topics to Avoid */}
            <div>
              <label htmlFor="avoid-topics" className={labelClass}>
                Anything you'd rather not see? (optional, up to 5)
              </label>
              <div className="flex gap-2">
                <input
                  id="avoid-topics"
                  maxLength={AVOID_TOPIC_MAX}
                  type="text"
                  value={avoidInput}
                  onChange={(e) => setAvoidInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addToken(avoidInput, topicsToAvoid, setTopicsToAvoid, () => setAvoidInput(''), 5);
                    }
                  }}
                  placeholder="e.g. Graphic violence, horror"
                  className={inputClass}
                />
                <button
                  type="button"
                  onClick={() =>
                    addToken(avoidInput, topicsToAvoid, setTopicsToAvoid, () => setAvoidInput(''), 5)
                  }
                  disabled={!avoidInput.trim() || topicsToAvoid.length >= 5}
                  className="px-3.5 py-1.5 rounded-[4px] border border-[var(--color-line)] text-xs font-medium text-[var(--color-ink)] hover:border-[var(--color-ink)] transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shrink-0 inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              </div>
              {topicsToAvoid.length > 0 && (
                <div className="flex flex-wrap gap-2 mt-3">
                  {topicsToAvoid.map((t) => (
                    <span
                      key={t}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] border border-[var(--color-line)] bg-[var(--color-card)] text-xs text-[var(--color-ink)]"
                    >
                      <span>{t}</span>
                      <button
                        type="button"
                        onClick={() => setTopicsToAvoid(topicsToAvoid.filter((x) => x !== t))}
                        className="text-[var(--color-muted)] hover:text-[var(--color-ink)] transition-colors cursor-pointer"
                        aria-label={'Remove ' + t}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Submission Actions */}
            <div className="space-y-3 pt-2">
              <button
                type="button"
                onClick={() => handleFinish(false)}
                disabled={isSubmitting}
                className={primaryButton}
              >
                {isSubmitting ? 'Saving your taste…' : 'Show me books'}
              </button>

              <button
                type="button"
                onClick={() => handleFinish(true)}
                disabled={isSubmitting}
                className="w-full text-center text-xs text-[var(--color-muted)] hover:text-[var(--color-ink)] py-1 transition-colors cursor-pointer"
              >
                Skip for now — I'll customize my profile later
              </button>
            </div>
          </div>
        </>
      )}

      <TermsPrivacyModal
        isOpen={legalModalOpen}
        initialTab={legalModalTab}
        onClose={() => setLegalModalOpen(false)}
      />
    </div>
  );
};