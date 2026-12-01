import React, { useMemo, useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import {
  ArrowRight,
  CalendarCheck2,
  Check,
  LogIn,
  Moon,
  Search,
  ShieldCheck,
  Sun,
  UserCheck,
  Users,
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
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-[#090D16] text-slate-900 dark:text-slate-100">
      <header className="w-full border-b border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-[#111827]/80 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-8 px-4 sm:px-6">
          <span className="text-lg font-bold tracking-tight whitespace-nowrap shrink-0">
            ShiftDesk
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={onToggleTheme}
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          {/* Left operational overview */}
          <div className="lg:col-span-7 flex flex-col justify-center">
            <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
              BPO Workforce Operations
            </p>
            <h1
              className="mt-2 text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-slate-50"
              style={{ textWrap: 'balance' }}
            >
              Day-off, leave, and shift swap scheduling with live LOB quotas.
            </h1>
            <p className="mt-4 text-sm sm:text-base leading-relaxed text-slate-600 dark:text-slate-300 max-w-xl">
              Built for live-chat teams scaling from 80 to 500+ agents. Check remaining daily slots before requesting, route two-stage TL and WFM approvals, and copy WFM-ready TSV exports in one tap.
            </p>

            <div className="mt-8 grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-slate-200 dark:border-slate-800 pt-6">
              <div>
                <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold text-sm">
                  <CalendarCheck2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>Live Quotas</span>
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Dynamic headcount caps, weekday vs. weekend splits, and blackout locks.
                </p>
              </div>
              <div>
                <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold text-sm">
                  <Users className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span>2-Stage Review</span>
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Team Leader coverage checks followed by WFM fairness-scored sign-off.
                </p>
              </div>
              <div>
                <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold text-sm">
                  <ShieldCheck className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>Atomic Rules</span>
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Duplicate-date and quota limits enforced on both client and database.
                </p>
              </div>
            </div>
          </div>

          {/* Right sign-in card */}
          <div className="lg:col-span-5 flex flex-col justify-center">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 sm:p-8">
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                Sign in to ShiftDesk
              </h2>
              <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
                Use your work Google account to access your Agent, Team Leader, or WFM Admin workspace.
              </p>

              {error && (
                <div className="mt-4 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/50 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                  {error}
                </div>
              )}

              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={signingIn}
                className="mt-6 flex min-h-[48px] w-full items-center justify-center gap-2.5 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60 transition-colors cursor-pointer"
              >
                <LogIn className="h-4 w-4 shrink-0" />
                <span>{signingIn ? 'Signing in...' : 'Continue with Google'}</span>
              </button>

              <p className="mt-5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                After signing in, agents link their Agent ID from the active directory once to see live LOB slot availability.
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
    <div className="mx-auto max-w-3xl px-4 py-8 sm:py-12">
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 sm:p-8">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-blue-600 dark:text-blue-400 text-xs font-semibold">
              <UserCheck className="h-4 w-4" />
              <span>Link Operational Profile</span>
            </div>
            <h1 className="mt-1.5 text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Select your Agent ID from the directory
            </h1>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Signed in as {account.email}. Pick your roster profile to load your LOB quota calendar and Team Leader routing.
            </p>
          </div>
          {isAdmin && onSkipToAdmin && (
            <button
              type="button"
              onClick={onSkipToAdmin}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Open WFM Admin</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {error && (
          <div className="mt-4 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/50 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        {agents.length === 0 ? (
          <div className="mt-6 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center">
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
              No agents in the directory yet.
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              {isAdmin
                ? 'Load a starter sample roster for ASL, Promo, and France, or go directly to WFM Admin to bulk-paste your live roster.'
                : 'Ask your WFM Administrator to import your Agent ID into the active directory.'}
            </p>
            {isAdmin && (
              <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
                {onSeedSample && (
                  <button
                    type="button"
                    onClick={handleSeed}
                    disabled={seeding}
                    className="min-h-[44px] rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    {seeding ? 'Loading Sample Roster...' : 'Load Sample Roster & Requests'}
                  </button>
                )}
                {onSkipToAdmin && (
                  <button
                    type="button"
                    onClick={onSkipToAdmin}
                    className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    Bulk Import in WFM Admin
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="mt-6 flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search Agent ID, name, or Team Leader..."
                  className="min-h-[44px] w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 pl-10 pr-3.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <select
                value={lobFilter}
                onChange={(e) => setLobFilter(e.target.value)}
                aria-label="Filter by LOB"
                className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
              >
                <option value="all">All LOBs</option>
                {lobs.map((lob) => (
                  <option key={lob.id} value={lob.id}>
                    {lob.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="mt-4 max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
              {availableAgents.length === 0 ? (
                <div className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">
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
                      className={`w-full min-h-[60px] flex items-center justify-between gap-4 px-4 py-3 text-left transition-colors ${
                        isTaken
                          ? 'opacity-50 cursor-not-allowed bg-slate-50 dark:bg-slate-900/40'
                          : isSelected
                          ? 'bg-blue-50 dark:bg-blue-950/40 cursor-pointer'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400 tabular-nums">
                            {agent.agentId}
                          </span>
                          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {agent.agentName}
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
                          <span>LOB: {agent.lobName}</span>
                          <span aria-hidden="true">·</span>
                          <span>TL: {agent.teamLeader}</span>
                          {agent.role !== 'agent' && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-medium text-slate-700 dark:text-slate-300">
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
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border ${
                          isSelected
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-slate-300 dark:border-slate-700'
                        }`}
                      >
                        {isSelected && <Check className="h-3.5 w-3.5" />}
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            <div className="mt-5 flex items-center justify-end gap-3">
              <button
                type="button"
                disabled={!selectedId || submitting}
                onClick={handleLink}
                className="min-h-[48px] w-full sm:w-auto rounded-xl bg-blue-600 px-6 py-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50 transition-colors cursor-pointer"
              >
                {submitting ? 'Linking Profile...' : 'Confirm & Continue'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
