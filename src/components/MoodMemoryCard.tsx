import React, { useEffect, useMemo, useState } from 'react';
import { Brain, Info } from 'lucide-react';
import { ReadingSession } from '../api/types';
import { computeMoodMemory, MoodMemoryResult, TimelinePoint, TIMELINE_DAYS } from '../../shared/moodMemory/insights.ts';
import { getMood, MOODS, MoodId } from '../../shared/moodMemory/moods.ts';
import { saveInsightsCache } from '../api/moodMemory';
import { MoodMemoryExplainer } from './MoodMemoryExplainer';

interface MoodMemoryCardProps {
  sessions: ReadingSession[];
}

export const MoodMemoryCard: React.FC<MoodMemoryCardProps> = ({ sessions }) => {
  const result = useMemo(() => computeMoodMemory(sessions), [sessions]);
  const [showHow, setShowHow] = useState(false);
  const moodsWithTips = MOODS.filter((m) => result.worksWhen[m.id]?.length);
  const [activeMood, setActiveMood] = useState<MoodId | null>(null);
  const selectedMood = activeMood && result.worksWhen[activeMood] ? activeMood : moodsWithTips[0]?.id ?? null;

  // Cache derived insights for this reader (owner-only doc). Deduped inside.
  useEffect(() => {
    if (result.pairedCount > 0) void saveInsightsCache(result);
  }, [result]);

  return (
    <section
      aria-labelledby="mood-memory-title"
      className="rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-5 sm:p-6 space-y-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-[8px] bg-[#3B5BDB]/10 text-[#3B5BDB] flex items-center justify-center shrink-0">
            <Brain className="w-4 h-4" strokeWidth={1.75} />
          </div>
          <div>
            <h3 id="mood-memory-title" className="font-serif text-lg font-bold text-[var(--color-ink)]">
              Mood Memory
            </h3>
            <p className="text-xs text-[var(--color-muted)]">What tends to lift your mood, from your own sessions.</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setShowHow((v) => !v)}
          aria-expanded={showHow}
          className="shrink-0 inline-flex items-center gap-1 text-[11px] text-[var(--color-muted)] hover:text-[var(--color-ink)] cursor-pointer"
        >
          <Info className="w-3.5 h-3.5" /> How it works
        </button>
      </div>

      {showHow && <MoodMemoryExplainer />}

      {!result.ready ? (
        <EmptyState result={result} />
      ) : (
        <>
          {result.insights.length > 0 ? (
            <ul className="space-y-2.5">
              {result.insights.map((insight) => (
                <li
                  key={insight.id}
                  className="flex items-start gap-3 p-3 rounded-[10px] bg-[var(--color-paper)] border border-[var(--color-line)]"
                >
                  <span className="text-xl leading-none mt-0.5" aria-hidden="true">
                    {getMood(insight.moodBefore).emoji}
                  </span>
                  <p className="text-sm text-[var(--color-ink)] leading-relaxed">{insight.text}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-[var(--color-muted)] p-3 rounded-[10px] bg-[var(--color-paper)] border border-[var(--color-line)]">
              No clear patterns yet. Your before and after moods look much the same across different kinds of books so
              far. Keep noting them and ReadMood will tell you when something stands out.
            </p>
          )}

          <MoodTimeline points={result.timeline} />

          {moodsWithTips.length > 0 && selectedMood && (
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-[var(--color-muted)]">
                What works when you're…
              </p>
              <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Pick a mood">
                {moodsWithTips.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    role="tab"
                    aria-selected={selectedMood === m.id}
                    onClick={() => setActiveMood(m.id)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-xs cursor-pointer ${
                      selectedMood === m.id
                        ? 'bg-[var(--color-ink)] text-[var(--color-paper)] border-[var(--color-ink)]'
                        : 'bg-[var(--color-paper)] text-[var(--color-ink)] border-[var(--color-line)] hover:border-[var(--color-ink)]/40'
                    }`}
                  >
                    <span aria-hidden="true">{m.emoji}</span> {m.whenPhrase}
                  </button>
                ))}
              </div>
              <div role="tabpanel" className="flex flex-wrap gap-1.5">
                {(result.worksWhen[selectedMood] || []).map((i) => (
                  <span
                    key={i.id}
                    title={i.text}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[8px] bg-[#2F6B4F]/10 text-[#2F6B4F] text-xs font-medium"
                  >
                    {i.label}
                    <span className="font-mono text-[10px] opacity-75">· {i.n}</span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
};

const EmptyState: React.FC<{ result: MoodMemoryResult }> = ({ result }) => {
  const done = Math.min(result.pairedCount, result.minSessions);
  const pct = Math.round((done / result.minSessions) * 100);
  return (
    <div className="p-4 rounded-[10px] bg-[var(--color-paper)] border border-dashed border-[var(--color-line)] space-y-3">
      <p className="text-sm text-[var(--color-ink)]">
        Log a few sessions with your mood and ReadMood will start learning what works for you.
      </p>
      <div className="space-y-1">
        <div
          className="h-1.5 rounded-full bg-[var(--color-line)] overflow-hidden"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={result.minSessions}
          aria-valuenow={done}
          aria-label="Sessions with mood noted"
        >
          <div className="h-full bg-[#2F6B4F] rounded-full transition-all" style={{ width: `${pct}%` }} />
        </div>
        <p className="text-[11px] font-mono text-[var(--color-muted)]">
          {done} of {result.minSessions} sessions
        </p>
      </div>
      <p className="text-[11px] text-[var(--color-muted)]">
        Tip: when you log a session, tap how you feel before, then again after you save.
      </p>
    </div>
  );
};

/** Before→after dumbbells over the last 30 days. Y = how pleasant the mood felt. */
const MoodTimeline: React.FC<{ points: TimelinePoint[] }> = ({ points }) => {
  const W = 600;
  const H = 150;
  const PAD_L = 64;
  const PAD_R = 12;
  const PAD_T = 12;
  const PAD_B = 22;
  const today = new Date();
  const dayMs = 24 * 60 * 60 * 1000;
  const start = new Date(today.getTime() - TIMELINE_DAYS * dayMs);

  const x = (date: string, offset: number) => {
    const t = new Date(`${date}T12:00:00`).getTime();
    const frac = Math.min(1, Math.max(0, (t - start.getTime()) / (today.getTime() - start.getTime())));
    return PAD_L + frac * (W - PAD_L - PAD_R) + offset;
  };
  const y = (valence: number) => PAD_T + ((2 - valence) / 4) * (H - PAD_T - PAD_B);

  // Spread several sessions on the same day.
  const perDay = new Map<string, number>();
  const placed = points.map((p) => {
    const k = perDay.get(p.date) ?? 0;
    perDay.set(p.date, k + 1);
    return { ...p, offset: (k % 3) * 5 - 5 };
  });

  const rose = points.filter((p) => p.lift > 0).length;
  const same = points.filter((p) => p.lift === 0).length;
  const dipped = points.filter((p) => p.lift < 0).length;
  const summary = points.length
    ? `${points.length} sessions in the last ${TIMELINE_DAYS} days: mood rose in ${rose}, stayed the same in ${same}, dipped in ${dipped}.`
    : `No sessions with a before and after mood in the last ${TIMELINE_DAYS} days.`;

  const fmt = (d: Date) => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

  return (
    <figure className="space-y-1.5">
      <figcaption className="flex items-center justify-between text-xs">
        <span className="font-semibold uppercase tracking-wider text-[var(--color-muted)]">
          Before → after, last {TIMELINE_DAYS} days
        </span>
        <span className="flex items-center gap-3 text-[11px] text-[var(--color-muted)]">
          <span className="inline-flex items-center gap-1">
            <svg width="10" height="10" aria-hidden="true">
              <circle cx="5" cy="5" r="3.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
            </svg>
            before
          </span>
          <span className="inline-flex items-center gap-1">
            <svg width="10" height="10" aria-hidden="true">
              <circle cx="5" cy="5" r="4" fill="#2F6B4F" />
            </svg>
            after
          </span>
        </span>
      </figcaption>
      {points.length === 0 ? (
        <p className="text-xs text-[var(--color-muted)] p-3 rounded-[10px] bg-[var(--color-paper)] border border-[var(--color-line)]">
          {summary}
        </p>
      ) : (
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={summary}>
          {[2, 0, -2].map((v) => (
            <g key={v}>
              <line
                x1={PAD_L}
                x2={W - PAD_R}
                y1={y(v)}
                y2={y(v)}
                stroke="var(--color-line)"
                strokeDasharray={v === 0 ? undefined : '3 4'}
              />
              <text x={PAD_L - 8} y={y(v) + 3} textAnchor="end" fontSize="10" fill="var(--color-muted)">
                {v === 2 ? 'Pleasant' : v === 0 ? 'Neutral' : 'Unpleasant'}
              </text>
            </g>
          ))}
          {placed.map((p, i) => {
            const cx = x(p.date, p.offset);
            const color = p.lift > 0 ? '#2F6B4F' : p.lift < 0 ? '#D9593D' : 'var(--color-muted)';
            return (
              <g key={i}>
                <title>
                  {`${p.date}: ${getMood(p.moodBefore).label} → ${getMood(p.moodAfter).label}`}
                </title>
                <line x1={cx} x2={cx} y1={y(p.beforeValence)} y2={y(p.afterValence)} stroke={color} strokeWidth="2" />
                <circle cx={cx} cy={y(p.beforeValence)} r="3.5" fill="var(--color-card)" stroke={color} strokeWidth="1.5" />
                <circle cx={cx} cy={y(p.afterValence)} r="4" fill={color} />
              </g>
            );
          })}
          <text x={PAD_L} y={H - 4} fontSize="10" fill="var(--color-muted)">
            {fmt(start)}
          </text>
          <text x={W - PAD_R} y={H - 4} fontSize="10" textAnchor="end" fill="var(--color-muted)">
            Today
          </text>
        </svg>
      )}
    </figure>
  );
};
