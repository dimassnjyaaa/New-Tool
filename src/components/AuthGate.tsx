import React, { useMemo, useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import {
  ArrowRight,
  Check,
  Moon,
  Search,
  Sun,
} from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';
import { claimAgentProfile } from '../lib/firestoreService';
import type { AgentProfile, LobConfig, UserAccount } from '../types/wfm';
import { PWAInstallButton } from './PWAInstallButton';

interface SignInScreenProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

export const SignInScreen: React.FC<SignInScreenProps> = ({
  theme,
  onToggleTheme,
}) => {
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in failed.';
      if (!msg.includes('popup-closed-by-user')) {
        setError(msg);
      }
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F8FA] dark:bg-[#090A0F] text-zinc-950 dark:text-zinc-100">
      <header className="w-full pt-safe px-safe border-b border-zinc-200/70 dark:border-white/[0.07] bg-white/85 dark:bg-[#090A0F]/85 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-8 px-4 sm:px-6">
          <span className="text-[17px] font-bold tracking-[-0.03em] text-zinc-950 dark:text-zinc-50 whitespace-nowrap shrink-0">
            ShiftDesk
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={onToggleTheme}
              className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/[0.06] hover:text-zinc-950 dark:hover:text-zinc-100 transition-colors cursor-pointer"
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-8 sm:py-14">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          {/* Editorial Lead + Mobile-First Headline */}
          <div className="lg:col-span-7 flex flex-col justify-center">
            <p className="text-xs font-medium text-blue-600 dark:text-blue-400 tracking-[-0.01em]">
              Workforce Scheduling &amp; Quota Control
            </p>
            <h1
              className="mt-2.5 text-[28px] sm:text-4xl lg:text-[42px] font-bold tracking-[-0.035em] leading-[1.12] text-zinc-950 dark:text-zinc-50"
              style={{ textWrap: 'balance' }}
            >
              Day-off, leave, and shift swap requests—with live daily quotas.
            </h1>
            <p className="mt-3.5 text-sm sm:text-[15px] leading-relaxed text-zinc-600 dark:text-zinc-400 max-w-lg">
              Designed for high-volume BPO teams scaling from 80 to 500+ live-chat agents. Check open slots in real time, review in two stages, and export WFM-ready schedules in one tap.
            </p>

            {/* Desktop 3-column operational summary */}
            <div className="hidden lg:grid mt-10 grid-cols-3 gap-6 border-t border-zinc-200/80 dark:border-white/[0.08] pt-6">
              <div>
                <p className="text-[13px] font-semibold text-zinc-950 dark:text-zinc-100">
                  Live LOB Quotas
                </p>
                <p className="mt-1 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                  Dynamic headcount caps, weekday and weekend splits, and blackout locks.
                </p>
              </div>
              <div>
                <p className="text-[13px] font-semibold text-zinc-950 dark:text-zinc-100">
                  Two-Stage Routing
                </p>
                <p className="mt-1 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                  Team Leader coverage checks followed by WFM fairness-scored sign-off.
                </p>
              </div>
              <div>
                <p className="text-[13px] font-semibold text-zinc-950 dark:text-zinc-100">
                  One-Tap WFM TSV
                </p>
                <p className="mt-1 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                  Copy clean tab-separated rows or grouped email digests straight to your tool.
                </p>
              </div>
            </div>
          </div>

          {/* Elevated Sign-In Card */}
          <div className="lg:col-span-5">
            <div className="rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#12141C] p-6 sm:p-8 shadow-[0_8px_30px_rgba(15,23,42,0.05)] dark:shadow-[0_12px_40px_rgba(0,0,0,0.45)]">
              <h2 className="text-lg font-semibold tracking-[-0.02em] text-zinc-950 dark:text-zinc-50">
                Sign in to your workspace
              </h2>
              <p className="mt-1.5 text-[13.5px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                Continue with your work Google account to open your Agent, Team Leader, or WFM Admin view.
              </p>

              {error && (
                <div className="mt-4 rounded-xl bg-rose-50 dark:bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                  {error}
                </div>
              )}

              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={signingIn}
                className="mt-6 flex min-h-[48px] w-full items-center justify-center gap-2.5 rounded-xl bg-zinc-950 dark:bg-white px-4 py-3 text-sm font-semibold text-white dark:text-zinc-950 hover:bg-zinc-800 dark:hover:bg-zinc-200 active:scale-[0.99] disabled:opacity-60 transition-all duration-150 cursor-pointer"
              >
                <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="currentColor"
                    d="M21.35 11.1H12v2.92h5.35c-.23 1.5-1.74 4.4-5.35 4.4-3.22 0-5.85-2.67-5.85-5.95S8.78 6.52 12 6.52c1.83 0 3.06.78 3.76 1.45l2.56-2.48C16.68 3.96 14.55 3 12 3 7.03 3 3 7.03 3 12s4.03 9 9 9c5.2 0 8.64-3.65 8.64-8.8 0-.59-.07-1.04-.29-1.1z"
                  />
                </svg>
                <span>{signingIn ? 'Signing in…' : 'Continue with Google'}</span>
              </button>

              <p className="mt-5 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                First-time agents link their Agent ID once to unlock live LOB slot calendars and TL routing.
              </p>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};

interface ProfileLinkerProps {
  account: UserAccount;
  agents: AgentProfile[];
  lobs: LobConfig[];
  isAdmin: boolean;
  onSkipToAdmin?: () => void;
  onSeedSample?: () => Promise<void>;
  onLinked: () => void;
}

export const ProfileLinker: React.FC<ProfileLinkerProps> = ({
  account,
  agents,
  lobs,
  isAdmin,
  onSkipToAdmin,
  onSeedSample,
  onLinked,
}) => {
  const [search, setSearch] = useState('');
  const [lobFilter, setLobFilter] = useState('all');
  const [selectedId, setSelectedId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const availableAgents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return agents
      .filter((a) => a.active)
      .filter((a) => lobFilter === 'all' || a.lobId === lobFilter)
      .filter((a) => {
        if (!q) return true;
        return (
          a.agentId.toLowerCase().includes(q) ||
          a.agentName.toLowerCase().includes(q) ||
          a.teamLeader.toLowerCase().includes(q) ||
          a.lobName.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.agentName.localeCompare(b.agentName));
  }, [agents, search, lobFilter]);

  const handleLink = async () => {
    const chosen = agents.find((a) => a.agentId === selectedId);
    if (!chosen) return;
    setSubmitting(true);
    setError(null);
    try {
      await claimAgentProfile(account.uid, chosen, account.role);
      onLinked();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to link profile.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSeed = async () => {
    if (!onSeedSample) return;
    setSeeding(true);
    setError(null);
    try {
      await onSeedSample();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load sample roster.');
    } finally {
      setSeeding(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl py-4 sm:py-8">
      <div className="rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#12141C] p-5 sm:p-8 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
              Directory Setup
            </p>
            <h1 className="mt-1 text-xl sm:text-2xl font-bold tracking-[-0.025em] text-zinc-950 dark:text-zinc-50">
              Link your Agent ID
            </h1>
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
              Signed in as <span className="text-zinc-800 dark:text-zinc-200 font-medium">{account.email}</span>. Choose your profile to load your LOB quota calendar.
            </p>
          </div>
          {isAdmin && onSkipToAdmin && (
            <button
              type="button"
              onClick={onSkipToAdmin}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-zinc-200 dark:border-white/[0.1] px-4 py-2 text-xs font-semibold text-zinc-800 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/[0.04] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>WFM Console</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {error && (
          <div className="mt-4 rounded-xl bg-rose-50 dark:bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        {agents.length === 0 ? (
          <div className="mt-6 rounded-xl bg-zinc-50 dark:bg-white/[0.03] p-6 sm:p-8 text-center">
            <p className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
              No agents in the directory yet
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400 max-w-md mx-auto">
              {isAdmin
                ? 'Load a sample roster for ASL, Promo, and France to test immediately, or open WFM Console to bulk-paste your live roster.'
                : 'Ask your WFM Administrator to import your Agent ID into the active directory.'}
            </p>
            {isAdmin && (
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                {onSeedSample && (
                  <button
                    type="button"
                    onClick={handleSeed}
                    disabled={seeding}
                    className="min-h-[44px] rounded-xl bg-zinc-950 dark:bg-white px-4 py-2.5 text-xs font-semibold text-white dark:text-zinc-950 hover:opacity-90 disabled:opacity-60 transition-opacity cursor-pointer"
                  >
                    {seeding ? 'Loading Sample Roster…' : 'Load Sample Roster'}
                  </button>
                )}
                {onSkipToAdmin && (
                  <button
                    type="button"
                    onClick={onSkipToAdmin}
                    className="min-h-[44px] rounded-xl border border-zinc-200 dark:border-white/[0.1] px-4 py-2.5 text-xs font-semibold text-zinc-800 dark:text-zinc-200 hover:bg-white dark:hover:bg-white/[0.04] transition-colors cursor-pointer"
                  >
                    Bulk Import in WFM Admin
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="mt-6 flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search Agent ID, name, or Team Leader…"
                  className="min-h-[44px] w-full rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-white/[0.03] pl-10 pr-3.5 text-sm text-zinc-950 dark:text-zinc-100 placeholder:text-zinc-400 focus:border-zinc-400 dark:focus:border-white/25 focus:bg-white dark:focus:bg-[#161923] focus:outline-none transition-colors"
                />
              </div>
              <select
                value={lobFilter}
                onChange={(e) => setLobFilter(e.target.value)}
                aria-label="Filter by LOB"
                className="min-h-[44px] rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-white/[0.03] px-3.5 text-sm text-zinc-950 dark:text-zinc-100 focus:border-zinc-400 dark:focus:border-white/25 focus:outline-none"
              >
                <option value="all">All LOBs</option>
                {lobs.map((lob) => (
                  <option key={lob.id} value={lob.id}>
                    {lob.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="mt-4 max-h-80 overflow-y-auto divide-y divide-zinc-100 dark:divide-white/[0.06] rounded-xl border border-zinc-200/80 dark:border-white/[0.08]">
              {availableAgents.length === 0 ? (
                <div className="p-6 text-center text-sm text-zinc-500 dark:text-zinc-400">
                  No matching active profiles found.
                </div>
              ) : (
                availableAgents.map((agent) => {
                  const isTaken =
                    Boolean(agent.claimedUid) &&
                    agent.claimedUid !== account.uid &&
                    !isAdmin;
                  const isSelected = selectedId === agent.agentId;

                  return (
                    <button
                      key={agent.agentId}
                      type="button"
                      disabled={isTaken}
                      onClick={() => setSelectedId(agent.agentId)}
                      className={`w-full min-h-[60px] flex items-center justify-between gap-4 px-4 py-3 text-left transition-colors duration-150 ${
                        isTaken
                          ? 'opacity-45 cursor-not-allowed'
                          : isSelected
                          ? 'bg-zinc-950/[0.04] dark:bg-white/[0.06] cursor-pointer'
                          : 'hover:bg-zinc-50 dark:hover:bg-white/[0.03] cursor-pointer'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400 tabular-nums">
                            {agent.agentId}
                          </span>
                          <span className="text-sm font-semibold text-zinc-950 dark:text-zinc-100 truncate">
                            {agent.agentName}
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-zinc-500 dark:text-zinc-400">
                          <span>{agent.lobName}</span>
                          <span aria-hidden="true">·</span>
                          <span>TL {agent.teamLeader}</span>
                          {agent.role !== 'agent' && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-medium text-zinc-700 dark:text-zinc-300">
                                {agent.role === 'tl' ? 'Team Leader' : 'WFM Admin'}
                              </span>
                            </>
                          )}
                          {isTaken && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-rose-600 dark:text-rose-400">Already linked</span>
                            </>
                          )}
                        </div>
                      </div>
                      <div
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors ${
                          isSelected
                            ? 'border-zinc-950 bg-zinc-950 text-white dark:border-white dark:bg-white dark:text-zinc-950'
                            : 'border-zinc-300 dark:border-zinc-700'
                        }`}
                      >
                        {isSelected && <Check className="h-3 w-3" />}
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            <div className="mt-5 flex items-center justify-end">
              <button
                type="button"
                disabled={!selectedId || submitting}
                onClick={handleLink}
                className="min-h-[48px] w-full sm:w-auto rounded-xl bg-zinc-950 dark:bg-white px-6 py-3 text-sm font-semibold text-white dark:text-zinc-950 hover:opacity-90 active:scale-[0.99] disabled:opacity-45 transition-all duration-150 cursor-pointer"
              >
                {submitting ? 'Linking Profile…' : 'Confirm & Continue'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
