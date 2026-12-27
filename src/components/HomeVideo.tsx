import React, { useEffect, useRef, useState } from 'react';
import { Captions, Play } from 'lucide-react';

/**
 * The walkthrough that shows visitors how to use ReadMood, on the home page. The files are in public/.
 * Keep it under about 10 MB: many visitors watch on mobile data.
 */
const VIDEO = {
  src: '/readmood-walkthrough.mp4',
  poster: '/readmood-walkthrough.jpg',
  captions: '/readmood-walkthrough.vtt',
};

const PLAYER_ID = 'home-video-player';

const LINK_BUTTON =
  'inline-flex items-center gap-1.5 min-h-[44px] px-3 text-sm font-medium text-[#B8472C] rounded-full hover:bg-[#B8472C]/10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)]';

/**
 * The walkthrough. Nothing plays, and the video isn't downloaded, until someone presses play.
 * Captions start off. Phones hide the player's own captions switch in a menu, so there is a button below it too.
 */
export const HomeVideo: React.FC = () => {
  const player = useRef<HTMLVideoElement>(null);
  const [captionsOn, setCaptionsOn] = useState(false);

  // The player's own menu can switch captions too, so the button follows the player.
  useEffect(() => {
    const tracks = player.current?.textTracks;
    if (!tracks) return;
    const sync = () => setCaptionsOn(tracks[0]?.mode === 'showing');
    sync();
    tracks.addEventListener('change', sync);
    return () => tracks.removeEventListener('change', sync);
  }, []);

  const toggleCaptions = () => {
    const track = player.current?.textTracks[0];
    if (track) track.mode = track.mode === 'showing' ? 'disabled' : 'showing';
  };

  return (
    <section aria-labelledby="home-video" className="space-y-4">
      <h2 id="home-video" className="font-serif text-2xl sm:text-[26px] font-bold tracking-tight text-[var(--color-ink)]">
        See ReadMood in action
      </h2>
      <div className="space-y-2">
        {/* The video has the page's own cream background, so a dark frame sets it apart. */}
        <div className="rounded-2xl bg-[var(--color-ink)] p-1.5 sm:p-2.5 shadow-[0_18px_40px_-12px_rgba(28,26,23,0.35)]">
          <video
            ref={player}
            id={PLAYER_ID}
            controls
            playsInline
            preload="none"
            poster={VIDEO.poster}
            aria-labelledby="home-video"
            className="w-full aspect-video block rounded-[10px] object-cover scroll-mt-32"
          >
            <source src={VIDEO.src} type="video/mp4" />
            <track kind="captions" src={VIDEO.captions} srcLang="en" label="English" />
          </video>
        </div>
        <div className="flex justify-end">
          <button type="button" onClick={toggleCaptions} className={LINK_BUTTON}>
            <Captions className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
            {captionsOn ? 'Turn captions off' : 'Turn captions on'}
          </button>
        </div>
      </div>
    </section>
  );
};

/** Goes to the walkthrough, which is below the search, and plays it. */
export const WatchVideoButton: React.FC = () => (
  <button
    type="button"
    onClick={() => {
      const player = document.getElementById(PLAYER_ID) as HTMLVideoElement | null;
      if (!player) return;
      const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      player.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
      player.play().catch(() => {}); // a browser may refuse; the player's own button still works
    }}
    className={LINK_BUTTON}
  >
    <Play className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
    See how it works (2 min)
  </button>
);
