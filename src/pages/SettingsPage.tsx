import React, { useState, useEffect, useRef } from 'react';
import { SectionHeader } from '../components/SectionHeader';
import { Button } from '../components/Button';
import { LANGUAGES, languageLabel } from '../../shared/languages.ts';
import { BookLanguage, UserPreferences, UserProfile, UserSession } from '../api/types';
import {
  signOutUser,
  getUserProfile,
  updateUserProfile,
} from '../api';
import { resizeImageToDataUrl } from '../utils/image';
import { GenreSelectDropdown } from '../components/GenreSelectDropdown';
import { MoodMemorySettingsCard } from '../components/MoodMemorySettingsCard';
import { ReminderCard } from '../components/ReminderCard';
import { UsageAnalyticsCard } from '../components/UsageAnalyticsCard';
import {
  LogOut,
  Camera,
  Check,
  MapPin,
  Globe,
  Target,
  ShieldCheck,
  Mail,
} from 'lucide-react';
import { errorSummary } from '../../shared/redact.ts';
import { NumberField } from '../components/NumberField';
import { BIO_MAX, clampInt, LOCATION_MAX, MAX_ANNUAL_BOOKS, PROFILE_NAME_MAX } from '../../shared/limits.ts';

interface SettingsPageProps {
  preferences: UserPreferences;
  session: UserSession | null;
  onUpdatePreferences: (updates: Partial<UserPreferences>) => void;
  onSignOut: () => void;
  onAccountDeleted?: () => void;
  onProfileUpdated?: (profile: UserProfile) => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  session,
  onSignOut,
  onProfileUpdated,
}) => {
  // Standardized Profile Fields
  const [name, setName] = useState('');
  const [bio, setBio] = useState('');
  const [location, setLocation] = useState('');
  const [primaryLanguage, setPrimaryLanguage] = useState<BookLanguage>('English');
  const [favoriteGenre, setFavoriteGenre] = useState('Literary Fiction');
  const [annualGoal, setAnnualGoal] = useState<number>(12);
  const [goalNotice, setGoalNotice] = useState<string | null>(null);
  const [photoURL, setPhotoURL] = useState<string | null>(null);

  // Status & loading indicators
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Load existing profile from Firestore/Auth
  useEffect(() => {
    let isMounted = true;
    async function load() {
      if (!session) return;
      try {
        const prof = await getUserProfile();
        if (isMounted && prof) {
          setName(prof.name || session.displayName || '');
          setBio(prof.bio || '');
          setLocation(prof.location || '');
          setPrimaryLanguage(prof.primaryLanguage || 'English');
          setFavoriteGenre(prof.favoriteGenre || 'Literary Fiction');
          setAnnualGoal(clampInt(prof.annualGoal || 12, 1, MAX_ANNUAL_BOOKS, 12));
          setPhotoURL(prof.photoURL || session.photoURL || null);
        }
      } catch (err) {
        console.warn('Failed to load profile:', errorSummary(err));
      }
    }
    load();
    return () => {
      isMounted = false;
    };
  }, [session]);

  // Handle custom image upload with high-res square crop
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploadingImage(true);
    setImageError(null);
    setSaveSuccess(false);

    try {
      if (file.size > 15 * 1024 * 1024) {
        throw new Error('Image exceeds 15MB. Please choose a smaller photo.');
      }
      // Process at 512px high-res centered crop for razor-sharp quality
      const dataUrl = await resizeImageToDataUrl(file, 512, 0.94);
      setPhotoURL(dataUrl);
    } catch (err) {
      setImageError((err as Error).message || 'Failed to process image.');
    } finally {
      setIsUploadingImage(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRemovePhoto = () => {
    setPhotoURL(null);
    setImageError(null);
    setSaveSuccess(false);
  };

  const handleSaveProfile = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!session) return;

    setIsSaving(true);
    setSaveError(null);
    setSaveSuccess(false);

    try {
      const cleanName = name.trim();
      const updated = await updateUserProfile({
        name: cleanName,
        username: cleanName.toLowerCase().replace(/[^a-z0-9_]/g, '_') || 'reader',
        bio: bio.trim(),
        location: location.trim(),
        primaryLanguage,
        favoriteGenre: favoriteGenre.trim(),
        annualGoal: annualGoal,
        photoURL,
      });

      setSaveSuccess(true);
      if (onProfileUpdated) onProfileUpdated(updated);
      setTimeout(() => setSaveSuccess(false), 3000);
    } catch (err) {
      setSaveError((err as Error).message || 'Failed to save changes. Please try again.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await signOutUser();
      onSignOut();
    } catch (err) {
      if ((err as Error)?.name === 'UnsyncedChangesError') {
        if (window.confirm(`${(err as Error).message}\n\nSign out anyway?`)) {
          await signOutUser({ force: true }).then(onSignOut, (e) => setSaveError((e as Error).message));
        }
        return;
      }
      setSaveError((err as Error).message);
    }
  };

  const initials = (name || session?.displayName || session?.email || 'R')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="space-y-8 animate-in fade-in duration-200">
      <SectionHeader
        title="Public Profile"
        subtitle="Manage your personal reader identity, photo, and reading preferences."
      />

      {session ? (
        <form onSubmit={handleSaveProfile} className="space-y-6">
          {/* Main Profile Card */}
          <div className="rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-6 sm:p-8 space-y-8 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
            {/* Top Notifications */}
            {saveSuccess && (
              <div className="p-3.5 rounded-[8px] bg-[#2F6B4F]/10 border border-[#2F6B4F]/25 text-xs text-[#2F6B4F] flex items-center justify-between font-medium">
                <span className="flex items-center gap-2">
                  <Check className="w-4 h-4" />
                  Profile updated successfully.
                </span>
                <span className="text-[11px] opacity-75">Saved to Firestore</span>
              </div>
            )}

            {saveError && (
              <div className="p-3.5 rounded-[8px] bg-[#D9593D]/10 border border-[#D9593D]/25 text-xs text-[#D9593D]">
                {saveError}
              </div>
            )}

            {imageError && (
              <div className="p-3.5 rounded-[8px] bg-[#D9593D]/10 border border-[#D9593D]/25 text-xs text-[#D9593D]">
                {imageError}
              </div>
            )}

            {/* Profile Photo Section */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6 pb-8 border-b border-[var(--color-line)]">
              <div className="flex items-center gap-5">
                {/* Circular Avatar */}
                <div className="relative group shrink-0">
                  <div className="w-24 h-24 rounded-full overflow-hidden border-2 border-[var(--color-line)] bg-[var(--color-paper)] flex items-center justify-center shadow-xs">
                    {photoURL ? (
                      <img
                        src={photoURL}
                        alt={name || 'Avatar'}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full bg-[#2F6B4F]/10 text-[#2F6B4F] flex items-center justify-center font-serif font-bold text-2xl tracking-wider select-none">
                        {initials}
                      </div>
                    )}
                  </div>

                  {/* Corner Camera Action Badge */}
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    aria-label="Upload photo"
                    className="absolute bottom-0 right-0 w-8 h-8 rounded-full bg-[var(--color-card)] border border-[var(--color-line)] text-[var(--color-ink)] flex items-center justify-center shadow-sm hover:bg-[var(--color-paper)] transition-colors cursor-pointer"
                  >
                    <Camera className="w-4 h-4" />
                  </button>
                </div>

                {/* Details & Actions */}
                <div className="space-y-1.5">
                  <h4 className="font-serif text-base font-bold text-[var(--color-ink)]">
                    Profile Photo
                  </h4>
                  <p className="text-xs text-[var(--color-muted)] leading-relaxed">
                    JPG, PNG, or WebP. Centered square recommended.
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleFileChange}
                      className="hidden"
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={isUploadingImage}
                      isLoading={isUploadingImage}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      {isUploadingImage ? 'Uploading…' : 'Upload photo'}
                    </Button>

                    {photoURL && (
                      <button
                        type="button"
                        onClick={handleRemovePhoto}
                        className="text-xs text-[var(--color-muted)] hover:text-[#D9593D] px-2 py-1 transition-colors cursor-pointer"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Status Indicator */}
              <div className="hidden sm:flex flex-col items-end text-right">
                <span className="text-[11px] uppercase tracking-wider font-semibold text-[var(--color-muted)]">
                  Reader Account
                </span>
                <span className="text-xs font-mono text-[var(--color-ink)] mt-0.5">
                  {session.email}
                </span>
              </div>
            </div>

            {/* Standard Profile Fields Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Field 1: Full Name */}
              <div className="space-y-2">
                <label
                  htmlFor="profile-name"
                  className="block text-xs uppercase tracking-wider font-semibold text-[var(--color-muted)]"
                >
                  Full Name
                </label>
                <input
                  id="profile-name"
                  type="text"
                  maxLength={PROFILE_NAME_MAX}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Maya Sen"
                  className="w-full rounded-[8px] border border-[var(--color-line)] bg-[var(--color-paper)] px-3.5 py-2.5 text-sm text-[var(--color-ink)] placeholder-[var(--color-muted)]/60 focus:outline-none focus:border-[var(--color-ink)] transition-colors"
                />
              </div>

              {/* Field 2: Location / City */}
              <div className="space-y-2">
                <label
                  htmlFor="profile-location"
                  className="block text-xs uppercase tracking-wider font-semibold text-[var(--color-muted)]"
                >
                  Location / City
                </label>
                <div className="relative flex items-center">
                  <span className="absolute left-3 text-[var(--color-muted)] pointer-events-none">
                    <MapPin className="w-4 h-4" />
                  </span>
                  <input
                    id="profile-location"
                    type="text"
                    maxLength={LOCATION_MAX}
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="e.g. Bengaluru, India"
                    className="w-full rounded-[8px] border border-[var(--color-line)] bg-[var(--color-paper)] pl-9 pr-3.5 py-2.5 text-sm text-[var(--color-ink)] placeholder-[var(--color-muted)]/60 focus:outline-none focus:border-[var(--color-ink)] transition-colors"
                  />
                </div>
              </div>

              {/* Field 3: Primary Reading Language */}
              <div className="space-y-2">
                <label
                  htmlFor="profile-language"
                  className="block text-xs uppercase tracking-wider font-semibold text-[var(--color-muted)]"
                >
                  Primary Reading Language
                </label>
                <div className="relative flex items-center">
                  <span className="absolute left-3 text-[var(--color-muted)] pointer-events-none">
                    <Globe className="w-4 h-4" />
                  </span>
                  <select
                    id="profile-language"
                    value={primaryLanguage}
                    onChange={(e) => setPrimaryLanguage(e.target.value as BookLanguage)}
                    className="w-full rounded-[8px] border border-[var(--color-line)] bg-[var(--color-paper)] pl-9 pr-3.5 py-2.5 text-sm text-[var(--color-ink)] focus:outline-none focus:border-[var(--color-ink)] transition-colors appearance-none cursor-pointer"
                  >
                    {LANGUAGES.map((l) => (
                      <option key={l.name} value={l.name}>
                        {languageLabel(l)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Field 4: Annual Reading Goal */}
              <div className="space-y-2">
                <label
                  htmlFor="profile-goal"
                  className="block text-xs uppercase tracking-wider font-semibold text-[var(--color-muted)]"
                >
                  Annual Reading Goal (Books)
                </label>
                <div className="relative flex items-center">
                  <span className="absolute left-3 text-[var(--color-muted)] pointer-events-none">
                    <Target className="w-4 h-4" />
                  </span>
                  <NumberField
                    id="profile-goal"
                    required
                    min={1}
                    max={MAX_ANNUAL_BOOKS}
                    value={annualGoal}
                    onChange={setAnnualGoal}
                    limitMessage={`The most is ${MAX_ANNUAL_BOOKS} books a year.`}
                    onLimit={setGoalNotice}
                    className="w-full rounded-[8px] border border-[var(--color-line)] bg-[var(--color-paper)] pl-9 pr-3.5 py-2.5 text-sm text-[var(--color-ink)] focus:outline-none focus:border-[var(--color-ink)] transition-colors"
                  />
                </div>
                <span role="status" className={`block text-[11px] ${goalNotice ? 'text-[#B8472C]' : 'text-[var(--color-muted)]'}`}>
                  {goalNotice || `Limit: 1 to ${MAX_ANNUAL_BOOKS} books per year`}
                </span>
              </div>

              {/* Field 5: Favorite Literary Genres (Grouped Dropdown) */}
              <div className="md:col-span-2">
                <GenreSelectDropdown
                  value={favoriteGenre}
                  onChange={setFavoriteGenre}
                />
              </div>

              {/* Field 6: Bio / About Me */}
              <div className="space-y-2 md:col-span-2">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="profile-bio"
                    className="block text-xs uppercase tracking-wider font-semibold text-[var(--color-muted)]"
                  >
                    Short Bio
                  </label>
                  <span className="text-[11px] text-[var(--color-muted)] font-mono">
                    {bio.length}/{BIO_MAX}
                  </span>
                </div>
                <textarea
                  id="profile-bio"
                  rows={3}
                  maxLength={BIO_MAX}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Share a short note about your reading tastes, current interests, or reading habits..."
                  className="w-full rounded-[8px] border border-[var(--color-line)] bg-[var(--color-paper)] p-3 text-sm text-[var(--color-ink)] placeholder-[var(--color-muted)]/60 focus:outline-none focus:border-[var(--color-ink)] transition-colors resize-none leading-relaxed"
                />
              </div>
            </div>

            {/* Form Actions Footer */}
            <div className="flex items-center justify-between pt-6 border-t border-[var(--color-line)]">
              <p className="text-xs text-[var(--color-muted)]">
                Changes will be reflected across your reading dashboard and shelves.
              </p>
              <Button
                type="submit"
                variant="primary"
                size="md"
                isLoading={isSaving}
                icon={<Check className="w-4 h-4" />}
              >
                {isSaving ? 'Saving changes…' : 'Save changes'}
              </Button>
            </div>
          </div>

          <ReminderCard />

          {/* Mood Memory: prompts, explainer, delete mood data */}
          <MoodMemorySettingsCard />
          <UsageAnalyticsCard />

          {/* Account & Session Card */}
          <div className="rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h4 className="font-serif text-base font-bold text-[var(--color-ink)]">
                Account Credentials
              </h4>
              <div className="flex items-center gap-2 text-xs text-[var(--color-muted)]">
                <span className="font-mono">{session.email}</span>
                <span>•</span>
                {session.emailVerified ? (
                  <span className="inline-flex items-center gap-1 text-[#2F6B4F] font-medium">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Verified
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[#E8B431]">
                    <Mail className="w-3.5 h-3.5" />
                    Unverified
                  </span>
                )}
              </div>
            </div>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleSignOut}
              icon={<LogOut className="w-3.5 h-3.5" />}
            >
              Sign out
            </Button>
          </div>
        </form>
      ) : (
        <div className="rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-8 text-center space-y-3">
          <h3 className="font-serif text-lg font-bold text-[var(--color-ink)]">
            Reader session inactive
          </h3>
          <p className="text-xs text-[var(--color-muted)] max-w-sm mx-auto">
            Please sign in to customize your reader profile, upload an avatar, and synchronize your reading goals.
          </p>
        </div>
      )}
    </div>
  );
};
