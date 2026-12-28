import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { AppShell, NavTab } from './components/AppShell';
import { HomePage } from './pages/HomePage';
import { BookDetailPage } from './pages/BookDetailPage';
import { LibraryPage } from './pages/LibraryPage';
import { InsightsPage } from './pages/InsightsPage';
import { SettingsPage } from './pages/SettingsPage';
import { SignInPage } from './pages/SignInPage';
import { SignUpPage } from './pages/SignUpPage';
import { FinishPrompt } from './components/FinishPrompt';
import { ShareBook } from './share/ShareBook';
import { BookDetailModal } from './components/BookDetailModal';
import { readPendingClaim } from './api/giftsPublic';
import { OPEN_GIFT_EVENT } from './gift/openGift';
import { loadUsageAnalyticsPreference, trackSessionStart } from './api/analytics';

const GiftComposer = lazy(() => import('./gift/GiftComposer'));
const GiftsSentPage = lazy(() => import('./gift/GiftsSentPage'));

import {
  addToShelf,
  subscribeToShelves,
  getUserPreferences,
  getUserProfile,
  updateUserPreferences,
  subscribeToAuth,
} from './api';
import {
  Book,
  DiscoveryPreferences,
  ShelfType,
  UserPreferences,
  UserProfile,
  UserSession,
} from './api/types';

// Only personal areas need an account. Discover and book details are open to visitors.
const PROTECTED_TABS: NavTab[] = ['library', 'insights', 'settings', 'gifts'];

export default function App() {
  const [currentTab, setCurrentTab] = useState<NavTab>('home');
  const [returnTab, setReturnTab] = useState<NavTab>('home');

  // Real Auth state
  const [session, setSession] = useState<UserSession | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);

  // Shelf tracking state for live visual feedback
  const [savedBookIds, setSavedBookIds] = useState<Set<string>>(new Set());
  const [shelfMap, setShelfMap] = useState<Record<string, ShelfType>>({});

  // Discovery request continuity for visitors
  const [pendingQuery, setPendingQuery] = useState<string>('');

  const [preferences, setPreferences] = useState<UserPreferences>({
    shoppingRegion: 'India',
    pincode: '560001',
    bookLanguages: ['English', 'Hindi', 'Kannada', 'Tamil'],
    uiLanguage: 'English',
    theme: 'light',
  });

  const [discoveryPreferences, setDiscoveryPreferences] = useState<DiscoveryPreferences>({
    query: '',
    languages: ['English', 'Hindi', 'Kannada', 'Tamil'],
    fiction: 'either',
    mood: 'reflective',
    length: 'any',
    readingLevel: 'literary',
    avoidTopics: ['Violence', 'Cynicism'],
  });

  const [selectedBook, setSelectedBook] = useState<Book | null>(null);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);

  /** Book whose progress form Library should open, set by the unfinished-book reminder. */
  const [logBookId, setLogBookId] = useState<string | null>(null);

  // Gift a Mood
  const [giftComposer, setGiftComposer] = useState<{ bookId?: string } | null>(null);
  const [pendingGiftOpen, setPendingGiftOpen] = useState<{ bookId?: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [claimingGift, setClaimingGift] = useState(false);

  // Real-time shelves subscription across views
  useEffect(() => {
    const unsubShelves = subscribeToShelves((items) => {
      const ids = new Set<string>();
      const map: Record<string, ShelfType> = {};
      items.forEach((item) => {
        ids.add(item.bookId);
        map[item.bookId] = item.shelf;
      });
      setSavedBookIds(ids);
      setShelfMap(map);
    });

    return () => unsubShelves();
  }, []);

  // Enforce light theme only
  useEffect(() => {
    document.documentElement.classList.remove('dark');
    try {
      localStorage.removeItem('readmood_theme');
    } catch {
      // fallback
    }
  }, []);

  // Subscribe to real Firebase Auth
  useEffect(() => {
    const unsubscribe = subscribeToAuth((userSession, loading) => {
      setSession(userSession);
      setIsAuthLoading(loading);

      if (userSession) {
        // Respect the reader's analytics choice before the first event of the day.
        loadUsageAnalyticsPreference().then(() => trackSessionStart());
        // The account's own photo and name (an uploaded photo lives in Firestore, not in Auth).
        getUserProfile().then((p) => {
          if (!p) return;
          setSession((prev) =>
            prev && prev.uid === userSession.uid
              ? { ...prev, displayName: p.name || prev.displayName, photoURL: p.photoURL ?? prev.photoURL }
              : prev
          );
        });
        getUserPreferences().then((prefs) => {
          setPreferences(prefs);
          setDiscoveryPreferences((prev) => ({
            ...prev,
            languages: prefs.bookLanguages,
          }));
        });
      }
    });

    return () => unsubscribe();
  }, []);

  // Listen for platform profile updates
  useEffect(() => {
    const handleProfileUpdate = (e: Event) => {
      const customEvent = e as CustomEvent<UserProfile>;
      if (customEvent.detail) {
        setSession((prev) =>
          prev
            ? {
                ...prev,
                displayName: customEvent.detail.name || prev.displayName,
                photoURL:
                  customEvent.detail.photoURL !== undefined
                    ? customEvent.detail.photoURL
                    : prev.photoURL,
                username: customEvent.detail.username || prev.username,
                bio: customEvent.detail.bio ?? prev.bio,
              }
            : null
        );
      }
    };

    window.addEventListener('readmood:profile-updated', handleProfileUpdate);
    return () => {
      window.removeEventListener('readmood:profile-updated', handleProfileUpdate);
    };
  }, []);

  // ---- Gift a Mood: open the composer (signed in + verified email only)
  const openGiftComposer = useCallback(
    (bookId?: string) => {
      if (!session) {
        setPendingGiftOpen({ bookId });
        setNotice('Sign in to gift a book to a friend.');
        setCurrentTab('signin');
        return;
      }
      if (!session.emailVerified) {
        setNotice('Please verify your email address first. Check your inbox for the link, then try again.');
        return;
      }
      setGiftComposer({ bookId });
    },
    [session]
  );

  useEffect(() => {
    const onOpen = (e: Event) => openGiftComposer((e as CustomEvent<{ bookId?: string }>).detail?.bookId);
    window.addEventListener(OPEN_GIFT_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_GIFT_EVENT, onOpen);
  }, [openGiftComposer]);

  // Resume "Gift a mood" after signing in.
  useEffect(() => {
    if (session && pendingGiftOpen) {
      const { bookId } = pendingGiftOpen;
      setPendingGiftOpen(null);
      openGiftComposer(bookId);
    }
  }, [session, pendingGiftOpen, openGiftComposer]);

  // Recipient tapped "Add to my shelf" on /g/:id → sign up (if needed) → add with a "Gifted by" tag.
  useEffect(() => {
    if (isAuthLoading || claimingGift) return;
    const pending = readPendingClaim();
    const fromGiftLink = new URLSearchParams(window.location.search).get('gift') === 'claim';
    if (!pending) {
      if (fromGiftLink) window.history.replaceState(null, '', '/');
      return;
    }
    if (!session) {
      if (fromGiftLink) {
        window.history.replaceState(null, '', '/');
        setNotice(`Create a free account to keep the book ${pending.senderName} gifted you.`);
        setCurrentTab('signup');
      }
      return;
    }
    setClaimingGift(true);
    import('./api/gifts')
      .then(({ claimPendingGift }) => claimPendingGift(pending))
      .then((book) => {
        setSavedBookIds((prev) => new Set([...prev, book.id]));
        setNotice(`Added “${book.title}” to Want to read · Gifted by ${pending.senderName}`);
        setCurrentTab('library');
      })
      .catch(() => setNotice('We couldn’t add the gifted book just now. Please try the link again.'))
      .finally(() => setClaimingGift(false));
  }, [session, isAuthLoading, claimingGift]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  const handleUpdatePreferences = async (updates: Partial<UserPreferences>) => {
    const updated = await updateUserPreferences(updates);
    setPreferences(updated);
  };

  const handleNavigate = (tab: NavTab) => {
    // If route requires authentication and visitor is not logged in:
    if (PROTECTED_TABS.includes(tab) && !session) {
      setReturnTab(tab);
      setCurrentTab('signin');
      return;
    }

    setCurrentTab(tab);
  };

  const handleLogReading = (bookId: string) => {
    setLogBookId(bookId);
    setCurrentTab('library');
  };

  const handleSelectBook = (book: Book) => {
    setSelectedBook(book);
    setCurrentTab('detail');
  };

  const handleAddToShelf = async (book: Book, shelf: ShelfType = 'want_to_read') => {
    // Optimistic local update
    setSavedBookIds((prev) => new Set([...prev, book.id]));
    setShelfMap((prev) => ({ ...prev, [book.id]: shelf }));
    try {
      await addToShelf(book, shelf);
      // Kept on this device and moved into the account at sign-in (migrateLegacy.ts).
      if (!session) setNotice('Saved on this device. Create a free account to see your shelf.');
    } catch (err) {
      console.error('Failed to add book to shelf:', err);
    }
  };

  const handleDetailAddToShelf = async (bookId: string, shelf: ShelfType) => {
    // Optimistic local update
    setSavedBookIds((prev) => new Set([...prev, bookId]));
    setShelfMap((prev) => ({ ...prev, [bookId]: shelf }));
    try {
      const bookToPass = selectedBook?.id === bookId ? selectedBook : bookId;
      await addToShelf(bookToPass, shelf);
      if (!session) setNotice('Saved on this device. Create a free account to see your shelf.');
    } catch (err) {
      console.error('Failed to update shelf:', err);
    }
  };

  const handleNavigateToResults = (queryPrefs: DiscoveryPreferences) => {
    setDiscoveryPreferences(queryPrefs);
    // Visitors see results straight away; Discover shows a soft sign-up banner instead.
    setCurrentTab('home');
  };

  const handleAuthSuccess = (_newSession: UserSession) => {
    getUserPreferences().then((prefs) => {
      setPreferences(prefs);
      setDiscoveryPreferences((prev) => ({
        ...prev,
        languages: prefs.bookLanguages,
      }));
    });

    // If there was a pending query from Home, continue immediately to Discover
    if (pendingQuery) {
      setCurrentTab('home');
      setPendingQuery('');
      return;
    }

    // Otherwise return to the previously requested protected tab, or home
    if (returnTab && returnTab !== 'signin' && returnTab !== 'signup') {
      setCurrentTab(returnTab);
      setReturnTab('home');
      return;
    }

    setCurrentTab('home');
  };

  // Real initial session verification loading state
  if (isAuthLoading) {
    return (
      <div className="min-h-screen bg-[var(--color-paper)] text-[var(--color-ink)] flex flex-col items-center justify-center p-6">
        <div className="space-y-3 text-center max-w-sm animate-in fade-in duration-300">
          <p className="font-serif text-2xl font-bold tracking-tight">ReadMood</p>
          <div className="w-8 h-px bg-[#D9593D] mx-auto" />
          <p className="text-xs uppercase tracking-[0.08em] text-[var(--color-muted)]">
            Opening your library…
          </p>
        </div>
      </div>
    );
  }

  // Active view rendering
  const renderContent = () => {
    if (currentTab === 'signin') {
      return (
        <SignInPage
          onSuccess={handleAuthSuccess}
          onNavigateToSignUp={() => setCurrentTab('signup')}
          returnTabLabel={returnTab !== 'home' ? returnTab : undefined}
        />
      );
    }

    if (currentTab === 'signup') {
      return (
        <SignUpPage
          onSuccess={handleAuthSuccess}
          onNavigateToSignIn={() => setCurrentTab('signin')}
          pendingQuery={pendingQuery}
        />
      );
    }

    // Protected Route Gate: If not signed in, show SignInPage
    const isProtected = PROTECTED_TABS.includes(currentTab);
    if (isProtected && !session) {
      return (
        <SignInPage
          onSuccess={handleAuthSuccess}
          onNavigateToSignUp={() => setCurrentTab('signup')}
          returnTabLabel={currentTab}
        />
      );
    }

    switch (currentTab) {
      case 'home':
      case 'results':
        return (
          <HomePage
            userPreferences={preferences}
            initialPreferences={discoveryPreferences}
            savedBookIds={savedBookIds}
            onSelectBook={handleSelectBook}
            onAddToShelf={handleAddToShelf}
            isSignedIn={Boolean(session)}
            onCreateAccount={() => setCurrentTab('signup')}
            onLogReading={handleLogReading}
          />
        );

      case 'detail':
        return selectedBook ? (
          <BookDetailPage
            book={selectedBook}
            onBack={() => setCurrentTab('results')}
            onAddToShelf={handleDetailAddToShelf}
            currentShelf={shelfMap[selectedBook.id] || 'want_to_read'}
            isSaved={savedBookIds.has(selectedBook.id)}
          />
        ) : (
          <HomePage
            userPreferences={preferences}
            initialPreferences={discoveryPreferences}
            savedBookIds={savedBookIds}
            onNavigateToResults={handleNavigateToResults}
            onSelectBook={handleSelectBook}
            onAddToShelf={handleAddToShelf}
            isSignedIn={Boolean(session)}
            onCreateAccount={() => setCurrentTab('signup')}
            onLogReading={handleLogReading}
          />
        );

      case 'library':
        return (
          <LibraryPage
            onSelectBook={handleSelectBook}
            onGoToDiscover={() => setCurrentTab('home')}
            logBookId={logBookId}
            onLogOpened={() => setLogBookId(null)}
          />
        );

      case 'insights':
        return (
          <InsightsPage
            onSelectBook={handleSelectBook}
          />
        );

      case 'gifts':
        return (
          <Suspense fallback={<p className="text-sm text-[var(--color-muted)]">Loading gifts…</p>}>
            <GiftsSentPage onSendGift={() => openGiftComposer()} />
          </Suspense>
        );

      case 'settings':
        return (
          <SettingsPage
            preferences={preferences}
            session={session}
            onUpdatePreferences={handleUpdatePreferences}
            onProfileUpdated={(updated) => {
              setSession((prev) =>
                prev
                  ? {
                      ...prev,
                      displayName: updated.name || prev.displayName,
                      photoURL: updated.photoURL !== undefined ? updated.photoURL : prev.photoURL,
                      username: updated.username || prev.username,
                      bio: updated.bio ?? prev.bio,
                    }
                  : null
              );
            }}
            onSignOut={() => setCurrentTab('home')}
            onAccountDeleted={() => {
              setSession(null);
              setCurrentTab('home');
            }}
          />
        );

      default:
        return (
          <HomePage
            userPreferences={preferences}
            onNavigateToResults={handleNavigateToResults}
            onSelectBook={handleSelectBook}
            onAddToShelf={handleAddToShelf}
            isSignedIn={Boolean(session)}
            onCreateAccount={() => setCurrentTab('signup')}
            onLogReading={handleLogReading}
          />
        );
    }
  };

  return (
    <AppShell
      currentTab={currentTab}
      onNavigate={handleNavigate}
      session={session}
      preferences={preferences}
      onUpdatePreferences={handleUpdatePreferences}
    >
      {renderContent()}

      <BookDetailModal
        book={selectedBook}
        isOpen={isDetailModalOpen}
        onClose={() => setIsDetailModalOpen(false)}
        onAddToShelf={handleDetailAddToShelf}
        currentShelf={selectedBook ? shelfMap[selectedBook.id] || 'want_to_read' : 'want_to_read'}
        isSaved={selectedBook ? savedBookIds.has(selectedBook.id) : false}
      />

      <FinishPrompt />
      <ShareBook />

      {giftComposer && (
        <Suspense fallback={null}>
          <GiftComposer
            initialBookId={giftComposer.bookId}
            senderFirstName={session?.displayName ?? undefined}
            onClose={() => setGiftComposer(null)}
            onOpenGiftsSent={() => {
              setGiftComposer(null);
              setCurrentTab('gifts');
            }}
          />
        </Suspense>
      )}

      {notice && (
        <div
          role="status"
          className="fixed left-1/2 -translate-x-1/2 bottom-20 md:bottom-6 z-[80] max-w-[92vw] w-max px-4 py-3 rounded-[12px] bg-[#1B1A17] text-[#FFF8EF] text-sm shadow-lg"
        >
          {notice}
        </div>
      )}
    </AppShell>
  );
}
