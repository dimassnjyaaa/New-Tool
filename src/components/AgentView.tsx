import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Calendar as CalendarIcon,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ListPlus,
  Lock,
  Send,
  Trash2,
  Unlink,
  UserCheck,
  X,
} from 'lucide-react';
import {
  cancelPendingRequest,
  joinWaitlist,
  leaveWaitlist,
  respondToSwapRequest,
  submitScheduleRequests,
} from '../lib/firestoreService';
import {
  calculateAgentFairness,
  calculateLeaveBalance,
  checkReqOffLimits,
  evaluateDaySlotStatus,
  formatHumanDate,
  getMonthCalendarGrid,
  getTodayISO,
} from '../lib/wfmEngine';
import {
  type AgentProfile,
  type DailyQuota,
  type LobConfig,
  REQUEST_CODE_LABELS,
  REQUEST_CODES,
  type RequestCode,
  type ScheduleRequest,
  type UserAccount,
  VALIDATION_LIMITS,
  type WaitlistEntry,
  type WfmSettings,
} from '../types/wfm';
import { AuditHistoryToggle } from './AuditHistoryToggle';

interface AgentViewProps {
  account: UserAccount;
  agentProfile: AgentProfile;
  lob: LobConfig;
  settings: WfmSettings;
  quotaMap: Record<string, DailyQuota>;
  myRequests: ScheduleRequest[];
  waitlist: WaitlistEntry[];
  lobTeammates: AgentProfile[];
  onSwitchProfile?: () => void;
  onUnlinkProfile?: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

const WEEKDAY_HEADERS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const AgentView: React.FC<AgentViewProps> = ({
  account,
  agentProfile,
  lob,
  settings,
  quotaMap,
  myRequests,
  waitlist,
  lobTeammates,
  onSwitchProfile,
  onUnlinkProfile,
  onNotify,
}) => {
  const todayISO = getTodayISO();
  const initialDate = new Date();
  const [viewYear, setViewYear] = useState(initialDate.getFullYear());
  const [viewMonth, setViewMonth] = useState(initialDate.getMonth());

  const [selectedDates, setSelectedDates] = useState<string[]>([]);
  const [code, setCode] = useState<RequestCode>('REQ OFF');
  const [swapPartnerName, setSwapPartnerName] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [swapBusyId, setSwapBusyId] = useState<string | null>(null);
  const [waitlistCandidateDate, setWaitlistCandidateDate] = useState<string | null>(null);
  const [joiningWaitlist, setJoiningWaitlist] = useState(false);
  const [leavingWaitlistId, setLeavingWaitlistId] = useState<string | null>(null);
  const [historyFilter, setHistoryFilter] = useState<'all' | 'active' | 'approved' | 'rejected'>('all');
  const [formError, setFormError] = useState<string | null>(null);

  const calendarCells = useMemo(
    () => getMonthCalendarGrid(viewYear, viewMonth),
    [viewYear, viewMonth]
  );

  const monthLabel = useMemo(() => {
    return new Date(viewYear, viewMonth, 1).toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
    });
  }, [viewYear, viewMonth]);

  const myActiveRequestByDate = useMemo(() => {
    const map = new Map<string, ScheduleRequest>();
    for (const r of myRequests) {
      if (r.agentId === agentProfile.agentId && r.status !== 'Rejected') {
        map.set(r.date, r);
      }
    }
    return map;
  }, [myRequests, agentProfile.agentId]);

  const myOwnRequests = useMemo(() => {
    return myRequests
      .filter((r) => r.agentId === agentProfile.agentId)
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [myRequests, agentProfile.agentId]);

  // Incoming 2-way Shift Swap requests awaiting this agent's confirmation
  const incomingSwaps = useMemo(() => {
    return myRequests
      .filter(
        (r) =>
          r.code === 'SWAP' &&
          r.status === 'Pending' &&
          r.swapPartnerStatus === 'Pending' &&
          r.agentId !== agentProfile.agentId &&
          (r.swapPartnerUid === account.uid ||
            (Boolean(r.swapPartnerAgentId) && r.swapPartnerAgentId === agentProfile.agentId))
      )
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [myRequests, account.uid, agentProfile.agentId]);

  // Active Waitlist entries for this agent + queue position computation
  const waitingEntriesByLobDate = useMemo(() => {
    const map = new Map<string, WaitlistEntry[]>();
    for (const entry of waitlist) {
      if (entry.status !== 'Waiting') continue;
      const key = `${entry.lobId}_${entry.date}`;
      const list = map.get(key) ?? [];
      list.push(entry);
      map.set(key, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => {
        const aMs = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
        const bMs = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
        return aMs - bMs;
      });
    }
    return map;
  }, [waitlist]);

  const myWaitlistByDate = useMemo(() => {
    const map = new Map<string, { entry: WaitlistEntry; position: number; total: number }>();
    for (const list of waitingEntriesByLobDate.values()) {
      list.forEach((entry, idx) => {
        if (entry.agentId === agentProfile.agentId) {
          map.set(entry.date, { entry, position: idx + 1, total: list.length });
        }
      });
    }
    return map;
  }, [waitingEntriesByLobDate, agentProfile.agentId]);

  const myWaitlistEntries = useMemo(
    () =>
      Array.from(myWaitlistByDate.values()).sort((a, b) =>
        a.entry.date.localeCompare(b.entry.date)
      ),
    [myWaitlistByDate]
  );

  const fairness = useMemo(
    () => calculateAgentFairness(agentProfile.agentId, myOwnRequests, settings, todayISO),
    [agentProfile.agentId, myOwnRequests, settings, todayISO]
  );

  const leaveBalance = useMemo(
    () => calculateLeaveBalance(agentProfile, myOwnRequests, todayISO),
    [agentProfile, myOwnRequests, todayISO]
  );

  const matchedSwapPartner = useMemo(() => {
    const q = swapPartnerName.trim().toLowerCase();
    if (!q) return null;
    return (
      lobTeammates.find(
        (t) =>
          t.agentId !== agentProfile.agentId &&
          (t.agentName.toLowerCase() === q || t.agentId.toLowerCase() === q)
      ) ?? null
    );
  }, [lobTeammates, swapPartnerName, agentProfile.agentId]);

  const pendingCount = useMemo(
    () => myOwnRequests.filter((r) => r.status === 'Pending' || r.status === 'TL Approved').length,
    [myOwnRequests]
  );

  const filteredHistory = useMemo(() => {
    return myOwnRequests.filter((r) => {
      if (historyFilter === 'active') return r.status === 'Pending' || r.status === 'TL Approved';
      if (historyFilter === 'approved') return r.status === 'WFM Approved';
      if (historyFilter === 'rejected') return r.status === 'Rejected';
      return true;
    });
  }, [myOwnRequests, historyFilter]);

  const stepMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  const toggleDateSelection = (dateStr: string) => {
    setFormError(null);
    setWaitlistCandidateDate(null);
    const slot = evaluateDaySlotStatus(dateStr, lob, settings, quotaMap, todayISO);
    const existingActive = myActiveRequestByDate.get(dateStr);

    if (existingActive) {
      setFormError(
        `You already have a ${existingActive.status} ${existingActive.code} request on ${dateStr}.`
      );
      return;
    }

    if (slot.isPastDate) return;
    if (slot.isBlackout) {
      setFormError(`${dateStr} is a WFM blackout date for ${lob.name}.`);
      return;
    }
    if (slot.isPastCutoff) {
      setFormError(
        `${dateStr} is past the submission cutoff (${settings.cutoffDaysBeforeWeekStart} days before roster week start; closed ${slot.cutoffDateISO}).`
      );
      return;
    }
    if (code !== 'SWAP' && slot.remainingSlots <= 0) {
      if (myWaitlistByDate.has(dateStr)) {
        const wl = myWaitlistByDate.get(dateStr)!;
        setFormError(
          `You are already #${wl.position} on the waitlist for ${dateStr}.`
        );
        return;
      }
      setWaitlistCandidateDate(dateStr);
      return;
    }

    setSelectedDates((prev) =>
      prev.includes(dateStr)
        ? prev.filter((d) => d !== dateStr)
        : [...prev, dateStr].sort()
    );
  };

  const handleCodeChange = (nextCode: RequestCode) => {
    setCode(nextCode);
    setFormError(null);
    if (nextCode === 'SWAP') {
      setWaitlistCandidateDate(null);
    } else {
      setSelectedDates((prev) =>
        prev.filter((d) => {
          const s = evaluateDaySlotStatus(d, lob, settings, quotaMap, todayISO);
          return s.remainingSlots > 0 && !s.isBlackout && !s.isPastCutoff && !s.isPastDate;
        })
      );
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (selectedDates.length === 0) {
      setFormError('Tap one or more open dates on the calendar first.');
      return;
    }

    if (code === 'SWAP' && swapPartnerName.trim().length < 2) {
      setFormError('Enter your swap partner name for Shift Swap requests.');
      return;
    }

    if (reason.trim().length > VALIDATION_LIMITS.REASON_MAX) {
      setFormError(`Reason cannot exceed ${VALIDATION_LIMITS.REASON_MAX} characters.`);
      return;
    }

    for (const d of selectedDates) {
      if (myActiveRequestByDate.has(d)) {
        setFormError(`Duplicate date detected: ${d} already has an active request.`);
        return;
      }
      const slot = evaluateDaySlotStatus(d, lob, settings, quotaMap, todayISO);
      if (slot.isBlackout) {
        setFormError(`${d} is a blackout date.`);
        return;
      }
      if (slot.isPastCutoff) {
        setFormError(`${d} is past the submission cutoff.`);
        return;
      }
      if (code !== 'SWAP' && slot.remainingSlots <= 0) {
        setFormError(`${d} reached its daily LOB quota.`);
        return;
      }
    }

    const limitErr = checkReqOffLimits(
      agentProfile.agentId,
      selectedDates,
      code,
      myOwnRequests,
      settings
    );
    if (limitErr) {
      setFormError(limitErr);
      return;
    }

    setSubmitting(true);
    try {
      const result = await submitScheduleRequests({
        uid: account.uid,
        agent: agentProfile,
        lob,
        dates: selectedDates,
        code,
        swapPartnerName: matchedSwapPartner ? matchedSwapPartner.agentName : swapPartnerName,
        swapPartnerAgentId: matchedSwapPartner?.agentId ?? '',
        swapPartnerUid: matchedSwapPartner?.claimedUid ?? '',
        reason,
      });

      if (result.succeededDates.length > 0) {
        onNotify(
          code === 'SWAP' && matchedSwapPartner
            ? `Submitted ${result.succeededDates.length} SWAP request(s) — awaiting ${matchedSwapPartner.agentName}'s confirmation.`
            : `Submitted ${result.succeededDates.length} ${code} request${
                result.succeededDates.length > 1 ? 's' : ''
              } for TL review.`,
          'success'
        );
        setSelectedDates([]);
        setReason('');
        setSwapPartnerName('');
      }

      if (result.failedDates.length > 0) {
        const first = result.failedDates[0];
        setFormError(`${first.date}: ${first.reason}`);
        onNotify(`${result.failedDates.length} date(s) could not be submitted.`, 'error');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Submission failed.';
      setFormError(msg);
      onNotify('Submission failed. Check details below.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async (req: ScheduleRequest) => {
    setCancellingId(req.id);
    try {
      await cancelPendingRequest(req);
      onNotify(`Cancelled ${req.code} for ${req.date} and released slot.`, 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Could not cancel request.',
        'error'
      );
    } finally {
      setCancellingId(null);
    }
  };

  const handleSwapResponse = async (
    req: ScheduleRequest,
    decision: 'Accepted' | 'Declined'
  ) => {
    setSwapBusyId(req.id);
    try {
      await respondToSwapRequest({
        request: req,
        decision,
        responderName: agentProfile.agentName,
      });
      onNotify(
        decision === 'Accepted'
          ? `Confirmed shift swap with ${req.agentName} for ${req.date}.`
          : `Declined shift swap request from ${req.agentName} for ${req.date}.`,
        'success'
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Could not update swap confirmation.',
        'error'
      );
    } finally {
      setSwapBusyId(null);
    }
  };

  const handleJoinWaitlist = async () => {
    if (!waitlistCandidateDate || code === 'SWAP') return;
    setJoiningWaitlist(true);
    setFormError(null);
    try {
      await joinWaitlist({
        uid: account.uid,
        agent: agentProfile,
        lob,
        date: waitlistCandidateDate,
        code,
        reason,
      });
      onNotify(`Joined ${lob.name} waitlist for ${waitlistCandidateDate}.`, 'success');
      setWaitlistCandidateDate(null);
      setReason('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not join waitlist.';
      setFormError(msg);
      onNotify(msg, 'error');
    } finally {
      setJoiningWaitlist(false);
    }
  };

  const handleLeaveWaitlist = async (entry: WaitlistEntry) => {
    setLeavingWaitlistId(entry.id);
    try {
      await leaveWaitlist(entry.id);
      onNotify(`Removed from waitlist for ${entry.date}.`, 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Could not leave waitlist.',
        'error'
      );
    } finally {
      setLeavingWaitlistId(null);
    }
  };

  const statusTextClass = (status: ScheduleRequest['status']) => {
    switch (status) {
      case 'WFM Approved':
        return 'text-emerald-600 dark:text-emerald-400';
      case 'TL Approved':
        return 'text-blue-600 dark:text-blue-400';
      case 'Rejected':
        return 'text-rose-600 dark:text-rose-400';
      default:
        return 'text-amber-600 dark:text-amber-400';
    }
  };

  return (
    <div className="space-y-6 pb-8">
      {/* Agent Profile & Yearly Fairness Summary */}
      <section className="rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#12141C] p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-baseline gap-2.5">
              <h1 className="text-xl sm:text-2xl font-bold tracking-[-0.025em] text-zinc-950 dark:text-zinc-50 truncate">
                {agentProfile.agentName}
              </h1>
              <span className="font-mono text-xs font-medium text-blue-600 dark:text-blue-400 tabular-nums shrink-0">
                {agentProfile.agentId}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              <span>
                LOB <strong className="font-medium text-zinc-800 dark:text-zinc-200">{lob.name}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Shift <strong className="font-medium text-zinc-800 dark:text-zinc-200">{agentProfile.shift || 'AM'}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                TL <strong className="font-medium text-zinc-800 dark:text-zinc-200">{agentProfile.teamLeader}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                Limit {settings.maxReqOffPerWeek}/wk · {settings.maxReqOffPerMonth}/mo
              </span>
            </div>
          </div>

          {(onSwitchProfile || onUnlinkProfile) && (
            <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto shrink-0">
              {onSwitchProfile && (
                <button
                  type="button"
                  onClick={onSwitchProfile}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-zinc-200/80 dark:border-white/[0.1] px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/[0.04] transition-colors whitespace-nowrap cursor-pointer"
                >
                  <UserCheck className="h-3.5 w-3.5" />
                  <span>Switch Profile</span>
                </button>
              )}
              {onUnlinkProfile && (
                <button
                  type="button"
                  disabled={unlinking}
                  onClick={async () => {
                    setUnlinking(true);
                    try {
                      await onUnlinkProfile();
                    } finally {
                      setUnlinking(false);
                    }
                  }}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-zinc-200/80 dark:border-white/[0.1] px-3 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:border-rose-300 dark:hover:border-rose-500/35 hover:text-rose-700 dark:hover:text-rose-300 hover:bg-rose-50/70 dark:hover:bg-rose-500/10 disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Unlink className="h-3.5 w-3.5" />
                  <span>{unlinking ? 'Unlinking…' : 'Unlink Profile'}</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Yearly Fairness & Leave Balance Metric Row */}
        <div className="mt-5 grid grid-cols-2 sm:grid-cols-4 gap-4 sm:gap-0 sm:divide-x sm:divide-zinc-100 dark:sm:divide-white/[0.06] border-t border-zinc-100 dark:border-white/[0.06] pt-4">
          <div className="sm:pr-5">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              REQ OFF Approved ({todayISO.slice(0, 4)})
            </p>
            <p className="mt-1 font-mono text-2xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50 tabular-nums">
              {fairness.yearlyReqOffApproved}
            </p>
          </div>
          <div className="sm:px-5">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Weekend Offs ({todayISO.slice(0, 4)})
            </p>
            <p className="mt-1 font-mono text-2xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50 tabular-nums">
              {fairness.yearlyWeekendApproved}
              {fairness.isFlaggedForWeekendFairness && (
                <span className="ml-2 font-sans text-[11px] font-medium text-amber-600 dark:text-amber-400">
                  Recent limit
                </span>
              )}
            </p>
          </div>
          <div className="sm:px-5">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">In Review</p>
            <p className="mt-1 font-mono text-2xl font-semibold tracking-tight text-blue-600 dark:text-blue-400 tabular-nums">
              {pendingCount}
            </p>
          </div>
          <div className="sm:pl-5">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">Leave Credits</p>
            <p className="mt-1 font-mono text-base sm:text-lg font-semibold tracking-tight text-zinc-950 dark:text-zinc-50 tabular-nums">
              {leaveBalance.alRemaining}/{leaveBalance.alAllowance}{' '}
              <span className="text-xs font-medium text-zinc-400">AL</span>
              <span className="mx-1.5 text-zinc-300 dark:text-zinc-700">·</span>
              {leaveBalance.slRemaining}/{leaveBalance.slAllowance}{' '}
              <span className="text-xs font-medium text-zinc-400">SL</span>
            </p>
          </div>
        </div>
      </section>

      {/* Incoming 2-Way Shift Swap Confirmations */}
      {incomingSwaps.length > 0 && (
        <section className="rounded-2xl border border-blue-200/80 dark:border-blue-500/25 bg-white dark:bg-[#12141C] p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
          <div className="flex items-center gap-2">
            <ArrowLeftRight className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
              Shift Swaps Awaiting Your Confirmation ({incomingSwaps.length})
            </h2>
          </div>
          <div className="mt-3 divide-y divide-zinc-100 dark:divide-white/[0.06]">
            {incomingSwaps.map((req) => {
              const busy = swapBusyId === req.id;
              return (
                <div
                  key={req.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3 first:pt-1 last:pb-0"
                >
                  <div className="min-w-0 text-xs">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-semibold text-zinc-950 dark:text-zinc-100">
                        {req.agentName}
                      </span>
                      <span className="font-mono text-zinc-500">{req.agentId}</span>
                      <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
                      <span className="font-mono font-semibold text-blue-600 dark:text-blue-400 tabular-nums">
                        {req.date}
                      </span>
                      <span className="text-zinc-500 dark:text-zinc-400">
                        ({formatHumanDate(req.date)} · {req.shift || 'AM'})
                      </span>
                    </div>
                    {req.reason && (
                      <p className="mt-1 text-zinc-600 dark:text-zinc-300">{req.reason}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleSwapResponse(req, 'Accepted')}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-zinc-950 dark:bg-white px-3.5 py-1.5 text-xs font-semibold text-white dark:text-zinc-950 hover:opacity-90 disabled:opacity-50 cursor-pointer"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>{busy ? 'Saving…' : 'Confirm Swap'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleSwapResponse(req, 'Declined')}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                      <span>Decline</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Main 2-Column Workspace: Slot Calendar + Request Composer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Interactive Live Slot Calendar */}
        <section className="lg:col-span-7 rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#12141C] p-4 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold tracking-[-0.015em] text-zinc-950 dark:text-zinc-50">
                {lob.name} Slot Calendar
              </h2>
              <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                Tap open dates to select · Live remaining slots
              </p>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => stepMonth(-1)}
                className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/[0.06] hover:text-zinc-950 dark:hover:text-zinc-100 transition-colors cursor-pointer"
                aria-label="Previous month"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="min-w-[122px] text-center text-[13.5px] font-semibold tracking-[-0.01em] text-zinc-950 dark:text-zinc-50 tabular-nums">
                {monthLabel}
              </span>
              <button
                type="button"
                onClick={() => stepMonth(1)}
                className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/[0.06] hover:text-zinc-950 dark:hover:text-zinc-100 transition-colors cursor-pointer"
                aria-label="Next month"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Quiet Typographic Legend */}
          <div className="mt-3.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-zinc-500 dark:text-zinc-400 border-b border-zinc-100 dark:border-white/[0.06] pb-3">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-1.5 w-3 rounded-full bg-emerald-500" />
              Open
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-1.5 w-3 rounded-full bg-amber-500" />
              Almost Full
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-1.5 w-3 rounded-full bg-zinc-300 dark:bg-zinc-700" />
              Locked / Full
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-1.5 w-3 rounded-full bg-zinc-950 dark:bg-white" />
              Selected
            </span>
          </div>

          {/* Weekday Headers */}
          <div className="mt-3 grid grid-cols-7 gap-1.5 text-center">
            {WEEKDAY_HEADERS.map((day, idx) => (
              <div
                key={day}
                className={`py-1 text-[11px] font-medium ${
                  idx >= 5
                    ? 'text-blue-600 dark:text-blue-400'
                    : 'text-zinc-400 dark:text-zinc-500'
                }`}
              >
                {day}
              </div>
            ))}
          </div>

          {/* Refined Calendar Grid */}
          <div className="mt-1 grid grid-cols-7 gap-1.5">
            {calendarCells.map((dateStr, idx) => {
              if (!dateStr) {
                return <div key={`blank-${idx}`} className="min-h-[60px] sm:min-h-[68px]" />;
              }

              const slot = evaluateDaySlotStatus(dateStr, lob, settings, quotaMap, todayISO);
              const isSelected = selectedDates.includes(dateStr);
              const existingReq = myActiveRequestByDate.get(dateStr);
              const myWaitlist = myWaitlistByDate.get(dateStr);
              const isWaitlistCandidate = waitlistCandidateDate === dateStr;
              const dayNum = Number(dateStr.slice(8, 10));
              const isToday = dateStr === todayISO;

              const canTapForSwap =
                code === 'SWAP' && !slot.isPastDate && !slot.isBlackout && !slot.isPastCutoff && !existingReq;
              const canTapForWaitlist =
                code !== 'SWAP' && slot.lockReason === 'Full' && !existingReq && !myWaitlist;
              const isDisabled =
                Boolean(existingReq) ||
                slot.isPastDate ||
                slot.isBlackout ||
                slot.isPastCutoff ||
                (slot.state === 'locked' && !canTapForSwap && !canTapForWaitlist);

              const fillPct =
                slot.maxSlots > 0
                  ? Math.max(0, Math.min(100, Math.round((slot.remainingSlots / slot.maxSlots) * 100)))
                  : 0;

              let cellStyle =
                'border-zinc-200/75 dark:border-white/[0.07] bg-white dark:bg-[#171A24] text-zinc-900 dark:text-zinc-100 hover:border-zinc-400 dark:hover:border-white/25';

              if (isSelected) {
                cellStyle =
                  'border-zinc-950 bg-zinc-950 text-white dark:border-white dark:bg-white dark:text-zinc-950 shadow-sm';
              } else if (isWaitlistCandidate) {
                cellStyle =
                  'border-blue-500 bg-blue-50/70 dark:bg-blue-500/15 text-blue-950 dark:text-blue-100';
              } else if (existingReq) {
                cellStyle =
                  'border-blue-200 dark:border-blue-500/30 bg-blue-50/70 dark:bg-blue-500/10 text-blue-900 dark:text-blue-200';
              } else if (myWaitlist) {
                cellStyle =
                  'border-amber-300 dark:border-amber-500/35 bg-amber-50/60 dark:bg-amber-500/10 text-amber-900 dark:text-amber-200';
              } else if (slot.state === 'locked') {
                cellStyle =
                  'border-transparent bg-zinc-100/70 dark:bg-white/[0.025] text-zinc-400 dark:text-zinc-600 hover:border-zinc-300 dark:hover:border-white/15';
              } else if (slot.state === 'low') {
                cellStyle =
                  'border-amber-200/90 dark:border-amber-500/25 bg-amber-50/40 dark:bg-amber-500/[0.06] text-zinc-900 dark:text-zinc-100 hover:border-amber-400';
              }

              return (
                <button
                  key={dateStr}
                  type="button"
                  onClick={() => toggleDateSelection(dateStr)}
                  disabled={slot.isPastDate}
                  aria-label={`${dateStr}, ${
                    existingReq
                      ? `Already requested ${existingReq.code}`
                      : myWaitlist
                      ? `Waitlist position ${myWaitlist.position}`
                      : slot.state === 'locked'
                      ? `Locked: ${slot.lockReason}`
                      : `${slot.remainingSlots} of ${slot.maxSlots} slots left`
                  }`}
                  className={`relative flex min-h-[60px] sm:min-h-[68px] flex-col items-start justify-between overflow-hidden rounded-xl border p-1.5 sm:p-2 text-left transition-all duration-150 ${cellStyle} ${
                    isDisabled && !canTapForSwap && !canTapForWaitlist
                      ? 'cursor-not-allowed'
                      : 'cursor-pointer active:scale-[0.97]'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-1">
                    <span
                      className={`font-mono text-xs sm:text-[13px] font-semibold tabular-nums ${
                        isToday && !isSelected
                          ? 'text-blue-600 dark:text-blue-400 underline decoration-blue-600/60 decoration-2 underline-offset-2'
                          : ''
                      }`}
                    >
                      {dayNum}
                    </span>
                    {slot.state === 'locked' && !existingReq && !isSelected && !myWaitlist && (
                      <Lock className="h-2.5 w-2.5 shrink-0 opacity-60" />
                    )}
                  </div>

                  <div className="w-full space-y-1">
                    <div
                      className={`w-full truncate font-mono text-[10px] sm:text-[11px] font-medium tabular-nums leading-tight ${
                        isSelected
                          ? 'opacity-90'
                          : existingReq
                          ? 'font-semibold text-blue-700 dark:text-blue-300'
                          : myWaitlist
                          ? 'font-semibold text-amber-700 dark:text-amber-300'
                          : slot.state === 'locked'
                          ? 'text-zinc-400 dark:text-zinc-600'
                          : slot.state === 'low'
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {isSelected ? (
                        <span>Picked</span>
                      ) : existingReq ? (
                        <span>{existingReq.code}</span>
                      ) : myWaitlist ? (
                        <span>WL #{myWaitlist.position}</span>
                      ) : slot.state === 'locked' ? (
                        <span>{slot.lockReason}</span>
                      ) : (
                        <span>
                          {slot.remainingSlots}/{slot.maxSlots}
                        </span>
                      )}
                    </div>

                    {/* Subtle 2px slot capacity indicator bar on open/low cells */}
                    {!isSelected && !existingReq && !myWaitlist && slot.state !== 'locked' && (
                      <div className="h-[2.5px] w-full rounded-full bg-zinc-100 dark:bg-white/[0.06] overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            slot.state === 'low' ? 'bg-amber-500' : 'bg-emerald-500'
                          }`}
                          style={{ width: `${fillPct}%` }}
                        />
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Request Composer Form */}
        <section className="lg:col-span-5 rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#12141C] p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold tracking-[-0.015em] text-zinc-950 dark:text-zinc-50">
              Submit Request
            </h2>
            {selectedDates.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedDates([])}
                className="text-xs font-medium text-zinc-500 hover:text-zinc-950 dark:hover:text-zinc-100 transition-colors cursor-pointer"
              >
                Clear ({selectedDates.length})
              </button>
            )}
          </div>

          <form onSubmit={handleSubmit} className="mt-4 space-y-4">
            {/* Selected Dates */}
            <div>
              <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Selected Date(s)
              </label>
              {selectedDates.length === 0 ? (
                <div className="mt-1.5 flex items-center gap-2.5 rounded-xl bg-zinc-50 dark:bg-white/[0.03] px-3.5 py-3 text-xs text-zinc-500 dark:text-zinc-400">
                  <CalendarIcon className="h-4 w-4 shrink-0 text-zinc-400" />
                  <span>Tap open dates on the calendar to begin.</span>
                </div>
              ) : (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {selectedDates.map((d) => (
                    <span
                      key={d}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-100 dark:bg-white/[0.07] px-2.5 py-1.5 font-mono text-xs font-medium text-zinc-900 dark:text-zinc-100 tabular-nums"
                    >
                      <span>{d}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedDates((prev) => prev.filter((item) => item !== d))
                        }
                        className="rounded p-0.5 text-zinc-500 hover:text-zinc-950 dark:hover:text-white cursor-pointer"
                        aria-label={`Remove ${d}`}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Request Code Segmented Selector */}
            <div>
              <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Request Code
              </label>
              <div className="mt-1.5 grid grid-cols-5 gap-1 rounded-xl bg-zinc-100 dark:bg-white/[0.05] p-1">
                {REQUEST_CODES.map((rc) => {
                  const active = code === rc;
                  return (
                    <button
                      key={rc}
                      type="button"
                      onClick={() => handleCodeChange(rc)}
                      className={`min-h-[40px] rounded-lg px-1 py-2 font-mono text-[11px] font-semibold transition-all duration-150 whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950 shadow-xs'
                          : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
                      }`}
                    >
                      {rc}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-xs text-zinc-500 dark:text-zinc-400">
                <span className="font-medium text-zinc-700 dark:text-zinc-300">{REQUEST_CODE_LABELS[code]}</span>
                {code === 'SWAP'
                  ? ' · Headcount-neutral; does not use an off slot.'
                  : code === 'AL'
                  ? ` · ${leaveBalance.alRemaining} of ${leaveBalance.alAllowance} AL day(s) remaining.`
                  : code === 'SL'
                  ? ` · ${leaveBalance.slRemaining} of ${leaveBalance.slAllowance} SL day(s) remaining.`
                  : ' · Reserves 1 slot from your LOB daily quota.'}
              </p>
            </div>

            {/* Full Date Waitlist Prompt */}
            {waitlistCandidateDate && code !== 'SWAP' && (
              <div className="rounded-xl bg-amber-50/90 dark:bg-amber-500/[0.09] p-3.5 text-xs space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="text-amber-950 dark:text-amber-100">
                    <p className="font-semibold">
                      {waitlistCandidateDate} is full — join standby waitlist?
                    </p>
                    <p className="mt-0.5 text-[11px] opacity-80">
                      {(waitingEntriesByLobDate.get(`${lob.id}_${waitlistCandidateDate}`)?.length ?? 0)} agent(s) waiting · WFM can promote you if a slot opens.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setWaitlistCandidateDate(null)}
                    className="text-amber-800 dark:text-amber-200 hover:opacity-70 cursor-pointer"
                    aria-label="Close waitlist prompt"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <button
                  type="button"
                  disabled={joiningWaitlist}
                  onClick={handleJoinWaitlist}
                  className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl bg-zinc-950 dark:bg-white px-3.5 py-2 text-xs font-semibold text-white dark:text-zinc-950 hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  <ListPlus className="h-3.5 w-3.5" />
                  <span>
                    {joiningWaitlist
                      ? 'Joining Waitlist…'
                      : `Join Waitlist for ${waitlistCandidateDate} (${code})`}
                  </span>
                </button>
              </div>
            )}

            {/* Swap Partner Input */}
            {code === 'SWAP' && (
              <div>
                <label
                  htmlFor="swap-partner-input"
                  className="block text-xs font-medium text-zinc-600 dark:text-zinc-400"
                >
                  Swap Partner Name <span className="text-rose-500">*</span>
                </label>
                <input
                  id="swap-partner-input"
                  type="text"
                  list="lob-teammates-list"
                  required
                  maxLength={VALIDATION_LIMITS.NAME_MAX}
                  value={swapPartnerName}
                  onChange={(e) => setSwapPartnerName(e.target.value)}
                  placeholder="Type or pick a teammate in your LOB…"
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-white/[0.03] px-3.5 text-sm text-zinc-950 dark:text-zinc-100 placeholder:text-zinc-400 focus:border-zinc-400 dark:focus:border-white/25 focus:bg-white dark:focus:bg-[#171A24] focus:outline-none transition-colors"
                />
                <datalist id="lob-teammates-list">
                  {lobTeammates
                    .filter((t) => t.agentId !== agentProfile.agentId && t.active)
                    .map((t) => (
                      <option key={t.agentId} value={t.agentName}>
                        {t.agentId} ({t.shift || 'AM'}) — {t.teamLeader}
                      </option>
                    ))}
                </datalist>
                {matchedSwapPartner && (
                  <p className="mt-1.5 text-[11px] text-blue-600 dark:text-blue-400">
                    Matched {matchedSwapPartner.agentName} ({matchedSwapPartner.agentId} · {matchedSwapPartner.shift || 'AM'}) — 2-way confirmation will be requested.
                  </p>
                )}
              </div>
            )}

            {/* Short Reason */}
            <div>
              <div className="flex items-center justify-between">
                <label
                  htmlFor="request-reason"
                  className="block text-xs font-medium text-zinc-600 dark:text-zinc-400"
                >
                  Short Reason (optional)
                </label>
                <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
                  {reason.length}/{VALIDATION_LIMITS.REASON_MAX}
                </span>
              </div>
              <textarea
                id="request-reason"
                rows={3}
                maxLength={VALIDATION_LIMITS.REASON_MAX}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Brief note for your Team Leader & WFM…"
                className="mt-1.5 w-full rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-white/[0.03] px-3.5 py-2.5 text-sm text-zinc-950 dark:text-zinc-100 placeholder:text-zinc-400 focus:border-zinc-400 dark:focus:border-white/25 focus:bg-white dark:focus:bg-[#171A24] focus:outline-none resize-none transition-colors"
              />
            </div>

            {formError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl bg-rose-50 dark:bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || selectedDates.length === 0}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-zinc-950 dark:bg-white px-4 py-3 text-sm font-semibold text-white dark:text-zinc-950 hover:bg-zinc-800 dark:hover:bg-zinc-200 active:scale-[0.99] disabled:opacity-40 transition-all duration-150 cursor-pointer"
            >
              <Send className="h-4 w-4 shrink-0" />
              <span>
                {submitting
                  ? 'Submitting…'
                  : selectedDates.length > 0
                  ? `Submit ${selectedDates.length} ${code} Request${selectedDates.length > 1 ? 's' : ''}`
                  : 'Select Date(s) to Submit'}
              </span>
            </button>
          </form>
        </section>
      </div>

      {/* Active Waitlist Entries */}
      {myWaitlistEntries.length > 0 && (
        <section className="rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#12141C] p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold tracking-[-0.015em] text-zinc-950 dark:text-zinc-50">
                My Standby Waitlist
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Timestamped queue for full dates · WFM promotes in order when slots open.
              </p>
            </div>
          </div>
          <div className="mt-3 divide-y divide-zinc-100 dark:divide-white/[0.06]">
            {myWaitlistEntries.map(({ entry, position, total }) => (
              <div
                key={entry.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 py-3.5"
              >
                <div className="min-w-0 text-xs">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <span className="font-mono text-sm font-semibold text-zinc-950 dark:text-zinc-50 tabular-nums">
                      {entry.date}
                    </span>
                    <span className="text-zinc-500 dark:text-zinc-400">
                      {formatHumanDate(entry.date)}
                    </span>
                    <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
                    <span className="font-mono font-semibold text-zinc-800 dark:text-zinc-200">
                      {entry.code}
                    </span>
                    <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
                    <span className="font-mono font-semibold text-amber-600 dark:text-amber-400 tabular-nums">
                      #{position} of {total} in queue
                    </span>
                  </div>
                  {entry.reason && (
                    <p className="mt-1 text-zinc-600 dark:text-zinc-300">{entry.reason}</p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={leavingWaitlistId === entry.id}
                  onClick={() => handleLeaveWaitlist(entry)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 self-start sm:self-auto rounded-lg px-3 py-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 disabled:opacity-50 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{leavingWaitlistId === entry.id ? 'Leaving…' : 'Leave Waitlist'}</span>
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Personal Request History */}
      <section className="rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#12141C] p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold tracking-[-0.015em] text-zinc-950 dark:text-zinc-50">
              My Requests
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
              {myOwnRequests.length} total request{myOwnRequests.length === 1 ? '' : 's'}
            </p>
          </div>

          <div className="flex items-center gap-1 rounded-xl bg-zinc-100 dark:bg-white/[0.05] p-1 self-start sm:self-auto">
            {(
              [
                ['all', 'All'],
                ['active', 'In Review'],
                ['approved', 'Approved'],
                ['rejected', 'Rejected'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setHistoryFilter(key)}
                className={`min-h-[34px] rounded-lg px-3 py-1.5 text-xs font-medium transition-all duration-150 whitespace-nowrap cursor-pointer ${
                  historyFilter === key
                    ? 'bg-white dark:bg-[#1E212E] text-zinc-950 dark:text-zinc-50 shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                    : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {filteredHistory.length === 0 ? (
          <div className="mt-5 rounded-xl bg-zinc-50 dark:bg-white/[0.025] py-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
            No requests in this view yet. Tap an open date above to submit one.
          </div>
        ) : (
          <div className="mt-4 divide-y divide-zinc-100 dark:divide-white/[0.06]">
            {filteredHistory.map((req) => (
              <div
                key={req.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-4"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <span className="font-mono text-sm font-semibold text-zinc-950 dark:text-zinc-50 tabular-nums">
                      {req.date}
                    </span>
                    <span className="text-xs text-zinc-500 dark:text-zinc-400">
                      {formatHumanDate(req.date)}
                    </span>
                    <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
                    <span className="font-mono text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                      {req.code}
                    </span>
                    <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
                    <span className={`inline-flex items-center gap-1 text-xs font-semibold ${statusTextClass(req.status)}`}>
                      {req.status === 'WFM Approved' ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : (
                        <Clock className="h-3.5 w-3.5" />
                      )}
                      {req.status}
                    </span>
                  </div>

                  {(req.swapPartnerName || req.reason) && (
                    <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-300">
                      {req.swapPartnerName ? `Swap partner: ${req.swapPartnerName}` : ''}
                      {req.code === 'SWAP' &&
                        req.swapPartnerStatus &&
                        req.swapPartnerStatus !== 'N/A' && (
                          <span
                            className={`ml-1.5 font-medium ${
                              req.swapPartnerStatus === 'Accepted'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : req.swapPartnerStatus === 'Declined'
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            ({req.swapPartnerStatus === 'Pending'
                              ? 'Awaiting Partner'
                              : `Partner ${req.swapPartnerStatus}`})
                          </span>
                        )}
                      {req.swapPartnerName && req.reason ? ' — ' : ''}
                      {req.reason}
                    </p>
                  )}

                  {(req.tlNote || req.wfmNote) && (
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                      {req.tlNote && <span>TL note: {req.tlNote}</span>}
                      {req.wfmNote && <span>WFM note: {req.wfmNote}</span>}
                    </div>
                  )}

                  <AuditHistoryToggle entries={req.auditLog} />
                </div>

                {req.status === 'Pending' && (
                  <button
                    type="button"
                    disabled={cancellingId === req.id}
                    onClick={() => handleCancel(req)}
                    className="inline-flex min-h-[38px] items-center justify-center gap-1.5 self-start sm:self-auto rounded-lg px-3 py-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>{cancellingId === req.id ? 'Cancelling…' : 'Cancel'}</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
