/**
 * ReadMood admin dashboard: how readers as a group use the app. Totals only,
 * computed and small-group-suppressed by the server; nothing here can show a
 * single reader's shelves, notes, moods or gift messages.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { signOut, User } from 'firebase/auth';
import type { TotpSecret } from 'firebase/auth';
import { Download, LogOut, RefreshCw, Search } from 'lucide-react';
import { auth } from '../api/firebase';
import { Logo } from '../components/Logo';
import type { Breakdown, DashboardData, Period } from '../../shared/analytics/dashboard.ts';
import { adminApi, AdminApiError, AccountSummary, AuditEntry, HealthData, JobRun, Me, RoleRow, StatsData } from './adminApi';
import { BarList, ChartFrame, DataTable, fmtCell, InfoTip, LineChart, MinGroupContext, NoDataContext, nothingToDraw, Skeleton, StatTile } from './charts';
import { finishTotpEnrollment, hasTotp, startTotpEnrollment } from '../api/mfa';
import { formatCount } from '../../shared/format.ts';
import { QUESTIONS, RATINGS, ratingLabel, type FeedbackEntry } from '../../shared/feedback.ts';
import { EMAIL_MAX } from '../../shared/limits.ts';

const HELP = {
  northStar: 'Readers who, in the last 7 days, marked a book “Fits my mood”, shelved a book, or logged a reading session.',
  total: 'All reader accounts, at the end of the period.',
  signups: 'New accounts created during the period.',
  dau: 'Readers who opened the app or did anything in it on a given day, averaged over the period.',
  wau: 'Different readers active at least once in the last 7 days of the period.',
  mau: 'Different readers active at least once in the last 30 days of the period.',
  activeTrend: 'Readers active each day. Days that were not recorded are left blank.',
  cohorts: 'Of the readers who signed up in a week, the share who came back on day 1, during days 7–13, and during days 30–36.',
  sources: 'Where new readers first came from: a gift link, an invite, directly, or another site.',
  firstDay: 'Share of new readers who ran a mood search AND shelved a book on the day they signed up.',
  onboarding: 'Share of new readers who finished the taste questions when signing up (skipping does not count).',
  searches: 'Mood searches readers started in Discover.',
  topMoods: 'The moods searches were mapped to. “Other” means the words didn’t match one of the 8 moods.',
  languages: 'The language filter used for searches.',
  fitRate: 'Of all “Fits my mood” and “Not my mood” taps, the share that said it fits.',
  fitByMood: '“Fits my mood” share, for searches in each mood.',
  fitByLanguage: '“Fits my mood” share, for searches with each language filter.',
  shelved: 'Books newly added to a shelf.',
  sessions: 'Reading sessions logged.',
  streak: 'Different readers who logged a session on 3 or more days in a row during the period.',
  lift: 'After a session, readers can say whether they feel better, the same or worse. Share of those answers.',
  misses: 'Searches where we found no live match. Only searches typed by at least 3 different readers are listed, cleaned of numbers and punctuation.',
  giftsCreated: 'Gifts sent with Gift a Mood.',
  giftsOpened: 'Gifts the recipient opened for the first time.',
  giftsReacted: 'Gifts the recipient thanked with a reaction.',
  openRate: 'Gifts opened divided by gifts created in the same period.',
  giftSignups: 'New accounts whose first visit was a gift link.',
  errorRate: 'Share of requests that failed on our side (5xx) in the last 7 days.',
  times: 'p50: half of the requests took this long or less. p95: 95% did.',
};

const periodLabel = (p: Period) => `${p} days`;
const errorText = (err: unknown) => (err as Error)?.message || 'Something went wrong.';

function breakdownRows(rows: Breakdown[], kind: 'count' | 'rate' = 'count', useShare = false) {
  return rows.map((b) => {
    const c = useShare ? b.share! : b.value;
    return { label: b.label, value: c.suppressed ? null : c.value, display: fmtCell(c, useShare ? 'rate' : kind) };
  });
}

/** "5 min ago", "6 h ago", "3 days ago". */
function ago(iso: string | null): string {
  if (!iso) return 'never';
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const h = Math.floor(mins / 60);
  if (h < 24) return `${h}h ${mins % 60}m ago`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : 'Never');
const prettyDay = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

// ---------------------------------------------------------------------------
// System status, derived only from the existing /health payload.

const CHECKS: Record<string, { label: string; bad: string }> = {
  FIREBASE_SERVICE_ACCOUNT: { label: 'Firebase service account', bad: 'Firebase service account missing — the server can’t read or write data' },
  FIRESTORE_DATABASE_ID: { label: 'Firestore database ID', bad: 'Firestore database ID missing — the server may use the wrong database' },
  ANALYTICS_HMAC_SECRET: { label: 'Analytics secret', bad: 'Analytics secret missing — usage isn’t counted and account tools are off' },
  CRON_SECRET: { label: 'Cron secret', bad: 'Cron secret missing — the nightly rollup can’t run' },
  SARVAM_API_KEY: { label: 'Sarvam API key', bad: 'Sarvam key missing — AI recommendations use fallback mode' },
  GOOGLE_BOOKS_API_KEY: { label: 'Google Books API key', bad: 'Google Books key missing — book look-ups share a small anonymous quota' },
  FIREBASE_WEB_API_KEY: { label: 'Web API key', bad: 'Web API key missing — password-reset emails can’t be sent. Set FIREBASE_WEB_API_KEY in Vercel' },
};

type Tone = 'ok' | 'warn' | 'bad';
type Job = HealthData['jobs']['rollup'];

function healthChecks(h: HealthData): { ok: boolean; text: string }[] {
  const rows = [
    ...Object.entries(h.env).map(([k, ok]) => {
      const c = CHECKS[k] || { label: k, bad: `${k} missing` };
      return { ok, text: ok ? `${c.label} is set` : c.bad };
    }),
    { ok: h.firebaseAdminInitialized, text: h.firebaseAdminInitialized ? 'Firebase Admin is running' : 'Firebase Admin isn’t running — sign-in checks and data access fail' },
    { ok: h.canVerifyTokens, text: h.canVerifyTokens ? 'Sign-in tokens can be verified' : 'Can’t verify sign-in tokens — signed-in features fail' },
  ];
  return [...rows.filter((r) => !r.ok), ...rows.filter((r) => r.ok)];
}

const highErrors = (r: HealthData['routes'][number]) => (r.errorRate ?? 0) >= 0.05;

function jobTone(j: Job): { tone: Tone; text: string } {
  if (j.lastError) return { tone: 'bad', text: `Failed (${j.lastError})` };
  if (!j.lastSuccessAt) return { tone: 'warn', text: 'Hasn’t run yet' };
  if (Date.now() - new Date(j.lastSuccessAt).getTime() > 36 * 3600_000) return { tone: 'warn', text: 'Late — last success over 36 hours ago' };
  return { tone: 'ok', text: 'OK' };
}

/** Every red or amber line in System health, as one label: "All good", "1 issue", "3 issues". */
function overallStatus(h: HealthData | null): { tone: Tone; text: string } {
  if (!h) return { tone: 'warn', text: 'Checking…' };
  const jobs = [h.jobs.rollup, h.jobs.purge].map((j) => jobTone(j).tone);
  const bad = healthChecks(h).filter((c) => !c.ok).length + jobs.filter((t) => t === 'bad').length;
  const warn = jobs.filter((t) => t === 'warn').length + h.routes.filter(highErrors).length;
  const n = bad + warn;
  if (!n) return { tone: 'ok', text: 'All good' };
  return { tone: bad ? 'bad' : 'warn', text: `${n} issue${n === 1 ? '' : 's'}` };
}

const Dot: React.FC<{ tone: Tone; label?: string }> = ({ tone, label }) => (
  <span className={`rm-dot rm-dot-${tone}`} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} />
);

const pct = (v: number) => (v === 0 ? '0%' : `${(v * 100).toFixed(v < 0.01 ? 2 : v < 0.1 ? 1 : 0)}%`);
/** 137 → "137 ms", 1240 → "1.24 s". */
const latency = (ms: number | null) => (ms === null ? '—' : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`);

// ---------------------------------------------------------------------------

export default function AdminDashboard({ user, me, onReauthRequired }: { user: User; me: Me; onReauthRequired: () => void }) {
  const [period, setPeriod] = useState<Period>(30);
  const [data, setData] = useState<StatsData | null>(null);
  const [rolling, setRolling] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [health, setHealth] = useState<HealthData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handle = useCallback(
    (err: unknown) => {
      if ((err as AdminApiError)?.code === 'reauth_required') onReauthRequired();
      else setError(errorText(err));
    },
    [onReauthRequired]
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [d, h] = await Promise.all([adminApi.stats(period), adminApi.health()]);
      setData(d);
      setHealth(h);
    } catch (err) {
      handle(err);
    } finally {
      setLoading(false);
    }
  }, [period, handle]);

  useEffect(() => {
    void load();
  }, [load]);

  const runRollupNow = async () => {
    setRolling(true);
    setNotice(null);
    try {
      const r = await adminApi.rollupNow();
      setNotice(`Rollup finished. Totals now include ${prettyDay(r.dataUpTo)} so far.`);
      await load();
    } catch (err) {
      handle(err);
      void adminApi.health().then(setHealth, () => undefined);
    } finally {
      setRolling(false);
    }
  };

  const downloadCsv = async () => {
    try {
      const blob = await adminApi.csv(period);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `readmood-totals-${period}d.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      handle(err);
    }
  };

  const pl = periodLabel(period);
  const minGroup = data?.minGroupSize ?? health?.minGroupSize ?? 10;
  const status = overallStatus(health);
  const sections = [
    { id: 'overview', label: 'Overview' },
    { id: 'usage', label: 'Usage' },
    { id: 'gifts', label: 'Gifts' },
    { id: 'feedback', label: 'Reader feedback' },
    { id: 'health', label: 'System health' },
    { id: 'accounts', label: 'Account actions' },
    ...(me.role === 'owner' ? [{ id: 'audit', label: 'Audit log' }] : []),
    { id: 'security', label: 'Sign-in security' },
  ];
  const active = useActiveSection(sections.map((s) => s.id));

  return (
    <div className="rm-admin">
      <header className="rm-topbar">
        <div className="rm-topbar-inner">
          <a href="/" className="rm-brand" aria-label="ReadMood home">
            <Logo className="rm-logo" />
            <span className="rm-brand-tag">Admin</span>
          </a>
          <div className="rm-topbar-right">
            <div className="rm-segmented" role="radiogroup" aria-label="Date range">
              {([7, 30, 90] as Period[]).map((p) => (
                <button key={p} type="button" role="radio" aria-checked={period === p} className={period === p ? 'is-on' : ''} onClick={() => setPeriod(p)}>
                  {p} days
                </button>
              ))}
            </div>
            <span className="rm-updated" title={health?.jobs.rollup.lastSuccessAt ? `Last rollup finished ${when(health.jobs.rollup.lastSuccessAt)}` : undefined}>
              Data up to {data ? (data.meta?.dataUpTo ? prettyDay(data.meta.dataUpTo) : 'no data yet') : '…'}
            </span>
            <span className="rm-updated" title="Raw events stored today. They reach the totals at the next rollup.">
              Events today {data ? (typeof data.meta?.eventsToday === 'number' ? formatCount(data.meta.eventsToday) : '—') : '…'}
            </span>
          </div>
          <a href="#health" className="rm-status-link" aria-label={`System status: ${status.text}. Go to System health`}>
            <Dot tone={status.tone} /> {status.text}
          </a>
        </div>
      </header>

      <div className="rm-shell">
        <nav className="rm-nav" aria-label="Dashboard sections">
          <ul>
            {sections.map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`} aria-current={active === s.id ? 'true' : undefined}>
                  {s.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <main className="rm-main" aria-busy={loading}>
          <div className="rm-toolbar">
            <p className="rm-muted rm-small">
              Signed in as {me.emailMasked} <span className="rm-chip">{me.role}</span>
            </p>
            <div className="rm-toolbar-actions">
              {me.role === 'owner' && (
                <button
                  type="button"
                  className="rm-btn"
                  onClick={runRollupNow}
                  disabled={rolling}
                  title="Roll up today's events now. Owners only, at most 6 times an hour, recorded in the audit log."
                >
                  <RefreshCw size={16} strokeWidth={1.75} aria-hidden="true" className={rolling ? 'rm-spin' : undefined} /> {rolling ? 'Running rollup…' : 'Run rollup now'}
                </button>
              )}
              <button type="button" className="rm-btn" onClick={downloadCsv} disabled={!data?.hasData}>
                <Download size={16} strokeWidth={1.75} aria-hidden="true" /> Download CSV
              </button>
              <button type="button" className="rm-btn rm-btn-quiet" onClick={() => signOut(auth).then(() => (window.location.href = '/'))}>
                <LogOut size={16} strokeWidth={1.75} aria-hidden="true" /> Sign out
              </button>
            </div>
          </div>

          <p className="rm-muted rm-small rm-privacy">
            Totals over all readers are exact. Any breakdown, smaller group or percentage with fewer than {minGroup} readers shows <span className="rm-pill-hidden rm-pill-static">&lt;{minGroup}</span>.
            {minGroup < 10 && <> Test setting: MIN_GROUP_SIZE is {minGroup} on this deployment.</>}
            {data?.hasData && (
              <>
                {' '}Showing {prettyDay(data.from)} to {prettyDay(data.to)}{data.hasComparison && `, compared with the ${pl} before`}.
              </>
            )}
            {data && !data.hasComparison && <> Comparisons appear once there is a full earlier period.</>}
          </p>

          {error && (
            <p className="rm-banner rm-banner-bad" role="alert">
              {error}
            </p>
          )}
          {health && !health.analyticsConfigured && (
            <p className="rm-banner rm-banner-bad" role="alert">
              Usage analytics is off on this deployment: ANALYTICS_HMAC_SECRET is not set, so no events are stored. See System health.
            </p>
          )}
          {notice && (
            <p className="rm-banner" role="status">
              {notice}
            </p>
          )}
          {data && !data.hasData && (
            <p className="rm-banner" role="status">
              Numbers appear the morning after the first full day of activity (updated daily at about 1:00 am IST).
              {me.role === 'owner' && ' To include today now, use Run rollup now.'}
            </p>
          )}

          {!data && loading && <DashboardSkeleton />}

          {data && (
            <MinGroupContext.Provider value={minGroup}>
            <NoDataContext.Provider value={!data.hasData}>
              <div className={`rm-flow${loading ? " rm-refreshing" : ""}`}>
                <Card id="overview" title="Overview" lead="Are readers finding books that fit their mood, and how many come back?">
                  <StatTile big label="Readers who found a good book" help={HELP.northStar} metric={data.northStar.weekly} periodLabel="week">
                    <ChartFrame
                      plain
                      title="Each week, last 12 weeks"
                      help={HELP.northStar}
                      empty={nothingToDraw(data.northStar.trend.map((t) => t.value))}
                      table={{ head: ['Week ending', 'Readers'], rows: data.northStar.trend.map((t) => [t.weekEnding, fmtCell(t.value)]) }}
                    >
                      <LineChart
                        yLabel="Readers"
                        ariaLabel="Readers who found a good book each week, last 12 weeks"
                        points={data.northStar.trend.map((t) => ({ label: t.weekEnding, value: t.value.value, display: fmtCell(t.value) }))}
                      />
                    </ChartFrame>
                  </StatTile>
                  <div className="rm-stats">
                    <StatTile label="Total readers" help={HELP.total} metric={data.readers.total} periodLabel={pl} />
                    <StatTile label="New sign-ups" help={HELP.signups} metric={data.readers.signups} periodLabel={pl} />
                    <StatTile label="Active readers per day" help={HELP.dau} metric={data.readers.dau} periodLabel={pl} />
                    <StatTile label="Active this week" help={HELP.wau} metric={data.readers.wau} periodLabel={pl} />
                    <StatTile label="Active this month" help={HELP.mau} metric={data.readers.mau} periodLabel={pl} />
                    <StatTile label="Found a book on day one" help={HELP.firstDay} metric={data.readers.firstDaySuccess} periodLabel={pl} />
                    <StatTile label="Onboarding completed" help={HELP.onboarding} metric={data.readers.onboarding} periodLabel={pl} />
                  </div>
                  <ChartFrame
                    title="Readers active each day"
                    help={HELP.activeTrend}
                    empty={nothingToDraw(data.readers.activeTrend.map((t) => t.value))}
                    table={{ head: ['Day', 'Active readers'], rows: data.readers.activeTrend.map((t) => [t.day, fmtCell(t.value)]) }}
                  >
                    <LineChart
                      yLabel="Readers"
                      ariaLabel={`Readers active each day, ${data.from} to ${data.to}`}
                      points={data.readers.activeTrend.map((t) => ({ label: t.day, value: t.value.value, display: fmtCell(t.value) }))}
                    />
                  </ChartFrame>
                  <div className="rm-two">
                    <div className="rm-chart">
                      <div className="rm-chart-head">
                        <span className="rm-chart-title">
                          Who came back, by sign-up week <InfoTip text={HELP.cohorts} />
                        </span>
                      </div>
                      <DataTable
                        caption="Retention by sign-up week"
                        compact
                        head={['Sign-up week', 'New readers', 'Day 1', 'Day 7', 'Day 30']}
                        rows={data.readers.cohorts.map((c) => [c.week, fmtCell(c.signups), fmtCell(c.d1, 'rate'), fmtCell(c.d7, 'rate'), fmtCell(c.d30, 'rate')])}
                      />
                      {data.hasData && <p className="rm-muted rm-small">“Not yet” means that week hasn’t reached the day yet.</p>}
                    </div>
                    <ChartFrame
                      title="Where new readers came from"
                      help={HELP.sources}
                      empty={nothingToDraw(breakdownRows(data.readers.bySource))}
                      table={{ head: ['Source', 'Sign-ups'], rows: data.readers.bySource.map((b) => [b.label, fmtCell(b.value)]) }}
                    >
                      <BarList unit="Sign-ups" ariaLabel="Sign-ups by source" rows={breakdownRows(data.readers.bySource)} />
                    </ChartFrame>
                  </div>
                </Card>

                <Card id="usage" title="Usage and recommendation quality" lead="What readers search for, and whether the books we suggest fit.">
                  <div className="rm-stats rm-stats-3">
                    <StatTile label="Mood searches" help={HELP.searches} metric={data.usage.searches} periodLabel={pl} />
                    <StatTile label="“Fits my mood” rate" help={HELP.fitRate} metric={data.usage.fitRate} periodLabel={pl} />
                    <StatTile label="Books shelved" help={HELP.shelved} metric={data.usage.shelved} periodLabel={pl} />
                    <StatTile label="Sessions logged" help={HELP.sessions} metric={data.usage.sessions} periodLabel={pl} />
                    <StatTile label="Readers on a 3+ day streak" help={HELP.streak} metric={data.usage.streak3} periodLabel={pl} />
                  </div>
                  <div className="rm-two">
                    <ChartFrame title="Top 5 moods people searched for" help={HELP.topMoods} empty={nothingToDraw(breakdownRows(data.usage.topMoods))} table={{ head: ['Mood', 'Searches'], rows: data.usage.topMoods.map((b) => [b.label, fmtCell(b.value)]) }}>
                      <BarList sort unit="Searches" ariaLabel="Top 5 moods searched" rows={breakdownRows(data.usage.topMoods)} />
                    </ChartFrame>
                    <ChartFrame
                      title="Language filter used in searches"
                      help={HELP.languages}
                      empty={nothingToDraw(breakdownRows(data.usage.languages, 'rate', true))}
                      table={{ head: ['Language', 'Searches', 'Share'], rows: data.usage.languages.map((b) => [b.label, fmtCell(b.value), fmtCell(b.share!, 'rate')]) }}
                    >
                      <BarList sort unit="Share of searches" max={1} ariaLabel="Share of searches by language filter" rows={breakdownRows(data.usage.languages, 'rate', true)} />
                    </ChartFrame>
                    <ChartFrame
                      title="How often books fit, by mood"
                      help={HELP.fitByMood}
                      empty={nothingToDraw(breakdownRows(data.usage.fitByMood, 'rate'))}
                      table={{ head: ['Mood', 'Fits'], rows: data.usage.fitByMood.map((b) => [b.label, fmtCell(b.value, 'rate')]) }}
                    >
                      <BarList sort unit="“Fits my mood” rate" max={1} ariaLabel="Fits my mood rate by mood" rows={breakdownRows(data.usage.fitByMood, 'rate')} />
                    </ChartFrame>
                    <ChartFrame
                      title="How often books fit, by language"
                      help={HELP.fitByLanguage}
                      empty={nothingToDraw(breakdownRows(data.usage.fitByLanguage, 'rate'))}
                      table={{ head: ['Language', 'Fits'], rows: data.usage.fitByLanguage.map((b) => [b.label, fmtCell(b.value, 'rate')]) }}
                    >
                      <BarList sort unit="“Fits my mood” rate" max={1} ariaLabel="Fits my mood rate by language" rows={breakdownRows(data.usage.fitByLanguage, 'rate')} />
                    </ChartFrame>
                    <ChartFrame
                      title="Felt better after reading"
                      help={HELP.lift}
                      empty={nothingToDraw(breakdownRows(data.usage.lift, 'rate', true))}
                      table={{ head: ['After the session', 'Share of answers'], rows: data.usage.lift.map((b) => [b.label, fmtCell(b.share!, 'rate')]) }}
                    >
                      <BarList unit="Share of answers" max={1} ariaLabel="How readers felt after reading sessions" rows={breakdownRows(data.usage.lift, 'rate', true)} />
                    </ChartFrame>
                    <div className="rm-chart">
                      <div className="rm-chart-head">
                        <span className="rm-chart-title">
                          Searches with no good match <InfoTip text={HELP.misses} />
                        </span>
                      </div>
                      <DataTable caption="Top search misses" head={['Search (cleaned)', 'Readers']} rows={data.usage.misses.map((m) => [m.query, fmtCell(m.readers)])} />
                    </div>
                  </div>
                </Card>

                <Card id="gifts" title="Gifts" lead="How Gift a Mood is used and whether gifts bring new readers.">
                  <div className="rm-stats rm-stats-3">
                    <StatTile label="Gifts created" help={HELP.giftsCreated} metric={data.gifts.created} periodLabel={pl} />
                    <StatTile label="Gifts opened" help={HELP.giftsOpened} metric={data.gifts.opened} periodLabel={pl} />
                    <StatTile label="Gifts reacted" help={HELP.giftsReacted} metric={data.gifts.reacted} periodLabel={pl} />
                    <StatTile label="Open rate" help={HELP.openRate} metric={data.gifts.openRate} periodLabel={pl} />
                    <StatTile label="Sign-ups from gifts" help={HELP.giftSignups} metric={data.gifts.signupsFromGift} periodLabel={pl} />
                  </div>
                </Card>
              </div>
            </NoDataContext.Provider>
            </MinGroupContext.Provider>
          )}

          <FeedbackSection onError={handle} />
          {health ? <HealthSection health={health} /> : loading && <SkeletonCard />}
          <AccountsSection onError={handle} isOwner={me.role === 'owner'} />
          {me.role === 'owner' && <AuditSection onError={handle} />}
          <SecuritySection user={user} serverSaysMfa={me.mfa} />

          <ul className="rm-soon" aria-label="Coming soon">
            <li>
              <strong>Invites</strong> — coming soon. Invite totals will appear here once invites launch.
            </li>
          </ul>
        </main>
      </div>
    </div>
  );
}

/** Highlights the menu item for the section nearest the top of the screen. */
function useActiveSection(ids: string[]): string {
  const [active, setActive] = useState(ids[0]);
  const key = ids.join(',');
  useEffect(() => {
    const onScroll = () => {
      let current = ids[0];
      for (const id of ids) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top < 220) current = id;
      }
      if (window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) current = ids[ids.length - 1];
      setActive(current);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    // Sections move when the numbers arrive, without any scrolling.
    const ro = new ResizeObserver(onScroll);
    ro.observe(document.body);
    return () => {
      window.removeEventListener('scroll', onScroll);
      ro.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return active;
}

const Card: React.FC<{ id: string; title: string; lead?: string; action?: React.ReactNode; children: React.ReactNode }> = ({ id, title, lead, action, children }) => (
  <section className="rm-card rm-section" id={id} aria-labelledby={`h-${id}`}>
    <div className="rm-card-head">
      <div className="rm-card-title">
        <h2 className="rm-h2" id={`h-${id}`}>
          {title}
        </h2>
        {action}
      </div>
      {lead && <p className="rm-muted rm-lead">{lead}</p>}
    </div>
    {children}
  </section>
);

const SkeletonCard: React.FC<{ tiles?: number }> = ({ tiles = 4 }) => (
  <div className="rm-card rm-section" aria-hidden="true">
    <Skeleton h={26} w="40%" />
    <Skeleton h={14} w="60%" />
    <div className="rm-stats">
      {Array.from({ length: tiles }, (_, i) => (
        <div key={i} className="rm-stat">
          <Skeleton h={12} w="60%" />
          <Skeleton h={34} w="45%" />
          <Skeleton h={12} w="70%" />
        </div>
      ))}
    </div>
  </div>
);

export const DashboardSkeleton: React.FC = () => (
  <div role="status" aria-label="Loading the dashboard">
    <div className="rm-card rm-section" aria-hidden="true">
      <Skeleton h={26} w="30%" />
      <Skeleton h={14} w="55%" />
      <div className="rm-stat rm-stat-big">
        <div className="rm-stat-main">
          <Skeleton h={12} w="50%" />
          <Skeleton h={56} w="40%" />
        </div>
        <Skeleton h={180} />
      </div>
    </div>
    <SkeletonCard />
    <SkeletonCard tiles={5} />
  </div>
);

// ---------------------------------------------------------------------------

const HealthSection: React.FC<{ health: HealthData }> = ({ health }) => {
  const checks = healthChecks(health);
  const jobs: [string, Job][] = [
    ['Daily rollup', health.jobs.rollup],
    ['Delete data older than 90 days', health.jobs.purge],
  ];
  return (
    <Card id="health" title="System health" lead="Configuration, nightly jobs and how the API is doing.">
      <div className="rm-two">
        <div className="rm-chart">
          <h3 className="rm-h3">Configuration</h3>
          <ul className="rm-checks">
            {checks.map((c) => (
              <li key={c.text}>
                <Dot tone={c.ok ? 'ok' : 'bad'} label={c.ok ? 'OK' : 'Problem'} />
                <span>{c.text}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="rm-chart">
          <h3 className="rm-h3">Scheduled jobs</h3>
          <DataTable
            head={['Job', 'Last run', 'Status']}
            rows={jobs.map(([name, j]) => {
              const t = jobTone(j);
              const lastRun = j.lastRunAt || j.lastSuccessAt;
              return [
                name,
                <span title={when(lastRun)}>{ago(lastRun)}</span>,
                <span className="rm-status">
                  <Dot tone={t.tone} /> {t.text}
                </span>,
              ];
            })}
          />
          <p className="rm-muted rm-small">
            Last successful rollup: {when(health.jobs.rollup.lastSuccessAt)}. Last successful clean-up: {when(health.jobs.purge.lastSuccessAt)}.
            {!health.cronSecretSet && ' The nightly run is refused until CRON_SECRET is set.'}
          </p>
        </div>
      </div>
      <div className="rm-chart">
        <h3 className="rm-h3">
          Recent runs <InfoTip text="Every rollup and clean-up run, newest first: nightly (cron), Run rollup now (manual) or a one-day re-run (backfill). Kept 90 days." />
        </h3>
        {health.runs.length ? (
          <DataTable
            wide
            head={['Started', 'Job', 'Trigger', 'Day', 'Took', 'Status']}
            rows={health.runs.map((r: JobRun) => [
              when(r.startedAt),
              r.job === 'rollup' ? 'Rollup' : 'Clean-up',
              r.trigger,
              r.lastDay ? prettyDay(r.lastDay) : '—',
              r.durationMs >= 1000 ? `${(r.durationMs / 1000).toFixed(1)} s` : `${r.durationMs} ms`,
              <span className="rm-status">
                <Dot tone={r.status === 'ok' ? 'ok' : 'bad'} /> {r.status === 'ok' ? 'OK' : `Failed: ${r.error || 'error'}`}
              </span>,
            ])}
          />
        ) : (
          <p className="rm-muted rm-small">No runs recorded yet.</p>
        )}
      </div>
      <div className="rm-chart">
        <h3 className="rm-h3">
          API, last 7 days <InfoTip text={`${HELP.errorRate} ${HELP.times}`} />
        </h3>
        <DataTable
          wide
          head={['Route', 'Requests', 'Error rate', 'p50', 'p95']}
          rows={health.routes.map((r) => [
            <code>/api/{r.route === 'pipeline' ? 'recommendations/pipeline' : r.route}</code>,
            formatCount(r.requests),
            r.errorRate === null ? '—' : highErrors(r) ? <span className="rm-status"><Dot tone="warn" label="High error rate" /> {pct(r.errorRate)}</span> : pct(r.errorRate),
            latency(r.p50Ms),
            latency(r.p95Ms),
          ])}
        />
        {health.routes.some((r) => r.requests > 0 && r.p50Ms === null) && (
          <p className="rm-muted rm-small">“—” means no exact response time has been recorded for that route yet.</p>
        )}
      </div>
    </Card>
  );
};

// ---------------------------------------------------------------------------

const AccountsSection: React.FC<{ onError: (e: unknown) => void; isOwner: boolean }> = ({ onError, isOwner }) => {
  const [query, setQuery] = useState('');
  const [account, setAccount] = useState<AccountSummary | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMessage(null);
    try {
      await fn();
    } catch (err) {
      if ((err as AdminApiError)?.code === 'reauth_required') onError(err);
      else setMessage(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const lookup = (e: React.FormEvent) => {
    e.preventDefault();
    setAccount(null);
    setDeleting(false);
    void run(async () => setAccount(await adminApi.lookup(query.trim())));
  };

  const act = (action: 'suspend' | 'reactivate' | 'reset_password') =>
    run(async () => {
      const next = await adminApi.account(account!.readerId, action);
      if ('readerId' in next) setAccount(next);
      setMessage(action === 'reset_password' ? 'Password-reset email sent.' : action === 'suspend' ? 'Account suspended. Sign-in is disabled.' : 'Account reactivated.');
    });

  const remove = () =>
    run(async () => {
      await adminApi.account(account!.readerId, 'delete', confirmText.trim());
      setMessage(`Account ${account!.readerId} and all its data were deleted.`);
      setAccount(null);
      setDeleting(false);
      setConfirmText('');
    });

  return (
    <Card id="accounts" title="Account actions" lead="For abuse reports and deletion requests. Find one reader by reader ID or exact email; there is no list of readers.">
      <form className="rm-search" onSubmit={lookup} role="search">
        <label className="rm-sr" htmlFor="rm-lookup">
          Reader ID or exact email
        </label>
        <Search className="rm-search-icon" size={18} strokeWidth={1.75} aria-hidden="true" />
        <input id="rm-lookup" maxLength={EMAIL_MAX} className="rm-input" placeholder="Reader ID (r_…) or exact email" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" />
        <button className="rm-btn rm-btn-primary" disabled={busy || query.trim().length < 3}>
          Look up
        </button>
      </form>
      {message && (
        <p className="rm-banner" role="status">
          {message}
        </p>
      )}
      {account && (
        <div className="rm-account">
          <dl className="rm-dl">
            <dt>Reader ID</dt>
            <dd>
              <code>{account.readerId}</code>
            </dd>
            <dt>Email</dt>
            <dd>{account.maskedEmail || '—'}</dd>
            <dt>Joined</dt>
            <dd>{account.joined || '—'}</dd>
            <dt>Last active</dt>
            <dd>{account.lastActive || '—'}</dd>
            <dt>Status</dt>
            <dd>
              <span className={`rm-chip ${account.status === 'suspended' ? 'rm-chip-bad' : 'rm-chip-ok'}`}>{account.status}</span>
              {account.isStaff && <span className="rm-chip">staff</span>}
            </dd>
            <dt>Books shelved</dt>
            <dd>{account.counts.booksShelved}</dd>
            <dt>Sessions</dt>
            <dd>{account.counts.sessions}</dd>
            <dt>Gifts sent</dt>
            <dd>{account.counts.giftsSent}</dd>
          </dl>
          {account.isStaff ? (
            <p className="rm-muted">Staff accounts can’t be changed here.</p>
          ) : (
            <div className="rm-actions">
              <button className="rm-btn rm-btn-neutral" disabled={busy} onClick={() => act('reset_password')}>
                Send password-reset email
              </button>
              {account.status === 'active' ? (
                <button className="rm-btn rm-btn-outline" disabled={busy} onClick={() => act('suspend')}>
                  Suspend
                </button>
              ) : (
                <button className="rm-btn rm-btn-outline" disabled={busy} onClick={() => act('reactivate')}>
                  Reactivate
                </button>
              )}
              <button className="rm-btn rm-btn-danger" disabled={busy} onClick={() => setDeleting(true)}>
                Delete account and all data…
              </button>
            </div>
          )}
          {deleting && (
            <div className="rm-danger-zone">
              <p>
                This permanently deletes the account and everything in it: shelves, sessions, moods, gifts sent, profile and files. It can’t be undone.
              </p>
              <label className="rm-label" htmlFor="rm-confirm">
                Type <code>DELETE {account.readerId}</code> to confirm
              </label>
              <input id="rm-confirm" maxLength={200} className="rm-input" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoComplete="off" />
              <div className="rm-actions">
                <button className="rm-btn rm-btn-danger" disabled={busy || confirmText.trim() !== `DELETE ${account.readerId}`} onClick={remove}>
                  Delete permanently
                </button>
                <button className="rm-btn rm-btn-quiet" onClick={() => setDeleting(false)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      {isOwner && <StaffCard onError={onError} />}
    </Card>
  );
};

// ---------------------------------------------------------------------------

const StaffCard: React.FC<{ onError: (e: unknown) => void }> = ({ onError }) => {
  const [roles, setRoles] = useState<RoleRow[] | null>(null);
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    adminApi.roles().then((r) => setRoles(r.roles), onError);
  }, [onError]);

  const change = (role: 'admin' | 'none') => async () => {
    setBusy(true);
    setMessage(null);
    try {
      setRoles((await adminApi.setRole(email.trim(), role)).roles);
      setMessage(role === 'admin' ? 'Admin added. They need to sign out and back in.' : 'Admin removed and signed out.');
      setEmail('');
    } catch (err) {
      setMessage(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rm-subcard" aria-labelledby="h-staff">
      <h3 className="rm-h3" id="h-staff">
        Staff
      </h3>
      <p className="rm-muted rm-small">Owners can add or remove admins. Owners themselves are managed with scripts/make-admin.ts.</p>
      <DataTable empty={roles ? 'No staff yet' : 'Loading…'} head={['Email', 'Role', 'Since']} rows={(roles || []).map((r) => [r.emailMasked || '—', r.role, r.grantedAt.slice(0, 10)])} />
      <form className="rm-inline" onSubmit={(e) => e.preventDefault()}>
        <label className="rm-sr" htmlFor="rm-role-email">
          Email of the account
        </label>
        <input id="rm-role-email" maxLength={EMAIL_MAX} className="rm-input" type="email" placeholder="Their sign-in email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <button className="rm-btn rm-btn-primary" disabled={busy || !email.includes('@')} onClick={change('admin')}>
          Make admin
        </button>
        <button className="rm-btn rm-btn-outline" disabled={busy || !email.includes('@')} onClick={change('none')}>
          Remove admin
        </button>
      </form>
      {message && (
        <p className="rm-banner" role="status">
          {message}
        </p>
      )}
    </div>
  );
};

const FeedbackSection: React.FC<{ onError: (e: unknown) => void }> = ({ onError }) => {
  const [entries, setEntries] = useState<FeedbackEntry[] | null>(null);
  const load = useCallback(() => adminApi.feedback().then((r) => setEntries(r.entries), onError), [onError]);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <Card
      id="feedback"
      title="Reader feedback"
      lead="Answers from the form at /feedback, newest first. Names and emails aren’t collected."
      action={
        <button className="rm-btn rm-btn-quiet" onClick={() => void load()}>
          <RefreshCw size={16} strokeWidth={1.75} aria-hidden="true" /> Refresh
        </button>
      }
    >
      {entries?.length ? (
        <>
          <p className="rm-small">
            {RATINGS.map((r) => (
              <span key={r.value} className="rm-chip">
                {r.label}: {entries.filter((e) => e.rating === r.value).length}
              </span>
            ))}
          </p>
          <ul className="rm-feedback">
            {entries.map((e) => (
              <li key={e.id}>
                <p>
                  <strong>{ratingLabel(e.rating)}</strong> <span className="rm-muted rm-small">{when(e.at)}</span>
                </p>
                {QUESTIONS.filter((q) => e[q.id]).map((q) => (
                  <p key={q.id}>
                    <span className="rm-muted rm-small">{q.label}</span>
                    <br />
                    {e[q.id]}
                  </p>
                ))}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="rm-empty-line">{entries ? 'No feedback yet' : 'Loading…'}</p>
      )}
    </Card>
  );
};

const AuditSection: React.FC<{ onError: (e: unknown) => void }> = ({ onError }) => {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const load = useCallback(() => adminApi.audit().then((r) => setEntries(r.entries), onError), [onError]);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <Card
      id="audit"
      title="Audit log"
      lead="Every admin action, newest first. Entries can’t be edited or deleted."
      action={
        <button className="rm-btn rm-btn-quiet" onClick={() => void load()}>
          <RefreshCw size={16} strokeWidth={1.75} aria-hidden="true" /> Refresh
        </button>
      }
    >
      <DataTable
        caption="Audit log"
        zebra
        wide
        empty={entries ? 'No admin actions yet' : 'Loading…'}
        pageSize={20}
        head={['Time', 'Admin', 'Action', 'Target', 'Result']}
        rows={(entries || []).map((e) => [
          when(e.at),
          `${e.adminEmailMasked || ''} (${e.adminUid.slice(0, 6)}…)`,
          e.action.replace('_', ' '),
          e.targetReaderId ? <code>{e.targetReaderId}</code> : '—',
          e.result,
        ])}
      />
    </Card>
  );
};

// ---------------------------------------------------------------------------

const SecuritySection: React.FC<{ user: User; serverSaysMfa: boolean }> = ({ user, serverSaysMfa }) => {
  const [enrolled, setEnrolled] = useState(hasTotp(user));
  const [pending, setPending] = useState<{ secret: TotpSecret; key: string; url: string } | null>(null);
  const [code, setCode] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  const start = async () => {
    setMessage(null);
    try {
      setPending(await startTotpEnrollment(user));
    } catch (err) {
      const c = (err as { code?: string })?.code || '';
      setMessage(
        c.includes('operation-not-allowed') || c.includes('admin-restricted')
          ? 'Two-step sign-in is not switched on for this Firebase project yet (Authentication → Sign-in method → Multi-factor, TOTP).'
          : c.includes('requires-recent-login')
            ? 'Please sign out and sign in again, then try once more.'
            : errorText(err)
      );
    }
  };
  const finish = async () => {
    try {
      await finishTotpEnrollment(user, pending!.secret, code);
      setEnrolled(true);
      setPending(null);
      setMessage('Two-step sign-in is on. You’ll be asked for a code when you sign in.');
    } catch (err) {
      setMessage(errorText(err));
    }
  };

  return (
    <Card id="security" title="Your sign-in security" lead="Protect your admin account with a second step when signing in.">
      <p className="rm-security-line">
        <Dot tone={enrolled ? 'ok' : 'warn'} />
        <span>
          Two-step sign-in is <strong>{enrolled ? 'on' : 'off'}</strong> for your account
          {serverSaysMfa ? ' and was used for this sign-in.' : '.'}
        </span>
      </p>
      <p className="rm-muted rm-small">If you sign in with Google, turning on 2-Step Verification for that Google account also protects this dashboard.</p>
      {!enrolled && !pending && (
        <button className="rm-btn rm-btn-outline" onClick={start}>
          Set up an authenticator app
        </button>
      )}
      {pending && (
        <div className="rm-subcard rm-stack">
          <p>
            Add this key to your authenticator app (Google Authenticator, 1Password, Authy…): <code className="rm-key">{pending.key}</code>
          </p>
          <p className="rm-small">
            Or open <a href={pending.url}>this setup link</a> on the phone that has the app.
          </p>
          <label className="rm-label" htmlFor="rm-totp">
            6-digit code from the app
          </label>
          <input id="rm-totp" maxLength={7} className="rm-input" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} />
          <button className="rm-btn rm-btn-primary" disabled={code.replace(/\s/g, '').length !== 6} onClick={finish}>
            Turn on
          </button>
        </div>
      )}
      {message && (
        <p className="rm-banner" role="status">
          {message}
        </p>
      )}
    </Card>
  );
};
