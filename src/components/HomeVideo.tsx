import React from 'react';
import { Play } from 'lucide-react';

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

/** The walkthrough. Nothing plays, and the video isn't downloaded, until someone presses play. */
export const HomeVideo: React.FC = () => (
  <section aria-labelledby="home-video" className="space-y-4">
    <h2 id="home-video" className="font-serif text-2xl sm:text-[26px] font-bold tracking-tight text-[var(--color-ink)]">
      See ReadMood in action
    </h2>
    <video
      id={PLAYER_ID}
      controls
      playsInline
      preload="none"
      poster={VIDEO.poster}
      aria-labelledby="home-video"
      className="w-full aspect-video rounded-[14px] border border-[var(--color-line)] object-cover scroll-mt-32"
    >
      <source src={VIDEO.src} type="video/mp4" />
      <track kind="captions" src={VIDEO.captions} srcLang="en" label="English" default />
    </video>
  </section>
);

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
    className="inline-flex items-center gap-1.5 min-h-[44px] px-3 text-sm font-medium text-[#B8472C] rounded-full hover:bg-[#B8472C]/10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)]"
  >
    <Play className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
    See how it works (2 min)
  </button>
);
