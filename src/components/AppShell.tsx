import React, { useState, useEffect } from 'react';
import {
  Compass,
  Library as LibraryIcon,
  BarChart2,
  LogIn,
  WifiOff,
  User,
  Gift,
  Fingerprint,
} from 'lucide-react';
import { Logo } from './Logo';
import { SyncStatus } from './SyncStatus';
import { UserPreferences, UserSession } from '../api/types';
import { resendVerificationEmail } from '../api';

export type NavTab =
  | 'home'
  | 'results'
  | 'detail'
  | 'library'
  | 'insights'
  | 'settings'
  | 'signin'
  | 'signup'
  | 'gifts'
  | 'bookprint';

interface AppShellProps {
  currentTab: NavTab;
  onNavigate: (tab: NavTab) => void;
  session: UserSession | null;
  preferences: UserPreferences;
  onUpdatePreferences: (prefs: Partial<UserPreferences>) => void;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  currentTab,
  onNavigate,
  session,
  children,
}) => {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [resendStatus, setResendStatus] = useState<string | null>(null);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const handleResend = async () => {
    setResendStatus('Sending…');
    try {
      await resendVerificationEmail();
      setResendStatus('Sent');
      setTimeout(() => setResendStatus(null), 3000);
    } catch {
      setResendStatus('Failed');
      setTimeout(() => setResendStatus(null), 3000);
    }
  };

  // Signed out nav items vs Signed in nav items
  const navItems: { id: NavTab; label: string; icon: React.ReactNode }[] = session
    ? [
        {
          id: 'home',
          label: 'Discover',
          icon: <Compass className="w-5 h-5" strokeWidth={1.5} />,
        },
        {
          id: 'library',
          label: 'Library',
          icon: <LibraryIcon className="w-5 h-5" strokeWidth={1.5} />,
        },
        {
          id: 'insights',
          label: 'Insights',
          icon: <BarChart2 className="w-5 h-5" strokeWidth={1.5} />,
        },
        {
          id: 'bookprint',
          label: 'Bookprint',
          icon: <Fingerprint className="w-5 h-5" strokeWidth={1.5} />,
        },
        {
          id: 'gifts',
          label: 'Gifts',
          icon: <Gift className="w-5 h-5" strokeWidth={1.5} />,
        },
        {
          id: 'settings',
          label: 'Profile',
          icon: <User className="w-5 h-5" strokeWidth={1.5} />,
        },
      ]
    : [
        {
          id: 'home',
          label: 'Discover',
          icon: <Compass className="w-5 h-5" strokeWidth={1.5} />,
        },
        {
          id: 'signin',
          label: 'Sign in',
          icon: <LogIn className="w-5 h-5" strokeWidth={1.5} />,
        },
      ];

  return (
    <div className="min-h-screen bg-[var(--color-paper)] text-[var(--color-ink)] flex flex-col md:flex-row transition-colors">
      {/* Desktop Left Rail (>= 768px) */}
      <aside
        aria-label="Desktop Navigation"
        className="hidden md:flex flex-col justify-between w-64 lg:w-72 shrink-0 border-r border-[var(--color-line)] bg-[var(--color-card)] min-h-screen p-6 sticky top-0"
      >
        <div>
          {/* Logo */}
          <div className="mb-8 pl-1">
            <Logo onClick={() => onNavigate('home')} />
          </div>

          {/* Nav Links */}
          <nav className="space-y-1.5" aria-label="Main Navigation">
            {navItems.map((item) => {
              const isActive =
                currentTab === item.id || (item.id === 'home' && currentTab === 'detail');
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  className={`w-full flex items-center gap-3.5 px-3.5 py-3 rounded-[10px] text-sm font-medium transition-colors text-left cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--color-ink)] ${
                    isActive
                      ? 'bg-[var(--color-ink)] text-[var(--color-paper)] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : 'text-[var(--color-muted)] hover:text-[var(--color-ink)] hover:bg-[var(--color-ink)]/5'
                  }`}
                >
                  <span className="shrink-0">{item.icon}</span>
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Desktop Sidebar Footer: Account Info & Theme */}
        <div className="pt-6 border-t border-[var(--color-line)] space-y-3 text-xs text-[var(--color-muted)]">
          {session ? (
            <div className="flex items-center justify-between gap-2.5">
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                className="flex items-center gap-2.5 truncate text-left cursor-pointer group flex-1 min-w-0"
              >
                <div className="w-8 h-8 rounded-full overflow-hidden bg-[#2F6B4F]/15 border border-[var(--color-line)] flex items-center justify-center shrink-0">
                  {session.photoURL ? (
                    <img
                      src={session.photoURL}
                      alt={session.displayName || 'Reader'}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span className="font-serif font-bold text-xs text-[#2F6B4F]">
                      {(session.displayName || session.email || 'R')[0].toUpperCase()}
                    </span>
                  )}
                </div>
                <div className="truncate">
                  <p className="font-semibold text-[var(--color-ink)] truncate group-hover:text-[#D9593D] transition-colors">
                    {session.displayName || 'Reader'}
                  </p>
                  <p className="text-[11px] truncate opacity-75">{session.email}</p>
                </div>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                className="hover:text-[var(--color-ink)] underline cursor-pointer shrink-0 text-[11px]"
              >
                Profile
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between">
              <span className="text-[11px]">Visitor mode</span>
              <button
                type="button"
                onClick={() => onNavigate('signin')}
                className="text-[var(--color-ink)] font-semibold underline cursor-pointer"
              >
                Sign in
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 pb-20 md:pb-8">
        {/* Verification banner if email is unverified */}
        {session && !session.emailVerified && (
          <div className="bg-[var(--color-card)] border-b border-[var(--color-line)] px-4 sm:px-8 py-2 text-xs text-[var(--color-ink)] flex items-center justify-between gap-3">
            <p className="truncate">
              Verification email sent to <strong>{session.email}</strong>. You can keep using ReadMood while you wait.
            </p>
            <button
              type="button"
              onClick={handleResend}
              className="text-[#D9593D] font-medium underline shrink-0 hover:opacity-80 cursor-pointer"
            >
              {resendStatus || 'Resend'}
            </button>
          </div>
        )}

        {/* Offline indicator if browser loses network */}
        {!isOnline && (
          <div className="bg-[var(--color-card)] border-b border-[var(--color-line)] px-4 sm:px-8 py-1.5 text-xs text-[var(--color-muted)] flex items-center gap-2">
            <WifiOff className="w-3.5 h-3.5 text-[#D9593D]" />
            <span>Offline. Changes will sync when you reconnect.</span>
          </div>
        )}

        {/* Top Header Bar */}
        <header className="sticky top-0 z-40 bg-[var(--color-paper)]/95 backdrop-blur-xs border-b border-[var(--color-line)] px-4 sm:px-8 py-3.5 flex items-center justify-between gap-4">
          <div className="md:hidden">
            <Logo onClick={() => onNavigate('home')} />
          </div>

          <div className="hidden md:block">
            {/* Clean empty spacer */}
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {session && <SyncStatus />}
            {session ? (
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                className="w-8 h-8 rounded-full overflow-hidden bg-[#2F6B4F]/15 border border-[var(--color-line)] flex items-center justify-center shrink-0 cursor-pointer md:hidden hover:opacity-90"
                aria-label="View Profile"
              >
                {session.photoURL ? (
                  <img
                    src={session.photoURL}
                    alt={session.displayName || 'Reader'}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="font-serif font-bold text-xs text-[#2F6B4F]">
                    {(session.displayName || session.email || 'R')[0].toUpperCase()}
                  </span>
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onNavigate('signin')}
                className="text-xs font-semibold px-3 py-1.5 rounded-[8px] bg-[var(--color-ink)] text-[var(--color-paper)] hover:opacity-90 transition-opacity cursor-pointer md:hidden"
              >
                Sign in
              </button>
            )}
          </div>
        </header>

        {/* Page Container */}
        <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-8 py-6 sm:py-10">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Tab Bar */}
      <nav
        aria-label="Mobile Navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-50 bg-[var(--color-card)] border-t border-[var(--color-line)] px-1 py-1.5 flex items-center justify-around shadow-[0_-2px_8px_rgba(0,0,0,0.04)]"
      >
        {navItems.map((item) => {
          const isActive = currentTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              className={`flex flex-col items-center justify-center flex-1 min-w-0 max-w-[96px] min-h-[48px] py-1 rounded-[8px] transition-colors cursor-pointer select-none ${
                isActive
                  ? 'text-[#B8432A] font-medium'
                  : 'text-[var(--color-muted)] hover:text-[var(--color-ink)]'
              }`}
            >
              <span className="shrink-0 mb-0.5">{item.icon}</span>
              <span className="text-[10px] tracking-tight">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
};
