import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  collection,
  doc,
  onSnapshot,
  query,
  where,
  type Timestamp,
} from 'firebase/firestore';
import {
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  LogOut,
  Megaphone,
  Moon,
  Shield,
  Sun,
  X,
  XCircle,
} from 'lucide-react';
import { AgentView } from './components/AgentView';
import { ProfileLinker, SignInScreen } from './components/AuthGate';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { TeamLeaderView } from './components/TeamLeaderView';
import { WfmAdminView } from './components/WfmAdminView';
import { useTheme } from './hooks/useTheme';
import { auth, db, handleFirestoreError, OperationType } from './lib/firebase';
import {
  DEFAULT_WFM_SETTINGS,
  ensureUserAccount,
  seedSampleRosterAndRequests,
  seedStarterConfigIfEmpty,
  unlinkAgentProfile,
} from './lib/firestoreService';
import {
  type AgentProfile,
  BOOTSTRAP_ADMIN_EMAIL,
  type DailyQuota,
  type LobConfig,
  type ScheduleRequest,
  type UserAccount,
  type WaitlistEntry,
  type WfmSettings,
} from './types/wfm';

type ActiveView = 'agent' | 'tl' | 'admin';

interface ToastState {
  id: number;
  message: string;
  tone: 'success' | 'error';
}

function ShiftDeskApp() {
  const { theme, toggleTheme } = useTheme();

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [account, setAccount] = useState<UserAccount | null>(null);
  const [accountLoading, setAccountLoading] = useState(false);

  const [lobs, setLobs] = useState<LobConfig[]>([]);
  const [settings, setSettings] = useState<WfmSettings>({
    ...DEFAULT_WFM_SETTINGS,
    updatedAt: null as unknown as Timestamp,
  });
  const [agents, setAgents] = useState<AgentProfile[]>([]);
  const [ownRequests, setOwnRequests] = useState<ScheduleRequest[]>([]);
  const [teamRequests, setTeamRequests] = useState<ScheduleRequest[]>([]);
  const [swapPartnerRequests, setSwapPartnerRequests] = useState<ScheduleRequest[]>([]);
  const [adminRequests, setAdminRequests] = useState<ScheduleRequest[]>([]);
  const [waitlist, setWaitlist] = useState<WaitlistEntry[]>([]);
  const [adminEmails, setAdminEmails] = useState<string[]>([]);
  const [quotaMap, setQuotaMap] = useState<Record<string, DailyQuota>>({});

  const [activeView, setActiveView] = useState<ActiveView>('agent');
  const [showProfilePicker, setShowProfilePicker] = useState(false);
  const [dismissedAnnouncement, setDismissedAnnouncement] = useState('');
  const [toast, setToast] = useState<ToastState | null>(null);

  const notify = useCallback((message: string, tone: 'success' | 'error' = 'success') => {
    const id = Date.now();
    setToast({ id, message, tone });
    setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 4000);
  }, []);

  // 1. Auth state listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user) {
        setAccount(null);
        setLobs([]);
        setAgents([]);
        setOwnRequests([]);
        setTeamRequests([]);
        setSwapPartnerRequests([]);
        setAdminRequests([]);
        setWaitlist([]);
        setQuotaMap({});
        return;
      }

      setAccountLoading(true);
      try {
        const ensured = await ensureUserAccount({
          uid: user.uid,
          email: user.email,
          displayName: user.displayName,
        });
        setAccount(ensured);

        const isBootAdmin =
          user.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
        if (ensured.role === 'admin' || isBootAdmin) {
          await seedStarterConfigIfEmpty(user.uid);
          if (!ensured.agentId) {
            setActiveView('admin');
          }
        } else if (ensured.role === 'tl') {
          setActiveView('tl');
        } else {
          setActiveView('agent');
        }
      } catch (err) {
        console.error('Account init error:', err);
      } finally {
        setAccountLoading(false);
      }
    });
    return () => unsub();
  }, []);

  const isBootstrapAdmin =
    firebaseUser?.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
  const isAdmin = account?.role === 'admin' || Boolean(isBootstrapAdmin);
  const isTL = isAdmin || account?.role === 'tl';

  // 2. Real-time Firestore listeners (strictly after authReady && firebaseUser)
  useEffect(() => {
    if (!authReady || !firebaseUser) return;

    const uid = firebaseUser.uid;
    const unsubs: Array<() => void> = [];

    // User profile listener
    unsubs.push(
      onSnapshot(
        doc(db, 'users', uid),
        (snap) => {
          if (snap.exists()) {
            setAccount(snap.data() as UserAccount);
          }
        },
        (err) => handleFirestoreError(err, OperationType.GET, `users/${uid}`)
      )
    );

    // Global WFM settings listener
    unsubs.push(
      onSnapshot(
        doc(db, 'settings', 'wfmConfig'),
        (snap) => {
          if (snap.exists()) {
            setSettings(snap.data() as WfmSettings);
          }
        },
        (err) => handleFirestoreError(err, OperationType.GET, 'settings/wfmConfig')
      )
    );

    // LOBs listener
    const lobsQuery = isAdmin
      ? collection(db, 'lobs')
      : query(collection(db, 'lobs'), where('active', '==', true));
    unsubs.push(
      onSnapshot(
        lobsQuery,
        (snap) => {
          const list = snap.docs
            .map((d) => d.data() as LobConfig)
            .sort((a, b) => a.name.localeCompare(b.name));
          setLobs(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'lobs')
      )
    );

    // Active Agents directory listener
    const agentsQuery = isAdmin
      ? collection(db, 'agents')
      : query(collection(db, 'agents'), where('active', '==', true));
    unsubs.push(
      onSnapshot(
        agentsQuery,
        (snap) => {
          setAgents(snap.docs.map((d) => d.data() as AgentProfile));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'agents')
      )
    );

    // Daily Quotas listener
    const quotasQuery = isAdmin
      ? collection(db, 'dailyQuotas')
      : query(collection(db, 'dailyQuotas'), where('usedSlots', '>=', 0));
    unsubs.push(
      onSnapshot(
        quotasQuery,
        (snap) => {
          const map: Record<string, DailyQuota> = {};
          for (const d of snap.docs) {
            map[d.id] = d.data() as DailyQuota;
          }
          setQuotaMap(map);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'dailyQuotas')
      )
    );

    // Waitlist listener
    const waitlistQuery = isAdmin
      ? collection(db, 'waitlist')
      : query(collection(db, 'waitlist'), where('status', '==', 'Waiting'));
    unsubs.push(
      onSnapshot(
        waitlistQuery,
        (snap) => {
          setWaitlist(snap.docs.map((d) => d.data() as WaitlistEntry));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'waitlist')
      )
    );

    // Requests & Admin Emails listeners scoped strictly to security rule predicates
    if (isAdmin) {
      unsubs.push(
        onSnapshot(
          collection(db, 'requests'),
          (snap) => {
            setAdminRequests(snap.docs.map((d) => d.data() as ScheduleRequest));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'requests')
        )
      );
      unsubs.push(
        onSnapshot(
          collection(db, 'adminEmails'),
          (snap) => {
            setAdminEmails(snap.docs.map((d) => String(d.data().email || d.id)).sort());
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'adminEmails')
        )
      );
    } else {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'requests'), where('ownerUid', '==', uid)),
          (snap) => {
            setOwnRequests(snap.docs.map((d) => d.data() as ScheduleRequest));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'requests')
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'requests'), where('teamLeaderUid', '==', uid)),
          (snap) => {
            setTeamRequests(snap.docs.map((d) => d.data() as ScheduleRequest));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'requests')
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'requests'), where('swapPartnerUid', '==', uid)),
          (snap) => {
            setSwapPartnerRequests(snap.docs.map((d) => d.data() as ScheduleRequest));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'requests')
        )
      );
    }

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [authReady, firebaseUser, isAdmin]);

  // Merged request list deduplicated by ID
  const allVisibleRequests = useMemo(() => {
    if (isAdmin) return adminRequests;
    const map = new Map<string, ScheduleRequest>();
    for (const r of ownRequests) map.set(r.id, r);
    for (const r of teamRequests) map.set(r.id, r);
    for (const r of swapPartnerRequests) map.set(r.id, r);
    return Array.from(map.values());
  }, [isAdmin, adminRequests, ownRequests, teamRequests, swapPartnerRequests]);

  const linkedAgentProfile = useMemo(() => {
    if (!account?.agentId) return null;
    return agents.find((a) => a.agentId === account.agentId) ?? null;
  }, [agents, account?.agentId]);

  const linkedLob = useMemo(() => {
    if (!linkedAgentProfile) return lobs[0] ?? null;
    return lobs.find((l) => l.id === linkedAgentProfile.lobId) ?? lobs[0] ?? null;
  }, [lobs, linkedAgentProfile]);

  const lobTeammates = useMemo(() => {
    if (!linkedLob) return [];
    return agents.filter((a) => a.lobId === linkedLob.id && a.active);
  }, [agents, linkedLob]);

  const availableNavItems = useMemo(() => {
    const items: Array<{ key: ActiveView; label: string; icon: React.ComponentType<{ className?: string }> }> = [
      { key: 'agent', label: 'Agent', icon: CalendarDays },
    ];
    if (isTL) {
      items.push({ key: 'tl', label: 'Team Leader', icon: ClipboardCheck });
    }
    if (isAdmin) {
      items.push({ key: 'admin', label: 'WFM Admin', icon: Shield });
    }
    return items;
  }, [isTL, isAdmin]);

  const handleSignOut = async () => {
    await signOut(auth);
  };

  const handleUnlinkProfile = async () => {
    if (!account || !account.agentId) return;
    try {
      await unlinkAgentProfile(account.uid, account.agentId, account.role);
      setShowProfilePicker(false);
      if (isAdmin) {
        setActiveView('admin');
      }
      notify('Agent profile unlinked from your Google account.', 'success');
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Could not unlink profile.',
        'error'
      );
    }
  };

  if (!authReady || (firebaseUser && accountLoading && !account)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F7F8FA] dark:bg-[#090A0F]">
        <div className="space-y-2 text-center">
          <p className="text-lg font-bold tracking-[-0.03em] text-zinc-950 dark:text-zinc-50">
            ShiftDesk
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Preparing your workspace…
          </p>
        </div>
      </div>
    );
  }

  if (!firebaseUser || !account) {
    return (
      <>
        <SignInScreen theme={theme} onToggleTheme={toggleTheme} />
        <OfflineIndicator />
      </>
    );
  }

  const needsProfileLink =
    showProfilePicker || (activeView === 'agent' && !linkedAgentProfile);

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F8FA] dark:bg-[#090A0F] text-zinc-950 dark:text-zinc-100">
      {/* Top Navigation Bar (Strict 3-Zone Contract / Sleek 52px Mobile Header + iOS Safe Area) */}
      <header className="no-print sticky top-0 z-30 pt-safe px-safe border-b border-zinc-200/70 dark:border-white/[0.07] bg-white/85 dark:bg-[#090A0F]/85 backdrop-blur-xl">
        <div className="mx-auto flex h-13 md:h-15 max-w-6xl items-center justify-between gap-4 md:gap-8 px-4 sm:px-6">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => {
              setShowProfilePicker(false);
              setActiveView(isAdmin && !linkedAgentProfile ? 'admin' : 'agent');
            }}
            className="text-[17px] md:text-lg font-bold tracking-[-0.03em] text-zinc-950 dark:text-zinc-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            ShiftDesk
          </button>

          {/* Zone 2: Desktop Single-Line Text Navigation Links */}
          <nav
            aria-label="Primary workspace navigation"
            className="hidden md:flex items-center gap-7 h-full"
          >
            {availableNavItems.map((item) => {
              const active = activeView === item.key && !showProfilePicker;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    setShowProfilePicker(false);
                    setActiveView(item.key);
                  }}
                  className={`relative flex h-full items-center text-[13.5px] font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'text-zinc-950 dark:text-zinc-50'
                      : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-zinc-950 dark:bg-white" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Quiet Actions + Install */}
          <div className="flex items-center gap-1.5 shrink-0">
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={toggleTheme}
              className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/[0.06] hover:text-zinc-950 dark:hover:text-zinc-100 transition-colors duration-150 cursor-pointer"
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex h-9 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/[0.06] hover:text-zinc-950 dark:hover:text-zinc-100 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
              aria-label="Sign out"
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Canvas */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 sm:px-6 pt-5 sm:pt-7 pb-24 md:pb-12">
        {/* WFM Notice Banner */}
        {settings.announcement?.trim() &&
          dismissedAnnouncement !== settings.announcement.trim() && (
            <div
              role="note"
              className="no-print mb-5 flex items-start justify-between gap-3 rounded-2xl border border-blue-200/80 dark:border-blue-500/20 bg-blue-50/75 dark:bg-blue-500/[0.08] px-4 py-3 text-xs text-blue-950 dark:text-blue-100"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <Megaphone className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400 mt-0.5" />
                <p className="leading-relaxed">
                  <span className="font-semibold">WFM Notice:</span> {settings.announcement.trim()}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDismissedAnnouncement(settings.announcement?.trim() ?? '')}
                aria-label="Dismiss notice"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-blue-700/70 dark:text-blue-300/70 hover:bg-blue-100/80 dark:hover:bg-blue-500/15 hover:text-blue-950 dark:hover:text-blue-100 transition-colors cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

        {needsProfileLink ? (
          <ProfileLinker
            account={account}
            agents={agents}
            lobs={lobs}
            isAdmin={isAdmin}
            onSkipToAdmin={
              isAdmin
                ? () => {
                    setShowProfilePicker(false);
                    setActiveView('admin');
                  }
                : undefined
            }
            onSeedSample={
              isAdmin
                ? async () => {
                    const res = await seedSampleRosterAndRequests(
                      account.uid,
                      account.displayName || 'WFM Admin',
                      lobs
                    );
                    notify(
                      `Loaded ${res.agentsAdded} profiles and ${res.requestsAdded} requests.`,
                      'success'
                    );
                  }
                : undefined
            }
            onLinked={() => {
              setShowProfilePicker(false);
              setActiveView('agent');
              notify('Agent profile linked to your account.', 'success');
            }}
          />
        ) : activeView === 'agent' && linkedAgentProfile && linkedLob ? (
          <AgentView
            account={account}
            agentProfile={linkedAgentProfile}
            lob={linkedLob}
            settings={settings}
            quotaMap={quotaMap}
            myRequests={allVisibleRequests}
            waitlist={waitlist}
            lobTeammates={lobTeammates}
            onSwitchProfile={isAdmin ? () => setShowProfilePicker(true) : undefined}
            onUnlinkProfile={handleUnlinkProfile}
            onNotify={notify}
          />
        ) : activeView === 'tl' && isTL ? (
          <TeamLeaderView
            account={account}
            isAdmin={isAdmin}
            agents={agents}
            lobs={lobs}
            quotaMap={quotaMap}
            requests={allVisibleRequests}
            onNotify={notify}
          />
        ) : activeView === 'admin' && isAdmin ? (
          <WfmAdminView
            account={account}
            lobs={lobs}
            settings={settings}
            agents={agents}
            requests={allVisibleRequests}
            waitlist={waitlist}
            quotaMap={quotaMap}
            adminEmails={adminEmails}
            onNotify={notify}
          />
        ) : (
          <div className="rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#12141C] p-8 text-center shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            <p className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
              Setting up your workspace…
            </p>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              Syncing LOB configuration from Firestore.
            </p>
          </div>
        )}
      </main>

      {/* Mobile Fixed Bottom Tab Bar */}
      <nav
        aria-label="Mobile bottom navigation"
        className="no-print md:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-zinc-200/80 dark:border-white/[0.08] bg-white/90 dark:bg-[#0E1017]/90 backdrop-blur-xl pb-safe"
      >
        <div
          className={`grid h-14 items-stretch ${
            availableNavItems.length === 3
              ? 'grid-cols-3'
              : availableNavItems.length === 2
              ? 'grid-cols-2'
              : 'grid-cols-1'
          }`}
        >
          {availableNavItems.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.key && !showProfilePicker;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setShowProfilePicker(false);
                  setActiveView(item.key);
                }}
                className={`relative flex min-h-[48px] flex-col items-center justify-center gap-1 transition-colors duration-150 cursor-pointer ${
                  active
                    ? 'text-zinc-950 dark:text-white font-semibold'
                    : 'text-zinc-400 dark:text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300'
                }`}
              >
                {active && (
                  <span className="absolute top-0 left-1/2 h-[2px] w-8 -translate-x-1/2 rounded-full bg-zinc-950 dark:bg-white" />
                )}
                <Icon className="h-[19px] w-[19px]" />
                <span className="text-[10.5px] leading-none tracking-[-0.01em]">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Floating Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`no-print fixed top-safe-16 right-4 z-50 flex max-w-sm items-center gap-2.5 rounded-xl border px-4 py-3 text-xs font-medium shadow-lg backdrop-blur-md ${
            toast.tone === 'error'
              ? 'border-rose-200/80 dark:border-rose-500/25 bg-white/95 dark:bg-[#191217]/95 text-rose-800 dark:text-rose-200'
              : 'border-zinc-200/80 dark:border-white/[0.1] bg-zinc-950/95 dark:bg-white/95 text-white dark:text-zinc-950'
          }`}
        >
          {toast.tone === 'error' ? (
            <XCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400 dark:text-emerald-600" />
          )}
          <span>{toast.message}</span>
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ShiftDeskApp />
    </ErrorBoundary>
  );
}
