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
  Moon,
  Shield,
  Sun,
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
} from './lib/firestoreService';
import {
  type AgentProfile,
  BOOTSTRAP_ADMIN_EMAIL,
  type DailyQuota,
  type LobConfig,
  type ScheduleRequest,
  type UserAccount,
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
  const [adminRequests, setAdminRequests] = useState<ScheduleRequest[]>([]);
  const [adminEmails, setAdminEmails] = useState<string[]>([]);
  const [quotaMap, setQuotaMap] = useState<Record<string, DailyQuota>>({});

  const [activeView, setActiveView] = useState<ActiveView>('agent');
  const [showProfilePicker, setShowProfilePicker] = useState(false);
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
        setAdminRequests([]);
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
    return Array.from(map.values());
  }, [isAdmin, adminRequests, ownRequests, teamRequests]);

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

  if (!authReady || (firebaseUser && accountLoading && !account)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#090D16]">
        <div className="space-y-2 text-center">
          <p className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100">
            ShiftDesk
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Loading workspace...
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
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-[#090D16] text-slate-900 dark:text-slate-100">
      {/* Top Navigation Bar (Strict 3-Zone Desktop Contract / Compact 48px Mobile Header) */}
      <header className="no-print sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-[#111827]/90 backdrop-blur-md">
        <div className="mx-auto flex h-12 md:h-14 max-w-7xl items-center justify-between gap-4 md:gap-8 px-4 sm:px-6">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => {
              setShowProfilePicker(false);
              setActiveView(isAdmin && !linkedAgentProfile ? 'admin' : 'agent');
            }}
            className="text-base md:text-lg font-bold tracking-tight text-slate-900 dark:text-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            ShiftDesk
          </button>

          {/* Zone 2: Desktop Single-Line Text Navigation Links */}
          <nav
            aria-label="Primary workspace navigation"
            className="hidden md:flex items-center gap-6"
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
                  className={`py-1.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                    active
                      ? 'border-blue-600 text-slate-900 dark:text-slate-50'
                      : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Actions (Install PWA, Theme, Sign Out) */}
          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={toggleTheme}
              className="flex h-9 w-9 md:h-10 md:w-10 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex h-9 md:h-10 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 md:px-3 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              aria-label="Sign out"
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Canvas (padding bottom for mobile fixed nav) */}
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 sm:px-6 pt-5 pb-20 md:pb-10">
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
            lobTeammates={lobTeammates}
            onSwitchProfile={isAdmin ? () => setShowProfilePicker(true) : undefined}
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
            quotaMap={quotaMap}
            adminEmails={adminEmails}
            onNotify={notify}
          />
        ) : (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-8 text-center">
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
              Setting up your workspace...
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Waiting for LOB configuration from Firestore.
            </p>
          </div>
        )}
      </main>

      {/* Mobile Fixed Bottom Navigation Bar (h-14 = 56px; combined w/ 48px top bar = 104px <= 15% mobile height) */}
      <nav
        aria-label="Mobile bottom navigation"
        className="no-print md:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-md pb-safe"
      >
        <div
          className={`grid h-14 items-center ${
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
                className={`flex min-h-[48px] flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                  active
                    ? 'text-blue-600 dark:text-blue-400 font-semibold'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Icon className="h-5 w-5" />
                <span className="text-[11px] leading-none">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`no-print fixed top-16 right-4 z-50 flex max-w-sm items-center gap-2.5 rounded-xl border px-4 py-3 text-xs font-medium shadow-lg ${
            toast.tone === 'error'
              ? 'border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950 text-rose-800 dark:text-rose-200'
              : 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950 text-emerald-900 dark:text-emerald-100'
          }`}
        >
          {toast.tone === 'error' ? (
            <XCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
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
