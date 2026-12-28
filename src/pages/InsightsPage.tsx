import React, { useState, useEffect, useMemo } from 'react';
import { SectionHeader } from '../components/SectionHeader';
import {
  subscribeToShelves,
  subscribeToReadingPlan,
  subscribeToReadingSessions,
  saveReadingPlan,
  updateUserProfile,
} from '../api';
import { ShelfItem, Book, ReadingPlan, ReadingSession } from '../api/types';
import { ReadingTargetCard } from '../components/ReadingTargetCard';
import { ReminderCard } from '../components/ReminderCard';
import { MoodMemoryCard } from '../components/MoodMemoryCard';
import {
  Trophy,
  Flame,
  BookOpen,
  TrendingUp,
} from 'lucide-react';
import { utcDay } from '../../shared/format.ts';
import { countsAsFinished, pagesCounted } from '../utils/readingLog';
import { countedBookMinutes, countedMinutes, countedPages } from '../../shared/limits.ts';

interface InsightsPageProps {
  onSelectBook?: (book: Book) => void;
}

export const InsightsPage: React.FC<InsightsPageProps> = () => {
  const [shelves, setShelves] = useState<ShelfItem[]>([]);
  const [sessions, setSessions] = useState<ReadingSession[]>([]);
  const [readingPlan, setReadingPlan] = useState<ReadingPlan>({
    year: '2026',
    booksGoal: 12,
    pagesPerDayGoal: 9,
    genres: [],
  });

  // Subscribe to real-time Firestore listeners + local state updates
  useEffect(() => {
    const unsubShelves = subscribeToShelves((items) => {
      setShelves(items || []);
    });

    const unsubPlan = subscribeToReadingPlan('2026', (plan) => {
      if (plan) setReadingPlan(plan);
    });

    const unsubSessions = subscribeToReadingSessions((sess) => {
      setSessions(sess || []);
    });

    return () => {
      unsubShelves();
      unsubPlan();
      unsubSessions();
    };
  }, []);

  const handleSavePlan = async (updated: Partial<ReadingPlan>) => {
    // 1. Optimistic synchronous update for 0ms UI responsiveness
    setReadingPlan((prev) => ({
      ...prev,
      ...updated,
      booksGoal: updated.booksGoal !== undefined ? updated.booksGoal : prev.booksGoal,
      pagesPerDayGoal: updated.pagesPerDayGoal !== undefined ? updated.pagesPerDayGoal : prev.pagesPerDayGoal,
    }));

    try {
      const saved = await saveReadingPlan(updated);
      setReadingPlan(saved);

      if (updated.booksGoal) {
        await updateUserProfile({ annualGoal: updated.booksGoal });
      }
    } catch (err) {
      console.warn('Could not save reading plan:', err);
    }
  };

  // Compute real metrics from live user data
  const finishedCount = shelves.filter(countsAsFinished).length;
  const readEarlierCount = shelves.filter((s) => s.finishedHow === 'read_earlier' && s.shelf === 'finished').length;
  const totalPagesReadFromShelves = shelves.reduce((acc, curr) => acc + pagesCounted(curr), 0);
  const totalPagesReadFromSessions = sessions.reduce((acc, curr) => acc + countedPages(curr), 0);
  const totalPagesRead = Math.max(totalPagesReadFromShelves, totalPagesReadFromSessions);

  const totalMinutesFromShelves = shelves.reduce((acc, curr) => acc + countedBookMinutes(curr, sessions), 0);
  const totalMinutesFromSessions = sessions.reduce((acc, curr) => acc + countedMinutes(curr), 0);
  const totalMinutesRead = Math.max(totalMinutesFromShelves, totalMinutesFromSessions);

  // Dynamic Annual Goal from Reading Plan
  const yearlyGoal = readingPlan.booksGoal || 12;
  const booksFinishedThisYear = finishedCount;
  const booksRemaining = Math.max(0, yearlyGoal - booksFinishedThisYear);

  // Daily and monthly targets
  const targetMonthlyPages = Math.max(1, Math.round((yearlyGoal * 280) / 12));
  const dailyPaceTarget = readingPlan.pagesPerDayGoal || Math.max(1, Math.round((yearlyGoal * 280) / 365));

  // Real consecutive days streak calculation
  const currentStreakDays = useMemo(() => {
    if (sessions.length === 0) {
      const hasShelfActivity = shelves.some((s) => (s.pagesRead || 0) > 0 || s.shelf === 'finished');
      return hasShelfActivity ? 1 : 0;
    }

    const uniqueDates = Array.from(new Set(sessions.map((s) => s.date).filter(Boolean)))
      .sort((a, b) => b.localeCompare(a)); // Newest first

    if (uniqueDates.length === 0) return 0;

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayStr = utcDay(today);

    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);
    const yesterdayStr = utcDay(yesterday);

    const latestDate = uniqueDates[0];
    if (latestDate !== todayStr && latestDate !== yesterdayStr) {
      return 0; // Streak inactive
    }

    let streak = 0;
    const curExpected = new Date(latestDate);

    for (const dStr of uniqueDates) {
      const d = new Date(dStr);
      const diff = Math.round((curExpected.getTime() - d.getTime()) / (1000 * 60 * 60 * 24));
      if (diff === 0) {
        streak++;
        curExpected.setDate(curExpected.getDate() - 1);
      } else {
        break;
      }
    }

    return Math.max(1, streak);
  }, [sessions, shelves]);

  return (
    <div className="space-y-8 animate-in fade-in duration-200">
      <SectionHeader
        title="Reading Insights"
        subtitle="Your annual reading progress, monthly page output, and reading habits at a glance."
        action={
          <span className="text-xs font-mono uppercase tracking-widest text-[#2F6B4F] font-medium flex items-center gap-1.5 bg-[#2F6B4F]/10 px-3 py-1.5 rounded-full">
            <Flame className="w-3.5 h-3.5 fill-current text-[#D9593D]" />
            {currentStreakDays} day streak
          </span>
        }
      />

      {/* Target Setting & Pace Card on Top */}
      <ReadingTargetCard
        readingPlan={readingPlan}
        booksFinished={booksFinishedThisYear}
        totalPagesRead={totalPagesRead}
        onSavePlan={handleSavePlan}
      />

      <ReminderCard />

      {/* KPI Metric Cards: Books this year, Pages this month read, Current streak, Total reading time */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Books this year */}
        <div className="rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-5 flex flex-col justify-between shadow-xs">
          <div className="flex items-center justify-between text-[var(--color-muted)] mb-2">
            <span className="text-xs uppercase tracking-wider font-semibold">
              Read with ReadMood
            </span>
            <Trophy className="w-4 h-4 text-[#E8B431]" strokeWidth={1.5} />
          </div>
          <div>
            <span className="font-serif text-3xl sm:text-4xl font-bold tracking-tight text-[var(--color-ink)] tabular-nums">
              {booksFinishedThisYear}
            </span>
            <span className="text-xs text-[var(--color-muted)] ml-2">/ {yearlyGoal} goal</span>
          </div>
          <p className="text-[11px] text-[var(--color-muted)] mt-2">
            {booksRemaining === 0
              ? '🎉 Annual reading goal accomplished!'
              : `${booksRemaining} more to reach your ${yearlyGoal}-book goal`}
          </p>
          {readEarlierCount > 0 && (
            <p className="text-[11px] text-[var(--color-muted)] mt-1">
              Read earlier: <span className="font-semibold text-[var(--color-ink)]">{readEarlierCount}</span> (not in this year&rsquo;s goal)
            </p>
          )}
        </div>

        {/* Card 2: Pages this month read */}
        <div className="rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-5 flex flex-col justify-between shadow-xs">
          <div className="flex items-center justify-between text-[var(--color-muted)] mb-2">
            <span className="text-xs uppercase tracking-wider font-semibold">
              Pages this month read
            </span>
            <BookOpen className="w-4 h-4 text-[#2F6B4F]" strokeWidth={1.5} />
          </div>
          <div>
            <span className="font-serif text-3xl sm:text-4xl font-bold tracking-tight text-[var(--color-ink)] tabular-nums">
              {totalPagesRead}
            </span>
            <span className="text-xs text-[var(--color-muted)] ml-1">pages</span>
          </div>
          <p className="text-[11px] text-[var(--color-muted)] mt-2">
            Target: ~{targetMonthlyPages} pages/month
          </p>
        </div>

        {/* Card 3: Current streak */}
        <div className="rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-5 flex flex-col justify-between shadow-xs">
          <div className="flex items-center justify-between text-[var(--color-muted)] mb-2">
            <span className="text-xs uppercase tracking-wider font-semibold">
              Current streak
            </span>
            <Flame className="w-4 h-4 text-[#D9593D]" strokeWidth={1.5} />
          </div>
          <div>
            <span className="font-serif text-3xl sm:text-4xl font-bold tracking-tight text-[var(--color-ink)] tabular-nums">
              {currentStreakDays}
            </span>
            <span className="text-xs text-[var(--color-muted)] ml-1">consecutive days</span>
          </div>
          <p className="text-[11px] text-[var(--color-muted)] mt-2">
            Daily pace: {dailyPaceTarget} pages/day
          </p>
        </div>

        {/* Card 4: Total reading time */}
        <div className="rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-5 flex flex-col justify-between shadow-xs">
          <div className="flex items-center justify-between text-[var(--color-muted)] mb-2">
            <span className="text-xs uppercase tracking-wider font-semibold">
              Total reading time
            </span>
            <TrendingUp className="w-4 h-4 text-[#3B5BDB]" strokeWidth={1.5} />
          </div>
          <div>
            <span className="font-serif text-3xl sm:text-4xl font-bold tracking-tight text-[var(--color-ink)] tabular-nums">
              {Math.max(1, Math.round(totalMinutesRead / 60))}
            </span>
            <span className="text-xs text-[var(--color-muted)] ml-1">hours</span>
          </div>
          <p className="text-[11px] text-[var(--color-muted)] mt-2">
            Across {shelves.length} shelf books
          </p>
        </div>
      </div>

      {/* Mood Memory: personal before→after patterns */}
      <MoodMemoryCard sessions={sessions} />
    </div>
  );
};
