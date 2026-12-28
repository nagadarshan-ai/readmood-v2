import React, { useState } from 'react';
import { X } from 'lucide-react';

interface TermsPrivacyModalProps {
  isOpen: boolean;
  initialTab?: 'terms' | 'privacy';
  onClose: () => void;
}

export const TermsPrivacyModal: React.FC<TermsPrivacyModalProps> = ({
  isOpen,
  initialTab = 'terms',
  onClose,
}) => {
  const [tab, setTab] = useState<'terms' | 'privacy'>(initialTab);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-xs"
    >
      <div className="relative w-full max-w-xl max-h-[85vh] flex flex-col bg-[var(--color-card)] border border-[var(--color-line)] rounded-[12px] shadow-lg overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[var(--color-line)] flex items-center justify-between">
          <div className="flex gap-4">
            <button
              type="button"
              onClick={() => setTab('terms')}
              className={`font-serif text-base pb-1 cursor-pointer transition-colors ${
                tab === 'terms'
                  ? 'text-[var(--color-ink)] font-bold border-b-2 border-[#D9593D]'
                  : 'text-[var(--color-muted)] hover:text-[var(--color-ink)]'
              }`}
            >
              Terms of Service
            </button>
            <button
              type="button"
              onClick={() => setTab('privacy')}
              className={`font-serif text-base pb-1 cursor-pointer transition-colors ${
                tab === 'privacy'
                  ? 'text-[var(--color-ink)] font-bold border-b-2 border-[#D9593D]'
                  : 'text-[var(--color-muted)] hover:text-[var(--color-ink)]'
              }`}
            >
              Privacy Policy
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-[6px] text-[var(--color-muted)] hover:text-[var(--color-ink)] hover:bg-[var(--color-line)]/40 transition-colors"
            aria-label="Close"
          >
            <X className="w-5 h-5" strokeWidth={1.5} />
          </button>
        </div>

        {/* Content */}
        <div className="px-6 py-5 overflow-y-auto text-sm text-[var(--color-ink)] leading-relaxed space-y-4">
          {tab === 'terms' ? (
            <>
              <p className="font-serif text-lg text-[var(--color-ink)]">ReadMood Reader Agreement</p>
              <p className="text-[var(--color-muted)]">Last updated: October 2026</p>
              <p>
                ReadMood is designed for book lovers. By creating an account, you agree to use our
                discovery tools respectfully. We do not sell book copies directly; we provide
                independent literary recommendations, reading logs, and bookstore links.
              </p>
              <p>
                <strong>Your Content & Shelves:</strong> Notes, ratings, and reading milestones you
                create belong to you. We store them privately under your personal account.
              </p>
              <p>
                <strong>Account Safety:</strong> You are responsible for keeping your login
                credentials secure. You may delete your account and all associated shelf data at
                any time from Settings.
              </p>
            </>
          ) : (
            <>
              <p className="font-serif text-lg text-[var(--color-ink)]">Privacy & Data Protection</p>
              <p className="text-[var(--color-muted)]">Last updated: December 2026</p>
              <p>
                We believe reading is a quiet, personal practice. ReadMood never sells your data,
                tracks you across third-party websites, or displays advertising.
              </p>
              <p>
                <strong>What We Store:</strong> Your authentication email, book shelves, logged
                pages, and taste preferences. All records are isolated to your own secure database
                space.
              </p>
              <p>
                <strong>Who Helps Us Find Books:</strong> When you search, the mood you type, your
                filters and any topics you avoid are sent to Sarvam AI, which picks the books and
                translates. When you ask for gift ideas, what you write about your friend is sent
                too, unless it suggests they are in crisis. The titles it picks are then looked up in
                Google Books and Open Library. To fill the rows picked for you, Sarvam AI also gets the
                title of the last book you enjoyed, books you marked “Not my mood”, and the kind of book
                that helped you with a mood. We don’t send them your name, email or account.
              </p>
              <p>
                <strong>Reading Reminders:</strong> If you turn them on, we store your daily target and the
                address your browser gives us for notifications. Reminders reach you through your browser
                maker’s service (such as Google, Apple or Mozilla), encrypted so that only your browser can
                read them. Turning them off or deleting your account removes that address.
              </p>
              <p>
                <strong>Google Calendar:</strong> If you add your reading time, Google asks your permission and
                ReadMood makes one calendar, “ReadMood reading time”. We can change only that calendar and can’t see
                your others. We store its id, the time and the minutes, but not your permission, and we share none of
                it. “Remove from calendar” deletes it. If you delete your account first, delete that calendar in
                Google Calendar yourself.
              </p>
              <p>
                <strong>Deletion:</strong> When you delete your account, every shelf item, progress
                log, and taste card is permanently purged from our servers.
              </p>
              <p>
                <strong>Speaking Your Mood:</strong> If you press Speak, your recording is sent to
                Sarvam AI, which turns it into text. ReadMood doesn’t keep the recording. If you
                press Listen, the book’s title and the reason shown are sent to be read aloud. Sarvam AI
                handles all of this under its own data policy.
              </p>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3 border-t border-[var(--color-line)] bg-[var(--color-paper)] flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-medium rounded-[8px] border border-[var(--color-line)] hover:bg-[var(--color-card)] text-[var(--color-ink)] transition-colors cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
