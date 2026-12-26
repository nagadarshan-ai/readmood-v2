import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Fingerprint } from 'lucide-react';
import { subscribeToReadingSessions, subscribeToShelves } from '../api';
import { bookprintUrl, deleteBookprint, listBookprints } from '../api/bookprints';
import { getLastDiscoverMood } from '../api/discoverSettings';
import type { ReadingSession, ShelfItem, UserSession } from '../api/types';
import { EmptyState } from '../components/EmptyState';
import {
  BOOKPRINT_KINDS,
  bookprintMessage,
  linkText,
  messageWords,
  MESSAGE_LANGUAGES,
  PLATFORMS,
  postHref,
  THOUGHTS_MAX,
  WIDE_PICTURE,
  type Bookprint,
  type BookprintBook,
  type BookprintKind,
  type BookprintLink,
  type MessageLanguage,
  type Platform,
} from '../../shared/bookprint.ts';
import { countedBookMinutes } from '../../shared/limits.ts';
import { isMoodId, MOODS, type MoodId } from '../../shared/moodMemory/moods.ts';
import { drawBookprint, loadCover } from './draw';
import { copyPicture, copyText, PASTE_KEYS, sharesPictures, showPasteStep } from './posting';
import { readerFacts } from './readerFacts';

const KINDS: Record<BookprintKind, { label: string; color: string; ink: string }> = {
  mood: { label: 'A book for my mood', color: '#D9593D', ink: '#1B1A17' },
  finished: { label: 'A book I finished', color: '#E8B431', ink: '#1B1A17' },
  reader: { label: 'Me as a reader', color: '#1F3A5F', ink: '#FFFDF8' },
};

const PLATFORM_COLOR: Record<Platform, string> = {
  WhatsApp: '#1B7A43',
  Instagram: '#A32C6D',
  LinkedIn: '#0A5CAF',
  X: '#1B1A17',
};

const RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)] focus-visible:ring-offset-2';
const FIELD = `w-full min-h-[44px] px-3 rounded-[10px] text-base sm:text-sm bg-[var(--color-card)] border border-[var(--color-line)] ${RING}`;

function toPrintBook({ book, totalPages }: ShelfItem & { book: NonNullable<ShelfItem['book']> }): BookprintBook {
  const { title, authors, coverUrl, isbn, coverBgColor, coverTextColor } = book;
  // A guessed page count is left out.
  return { title, authors, coverUrl, isbn, coverBgColor, coverTextColor, pages: book.pagesEstimated ? null : totalPages || null };
}

type WithBook = Parameters<typeof toPrintBook>[0];

const newestFirst = (a: ShelfItem, b: ShelfItem) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '');

/** The mood logged with this book, or else the last one searched for. The reader can change it. */
function likelyMood(bookId: string, sessions: ReadingSession[]): MoodId | null {
  const logged = sessions
    .filter((s) => s.bookId === bookId && s.moodBefore)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]?.moodBefore;
  const last = logged ?? getLastDiscoverMood()?.mood;
  return isMoodId(last) ? last : null;
}

interface Pictures {
  key: string;
  wide: File;
  tall: File;
  url: string;
}

interface Posted {
  platform: Platform;
  heading?: string;
  text: string;
  /** Offered on computers, where the picture isn't put in the post for them. */
  save?: boolean;
  /** Set when the browser blocked the new window. */
  open?: string;
}

const Switch: React.FC<{ label: string; on: boolean; onChange: (on: boolean) => void }> = ({ label, on, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    onClick={() => onChange(!on)}
    className={`w-full min-h-[44px] flex items-center justify-between gap-3 text-sm font-semibold text-left cursor-pointer rounded ${RING}`}
  >
    {label}
    <span aria-hidden="true" className={`relative shrink-0 w-[46px] h-[26px] rounded-full transition-colors ${on ? 'bg-[#2F6B4F]' : 'bg-[#8A8375]'}`}>
      <span className={`absolute top-[2px] w-[22px] h-[22px] rounded-full bg-[#FFFDF8] transition-[left] ${on ? 'left-[22px]' : 'left-[2px]'}`} />
    </span>
  </button>
);

const BookprintTab: React.FC<{ session: UserSession; onGoToDiscover: () => void }> = ({ session, onGoToDiscover }) => {
  const [shelves, setShelves] = useState<ShelfItem[]>([]);
  const [sessions, setSessions] = useState<ReadingSession[]>([]);
  const [kind, setKind] = useState<BookprintKind>('mood');
  const [bookIds, setBookIds] = useState<Partial<Record<BookprintKind, string>>>({});
  const [moods, setMoods] = useState<Record<string, MoodId | null>>({});
  const [showMood, setShowMood] = useState(true);
  const [showTime, setShowTime] = useState(true);
  const [showNumbers, setShowNumbers] = useState(true);
  const [showName, setShowName] = useState(false);
  const [language, setLanguage] = useState<MessageLanguage>('en');
  /** By design and book, so words about one book never go out with another. */
  const [thoughts, setThoughts] = useState<Record<string, string>>({});
  const [pictures, setPictures] = useState<Pictures | null>(null);
  const [failedKey, setFailedKey] = useState('');
  const [links, setLinks] = useState<BookprintLink[]>([]);
  const [busy, setBusy] = useState<Platform | null>(null);
  const [posted, setPosted] = useState<Posted | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [linksNote, setLinksNote] = useState('');

  useEffect(() => {
    const stop = [subscribeToShelves((items) => setShelves(items || [])), subscribeToReadingSessions((s) => setSessions(s || []))];
    return () => stop.forEach((off) => off());
  }, []);

  useEffect(() => {
    listBookprints().then(setLinks, () => setLinksNote('We couldn’t load your links. Please open this page again.'));
  }, []);

  const withBook = useMemo(() => shelves.filter((s): s is WithBook => Boolean(s.book)).sort(newestFirst), [shelves]);
  const choices = useMemo(
    () =>
      kind === 'reader'
        ? []
        : withBook.filter((s) =>
            kind === 'finished'
              ? s.shelf === 'finished'
              : // "ReadMood recommended" wouldn't be true for these.
                !s.bookId.startsWith('custom-book-') && !s.giftedBy && s.finishedHow !== 'read_earlier'
          ),
    [withBook, kind]
  );
  const item = choices.find((s) => s.bookId === bookIds[kind]) ?? choices[0];
  const facts = useMemo(() => readerFacts(shelves, sessions), [shelves, sessions]);
  const firstName = session.displayName?.trim().split(/\s+/)[0] || null;
  const itemMood = item ? (item.bookId in moods ? moods[item.bookId] : likelyMood(item.bookId, sessions)) : null;

  const print = useMemo<Bookprint | null>(() => {
    const name = showName ? firstName : null;
    if (kind === 'reader') {
      if (!facts.books && !facts.minutes) return null;
      return {
        kind,
        name,
        books: showNumbers ? facts.books || null : null,
        minutes: showNumbers ? facts.minutes || null : null,
        mood: showMood ? facts.mood : null,
        languages: facts.languages,
      };
    }
    if (!item) return null;
    const book = toPrintBook(item);
    if (kind === 'mood') return { kind, name, book, mood: showMood ? itemMood : null };
    const earlier = item.finishedHow === 'read_earlier';
    const minutes = earlier ? null : countedBookMinutes(item, sessions) || null;
    return { kind, name, book, minutes: showTime ? minutes : null, earlier };
  }, [kind, item, itemMood, facts, sessions, firstName, showMood, showTime, showNumbers, showName]);

  const key = print ? JSON.stringify(print) : '';
  const thoughtsKey = `${kind}:${item?.bookId ?? ''}`;
  const myThoughts = thoughts[thoughtsKey] ?? '';
  const words = print && messageWords(print, language);
  const message = print ? bookprintMessage(print, language, myThoughts) : '';
  const ready = pictures?.key === key ? pictures : null;

  useEffect(() => {
    if (!key) return;
    const current: Bookprint = JSON.parse(key);
    let active = true;
    let url = '';
    (async () => {
      const cover = current.kind === 'reader' ? null : await loadCover(current.book);
      // PNG for the wide one, because it is also copied.
      const wide = await drawBookprint(current, session.uid, 'wide', cover, 'image/png');
      const tall = await drawBookprint(current, session.uid, 'tall', cover, 'image/jpeg');
      if (!active) return;
      url = URL.createObjectURL(wide);
      setPictures({ key, wide: new File([wide], 'bookprint.png', { type: wide.type }), tall: new File([tall], 'bookprint.jpg', { type: tall.type }), url });
    })().catch((err) => {
      console.error('Bookprint failed:', err);
      if (active) setFailedKey(key);
    });
    setPosted(null);
    setError('');
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [key, session.uid]);

  /** Phones: the share menu puts the picture itself in the post. */
  const postFromPhone = async (platform: Platform, file: File) => {
    // Started before the share menu, which takes the focus away.
    const copying = copyText(message);
    // iPhones can drop the picture when text comes with it.
    await navigator.share({ files: [file], ...(/Android/i.test(navigator.userAgent) ? { text: message } : {}) });
    setPosted({
      platform,
      heading: 'Your picture is on its way',
      text: (await copying)
        ? 'Message copied. If it’s missing from your post, press and hold there, then tap Paste.'
        : 'If your message is missing from the post, use Copy message below.',
    });
  };

  const downloadForInstagram = async ({ tall }: Pictures) => {
    // Copied before the new tab opens, because only the page in front can copy.
    const copied = await copyText(message);
    const url = URL.createObjectURL(tall);
    Object.assign(document.createElement('a'), { href: url, download: tall.name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    const opened = window.open('https://www.instagram.com/', '_blank');
    if (opened) opened.opener = null;
    setPosted({
      platform: 'Instagram',
      text: `The tall picture is in your downloads. Add it to a new post. ${copied ? 'Message copied. Paste it there.' : 'We couldn’t copy the message. Please use Copy message below.'}`,
      open: opened ? undefined : 'https://www.instagram.com/',
    });
  };

  /**
   * Computers: no site lets a web page attach a picture to a post. So the picture is copied,
   * the site opens with the message written, and the reader pastes.
   */
  const openWithMessage = async (platform: Exclude<Platform, 'Instagram'>, { wide, url }: Pictures) => {
    const pasteable = await copyPicture(wide);
    const href = postHref(platform, message);
    // Opened within the tap, or the browser blocks it.
    const opened = window.open(pasteable ? '' : href, '_blank');
    const shown = opened && pasteable ? showPasteStep(opened, platform, url) : null;
    if (opened) opened.opener = null;
    await shown;
    if (shown && !opened?.closed) opened?.location.replace(href);
    const send = platform === 'WhatsApp' ? 'press Send' : 'press Post';
    const start = platform === 'WhatsApp' ? 'Choose a chat, click in the message' : 'Click in the post';
    setPosted({
      platform,
      text: pasteable
        ? `Your picture is copied. ${start} and press ${PASTE_KEYS} to add it, then ${send}.`
        : `We couldn’t copy the picture. Save it here and add it to the post, then ${send}.`,
      save: true,
      open: opened ? undefined : href,
    });
  };

  const post = async (platform: Platform) => {
    if (!ready || busy) return;
    setBusy(platform);
    setError('');
    setPosted(null);
    setCopied(false);
    try {
      if (sharesPictures(ready.wide)) await postFromPhone(platform, platform === 'Instagram' ? ready.tall : ready.wide);
      else if (platform === 'Instagram') await downloadForInstagram(ready);
      else await openWithMessage(platform, ready);
    } catch (err) {
      // Closing the phone's share menu is not an error.
      if ((err as Error)?.name !== 'AbortError') setError((err as Error)?.message || 'That didn’t work. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  const turnOff = async (id: string) => {
    setLinksNote('');
    try {
      await deleteBookprint(id);
      setLinks((before) => before.filter((l) => l.id !== id));
      setLinksNote('Link turned off. It can take five minutes to stop everywhere.');
    } catch (err) {
      setLinksNote((err as Error).message);
    }
  };

  const copyMessage = async () => setCopied(await copyText(message));

  return (
    <div className="space-y-6">
      <div className="flex flex-col-reverse gap-5 lg:flex-row lg:items-start lg:justify-between lg:gap-8">
        <div className="lg:pt-8">
          <h1 className="font-serif text-[32px] lg:text-[42px] leading-[1.05] font-bold">Make a Bookprint</h1>
          <p className="mt-2 text-base text-[var(--color-muted)]">A picture made from your book, your mood and your pages.</p>
        </div>
        <div role="group" aria-label="Choose a design" className="flex justify-center items-start gap-2.5 sm:gap-4 h-[128px] border-t-[5px] border-[var(--color-ink)] shrink-0">
          {BOOKPRINT_KINDS.map((k) => {
            const { label, color, ink } = KINDS[k];
            const selected = k === kind;
            return (
              <button
                key={k}
                type="button"
                aria-pressed={selected}
                onClick={() => setKind(k)}
                style={{ background: color, color: ink, clipPath: 'polygon(0 0, 100% 0, 100% 100%, 50% calc(100% - 18px), 0 100%)' }}
                className={`w-[104px] sm:w-[128px] px-2 pt-3 flex flex-col items-center gap-1.5 text-center text-sm sm:text-base leading-tight font-semibold cursor-pointer transition-[height] motion-reduce:transition-none focus-visible:outline-none focus-visible:underline focus-visible:decoration-2 focus-visible:underline-offset-4 ${selected ? 'h-[128px]' : 'h-[96px]'}`}
              >
                {label}
                {selected && <Check className="w-5 h-5" strokeWidth={2.5} aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      </div>

      {!print ? (
        <EmptyState
          icon={<Fingerprint className="w-6 h-6" strokeWidth={1.5} />}
          title={kind === 'mood' ? 'Find a book first' : kind === 'finished' ? 'No finished books yet' : 'Nothing to show yet'}
          description={
            kind === 'mood'
              ? 'Tell ReadMood how you feel and save a book you like. Then you can make its Bookprint here.'
              : kind === 'finished'
                ? 'When you finish a book, its Bookprint will be ready here.'
                : 'Finish a book or log some reading time, and your reader’s Bookprint will be ready here.'
          }
          actionLabel="Find a book"
          onAction={onGoToDiscover}
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,560px)_minmax(0,1fr)] lg:gap-10 items-start">
          <div className="space-y-3">
            <div
              className="rounded-[10px] overflow-hidden bg-[var(--color-line)]/60"
              style={{ aspectRatio: `${WIDE_PICTURE.width} / ${WIDE_PICTURE.height}` }}
            >
              {ready ? (
                <img src={ready.url} alt={`Your Bookprint: ${KINDS[kind].label}`} className="w-full h-full" />
              ) : (
                <p role="status" className="h-full flex items-center justify-center p-4 text-center text-sm text-[var(--color-muted)]">
                  {failedKey === key ? 'We couldn’t make the picture. Please try another book.' : 'Making your Bookprint…'}
                </p>
              )}
            </div>
            <p className="text-sm text-[var(--color-muted)]">This is the picture in your post. Instagram gets a tall one.</p>
          </div>

          <div className="space-y-4 min-w-0">
            {item && (
              <div className="space-y-1.5">
                <label htmlFor="bookprint-book" className="block text-sm font-semibold">Book</label>
                <select id="bookprint-book" value={item.bookId} onChange={(e) => setBookIds({ ...bookIds, [kind]: e.target.value })} className={FIELD}>
                  {choices.map((s) => (
                    <option key={s.bookId} value={s.bookId}>{s.book.title}</option>
                  ))}
                </select>
              </div>
            )}

            <div className="divide-y divide-[var(--color-line)] border-y border-[var(--color-line)]">
              {kind === 'reader' && <Switch label="Show my numbers" on={showNumbers} onChange={setShowNumbers} />}
              {(kind === 'mood' || (kind === 'reader' && facts.mood)) && <Switch label="Show my mood" on={showMood} onChange={setShowMood} />}
              {kind === 'mood' && item && showMood && (
                <div className="py-2 flex items-center gap-3">
                  <label htmlFor="bookprint-mood" className="text-sm shrink-0">I felt</label>
                  <select
                    id="bookprint-mood"
                    value={itemMood ?? ''}
                    onChange={(e) => setMoods({ ...moods, [item.bookId]: isMoodId(e.target.value) ? e.target.value : null })}
                    className={FIELD}
                  >
                    <option value="">Choose a mood</option>
                    {MOODS.map((m) => (
                      <option key={m.id} value={m.id}>{m.label}</option>
                    ))}
                  </select>
                </div>
              )}
              {kind === 'finished' && item?.finishedHow !== 'read_earlier' && <Switch label="Show my reading time" on={showTime} onChange={setShowTime} />}
              {firstName && <Switch label={`Show my name (${firstName})`} on={showName} onChange={setShowName} />}
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="bookprint-message" className="text-sm font-semibold">Your message</h2>
                <div role="group" aria-label="Message language" className="flex gap-1">
                  {MESSAGE_LANGUAGES.map(({ id, name }) => (
                    <button
                      key={id}
                      type="button"
                      lang={id}
                      aria-pressed={language === id}
                      onClick={() => setLanguage(id)}
                      className={`min-h-[44px] px-3 rounded-[10px] text-sm font-semibold cursor-pointer ${RING} ${language === id ? 'bg-[var(--color-ink)] text-[var(--color-paper)]' : 'hover:bg-[var(--color-ink)]/5'}`}
                    >
                      {name}
                    </button>
                  ))}
                </div>
              </div>
              <div role="group" aria-labelledby="bookprint-message" lang={language} className="rounded-[10px] bg-[var(--color-card)] border border-[var(--color-line)] p-3 space-y-2 text-base sm:text-sm leading-relaxed">
                <p>{words?.opening}</p>
                <label htmlFor="bookprint-thoughts" lang="en" className="block font-semibold">Add your own thoughts</label>
                <textarea
                  id="bookprint-thoughts"
                  rows={3}
                  maxLength={THOUGHTS_MAX}
                  placeholder={kind === 'finished' ? 'What did you like about it?' : kind === 'mood' ? 'Why does it fit your mood?' : 'What do you love reading?'}
                  value={myThoughts}
                  onChange={(e) => setThoughts({ ...thoughts, [thoughtsKey]: e.target.value })}
                  className={`${FIELD} py-2 bg-[var(--color-paper)]! leading-relaxed resize-none`}
                />
                {!myThoughts.trim() && <p>{words?.question}</p>}
                <p>{words?.signature}</p>
              </div>
            </div>

            <div role="group" aria-label="Post your Bookprint" className="grid grid-cols-2 gap-2.5">
              {PLATFORMS.map((platform) => (
                <button
                  key={platform}
                  type="button"
                  disabled={!ready || Boolean(busy)}
                  aria-busy={busy === platform || undefined}
                  onClick={() => post(platform)}
                  style={{ background: PLATFORM_COLOR[platform] }}
                  className={`min-h-[50px] rounded-[10px] text-base font-semibold text-[#FFFDF8] cursor-pointer hover:brightness-110 disabled:opacity-55 disabled:cursor-not-allowed ${RING}`}
                >
                  {busy === platform ? 'Opening…' : platform}
                </button>
              ))}
            </div>

            <div role="status" className="text-sm leading-relaxed">
              {error && <p className="font-medium text-[#B8472C]">{error}</p>}
              {posted && (
                <div className="rounded-[10px] bg-[#2F6B4F]/10 p-3 space-y-1">
                  <p className="font-semibold">{posted.open ? `Your browser blocked ${posted.platform}` : (posted.heading ?? `${posted.platform} is open`)}</p>
                  <p>{posted.text}</p>
                  <p className="flex flex-wrap gap-x-5">
                    {posted.open && (
                      <a href={posted.open} target="_blank" rel="noopener noreferrer" className={`inline-flex items-center min-h-[44px] font-semibold underline underline-offset-4 ${RING}`}>
                        Open {posted.platform}
                      </a>
                    )}
                    {posted.save && ready && (
                      <a href={ready.url} download={ready.wide.name} className={`inline-flex items-center min-h-[44px] font-semibold underline underline-offset-4 ${RING}`}>
                        Save picture
                      </a>
                    )}
                    <button type="button" onClick={copyMessage} className={`inline-flex items-center gap-1.5 min-h-[44px] font-semibold underline underline-offset-4 cursor-pointer ${RING}`}>
                      {copied ? <Check className="w-4 h-4" aria-hidden="true" /> : <Copy className="w-4 h-4" aria-hidden="true" />}
                      {copied ? 'Copied' : 'Copy message'}
                    </button>
                  </p>
                </div>
              )}
            </div>

            <p className="text-sm text-[var(--color-muted)]">
              Only you can see this until you post it.
            </p>
          </div>
        </div>
      )}

      {(links.length > 0 || linksNote) && (
        <section aria-labelledby="bookprint-links" className="pt-4 max-w-[560px]">
          <h2 id="bookprint-links" className="font-serif text-xl font-bold">Links you have shared</h2>
          <ul className="mt-2 divide-y divide-[var(--color-line)]">
            {links.map((l) => {
              const name = l.kind === 'reader' ? KINDS.reader.label : linkText(l.kind, l.title).title;
              return (
                <li key={l.id} className="flex items-center gap-3 py-1">
                  <a href={bookprintUrl(l.id)} target="_blank" rel="noopener noreferrer" className={`flex-1 min-w-0 min-h-[44px] flex flex-col justify-center rounded ${RING}`}>
                    <span className="truncate text-sm font-semibold underline underline-offset-4">{name}</span>
                    <span className="text-xs text-[var(--color-muted)]">{new Date(l.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}</span>
                  </a>
                  <button type="button" onClick={() => turnOff(l.id)} aria-label={`Turn off the link for ${name}`} className={`min-h-[44px] px-3 rounded-[10px] text-sm font-semibold text-[#B8472C] cursor-pointer hover:bg-[#B8472C]/5 ${RING}`}>
                    Turn off
                  </button>
                </li>
              );
            })}
          </ul>
          <p role="status" className="mt-2 text-sm font-medium">{linksNote}</p>
          <p className="mt-1 text-sm text-[var(--color-muted)]">Turning a link off deletes its picture here. An app may keep the small copy it already made in your post.</p>
        </section>
      )}
    </div>
  );
};

export default BookprintTab;
