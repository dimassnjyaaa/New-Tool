import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Lock,
  Send,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { cancelPendingRequest, submitScheduleRequests } from '../lib/firestoreService';
import {
  calculateAgentFairness,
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
  type WfmSettings,
} from '../types/wfm';

interface AgentViewProps {
  account: UserAccount;
  agentProfile: AgentProfile;
  lob: LobConfig;
  settings: WfmSettings;
  quotaMap: Record<string, DailyQuota>;
  myRequests: ScheduleRequest[];
  lobTeammates: AgentProfile[];
  onSwitchProfile?: () => void;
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
  lobTeammates,
  onSwitchProfile,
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
  const [cancellingId, setCancellingId] = useState<string | null>(null);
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

  // Active requests map by date for duplicate check and calendar badges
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

  const fairness = useMemo(
    () => calculateAgentFairness(agentProfile.agentId, myOwnRequests, settings, todayISO),
    [agentProfile.agentId, myOwnRequests, settings, todayISO]
  );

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
      setFormError(`No remaining off-request slots on ${dateStr} (${slot.usedSlots}/${slot.maxSlots}). Shift Swap may still be selected.`);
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
    // If switching from SWAP to a slot-consuming code, drop any full dates
    if (nextCode !== 'SWAP') {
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

    // Check duplicate dates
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

    // Check weekly & monthly REQ OFF caps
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
        swapPartnerName,
        reason,
      });

      if (result.succeededDates.length > 0) {
        onNotify(
          `Submitted ${result.succeededDates.length} ${code} request${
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

  const statusTextClass = (status: ScheduleRequest['status']) => {
    switch (status) {
      case 'WFM Approved':
        return 'text-emerald-700 dark:text-emerald-400';
      case 'TL Approved':
        return 'text-blue-700 dark:text-blue-400';
      case 'Rejected':
        return 'text-rose-700 dark:text-rose-400';
      default:
        return 'text-amber-700 dark:text-amber-400';
    }
  };

  return (
    <div className="space-y-6 pb-8">
      {/* Agent Profile & Yearly Fairness Summary Strip */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100 truncate">
                {agentProfile.agentName}
              </h1>
              <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400 tabular-nums shrink-0">
                {agentProfile.agentId}
              </span>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
              <span>LOB: <strong className="font-medium text-slate-700 dark:text-slate-200">{lob.name}</strong></span>
              <span aria-hidden="true">·</span>
              <span>TL: <strong className="font-medium text-slate-700 dark:text-slate-200">{agentProfile.teamLeader}</strong></span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">Cutoff: {settings.cutoffDaysBeforeWeekStart}d before week</span>
            </div>
          </div>
          {onSwitchProfile && (
            <button
              type="button"
              onClick={onSwitchProfile}
              className="inline-flex min-h-[40px] items-center gap-1.5 self-start sm:self-auto rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <UserCheck className="h-3.5 w-3.5" />
              <span>Switch Profile</span>
            </button>
          )}
        </div>

        {/* Yearly Fairness Counter Row */}
        <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3 border-t border-slate-100 dark:border-slate-800 pt-4">
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">REQ OFF Approved ({todayISO.slice(0, 4)})</p>
            <p className="mt-1 font-mono text-xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              {fairness.yearlyReqOffApproved}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Weekend Offs ({todayISO.slice(0, 4)})</p>
            <p className="mt-1 font-mono text-xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              {fairness.yearlyWeekendApproved}
              {fairness.isFlaggedForWeekendFairness && (
                <span className="ml-2 font-sans text-[11px] font-medium text-amber-600 dark:text-amber-400">
                  Recent limit
                </span>
              )}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Active / In Review</p>
            <p className="mt-1 font-mono text-xl font-semibold text-blue-600 dark:text-blue-400 tabular-nums">
              {pendingCount}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">REQ OFF Allowance</p>
            <p className="mt-1 font-mono text-xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              {settings.maxReqOffPerWeek}/wk · {settings.maxReqOffPerMonth}/mo
            </p>
          </div>
        </div>
      </section>

      {/* Main 2-Column Interactive Workspace: Calendar (left) + Submit Form (right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Interactive Live Slot Calendar */}
        <section className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {lob.name} Slot Calendar
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Tap open dates to select · Live remaining off-request slots
              </p>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => stepMonth(-1)}
                className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                aria-label="Previous month"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="min-w-[126px] text-center text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {monthLabel}
              </span>
              <button
                type="button"
                onClick={() => stepMonth(1)}
                className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                aria-label="Next month"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Legend (color + explicit text, zero pills) */}
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800 pb-3">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-emerald-500" />
              Open
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-amber-500" />
              Almost Full
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-slate-400 dark:bg-slate-600" />
              Locked / Cutoff / Full
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-blue-600" />
              Selected
            </span>
          </div>

          {/* Weekday Headers */}
          <div className="mt-3 grid grid-cols-7 gap-1.5 text-center">
            {WEEKDAY_HEADERS.map((day, idx) => (
              <div
                key={day}
                className={`py-1 text-[11px] font-semibold ${
                  idx >= 5
                    ? 'text-blue-600 dark:text-blue-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {day}
              </div>
            ))}
          </div>

          {/* Calendar Grid */}
          <div className="mt-1 grid grid-cols-7 gap-1.5">
            {calendarCells.map((dateStr, idx) => {
              if (!dateStr) {
                return <div key={`blank-${idx}`} className="min-h-[60px] sm:min-h-[68px]" />;
              }

              const slot = evaluateDaySlotStatus(dateStr, lob, settings, quotaMap, todayISO);
              const isSelected = selectedDates.includes(dateStr);
              const existingReq = myActiveRequestByDate.get(dateStr);
              const dayNum = Number(dateStr.slice(8, 10));
              const isToday = dateStr === todayISO;

              const canTapForSwap =
                code === 'SWAP' && !slot.isPastDate && !slot.isBlackout && !slot.isPastCutoff && !existingReq;
              const isDisabled =
                Boolean(existingReq) ||
                slot.isPastDate ||
                slot.isBlackout ||
                slot.isPastCutoff ||
                (slot.state === 'locked' && !canTapForSwap);

              let cellStyle =
                'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 hover:border-blue-400';

              if (isSelected) {
                cellStyle =
                  'border-blue-600 bg-blue-600 text-white ring-2 ring-blue-600/25';
              } else if (existingReq) {
                cellStyle =
                  'border-blue-200 dark:border-blue-900 bg-blue-50/70 dark:bg-blue-950/40 text-blue-900 dark:text-blue-100';
              } else if (slot.state === 'locked') {
                cellStyle =
                  'border-slate-200/80 dark:border-slate-800/80 bg-slate-100/90 dark:bg-slate-900/90 text-slate-400 dark:text-slate-500';
              } else if (slot.state === 'low') {
                cellStyle =
                  'border-amber-300 dark:border-amber-800/80 bg-amber-50/80 dark:bg-amber-950/30 text-amber-950 dark:text-amber-100 hover:border-amber-500';
              } else {
                cellStyle =
                  'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/60 dark:bg-emerald-950/25 text-emerald-950 dark:text-emerald-100 hover:border-emerald-500';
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
                      : slot.state === 'locked'
                      ? `Locked: ${slot.lockReason}`
                      : `${slot.remainingSlots} of ${slot.maxSlots} slots left`
                  }`}
                  className={`relative flex min-h-[60px] sm:min-h-[68px] flex-col items-start justify-between rounded-xl border p-1.5 sm:p-2 text-left transition-all ${cellStyle} ${
                    isDisabled && !canTapForSwap ? 'cursor-not-allowed' : 'cursor-pointer active:scale-[0.98]'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-1">
                    <span
                      className={`font-mono text-xs sm:text-sm font-semibold tabular-nums ${
                        isToday && !isSelected
                          ? 'underline decoration-blue-600 decoration-2 underline-offset-2'
                          : ''
                      }`}
                    >
                      {dayNum}
                    </span>
                    {slot.state === 'locked' && !existingReq && !isSelected && (
                      <Lock className="h-3 w-3 shrink-0 opacity-70" />
                    )}
                  </div>

                  <div className="w-full truncate font-mono text-[10px] sm:text-[11px] font-medium tabular-nums leading-tight">
                    {isSelected ? (
                      <span>Picked</span>
                    ) : existingReq ? (
                      <span className="font-semibold">{existingReq.code}</span>
                    ) : slot.state === 'locked' ? (
                      <span>{slot.lockReason}</span>
                    ) : (
                      <span>
                        {slot.remainingSlots}/{slot.maxSlots}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Request Composer Form */}
        <section className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Submit Request
            </h2>
            {selectedDates.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedDates([])}
                className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                Clear ({selectedDates.length})
              </button>
            )}
          </div>

          <form onSubmit={handleSubmit} className="mt-4 space-y-4">
            {/* Selected Dates */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Selected Date(s)
              </label>
              {selectedDates.length === 0 ? (
                <div className="mt-1.5 flex items-center gap-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-3.5 py-3 text-xs text-slate-500 dark:text-slate-400">
                  <CalendarIcon className="h-4 w-4 shrink-0" />
                  <span>Tap open green or amber days on the calendar.</span>
                </div>
              ) : (
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {selectedDates.map((d) => (
                    <span
                      key={d}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 px-2.5 py-1.5 font-mono text-xs font-medium text-blue-800 dark:text-blue-200 tabular-nums"
                    >
                      <span>{d}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedDates((prev) => prev.filter((item) => item !== d))
                        }
                        className="rounded p-0.5 hover:bg-blue-200/60 dark:hover:bg-blue-800/60 cursor-pointer"
                        aria-label={`Remove ${d}`}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Request Code Selector */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Request Code
              </label>
              <div className="mt-1.5 grid grid-cols-5 gap-1.5">
                {REQUEST_CODES.map((rc) => {
                  const active = code === rc;
                  return (
                    <button
                      key={rc}
                      type="button"
                      onClick={() => handleCodeChange(rc)}
                      className={`min-h-[44px] rounded-xl border px-1.5 py-2 font-mono text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {rc}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                {REQUEST_CODE_LABELS[code]}
                {code === 'SWAP'
                  ? ' — Headcount-neutral; does not deduct an off slot.'
                  : ' — Reserves 1 slot from your LOB daily quota.'}
              </p>
            </div>

            {/* Optional / Required Swap Partner */}
            {code === 'SWAP' && (
              <div>
                <label
                  htmlFor="swap-partner-input"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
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
                  placeholder="Type or pick a teammate in your LOB..."
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
                />
                <datalist id="lob-teammates-list">
                  {lobTeammates
                    .filter((t) => t.agentId !== agentProfile.agentId && t.active)
                    .map((t) => (
                      <option key={t.agentId} value={t.agentName}>
                        {t.agentId} — {t.teamLeader}
                      </option>
                    ))}
                </datalist>
              </div>
            )}

            {/* Short Reason */}
            <div>
              <div className="flex items-center justify-between">
                <label
                  htmlFor="request-reason"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Short Reason (optional)
                </label>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  {reason.length}/{VALIDATION_LIMITS.REASON_MAX}
                </span>
              </div>
              <textarea
                id="request-reason"
                rows={3}
                maxLength={VALIDATION_LIMITS.REASON_MAX}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Brief note for your Team Leader & WFM..."
                className="mt-1.5 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none resize-none"
              />
            </div>

            {formError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/50 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || selectedDates.length === 0}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Send className="h-4 w-4 shrink-0" />
              <span>
                {submitting
                  ? 'Submitting...'
                  : selectedDates.length > 0
                  ? `Submit ${selectedDates.length} ${code} Request${selectedDates.length > 1 ? 's' : ''}`
                  : 'Select Date(s) to Submit'}
              </span>
            </button>
          </form>
        </section>
      </div>

      {/* Personal Request History & Status Tracker */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              My Request History
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {myOwnRequests.length} total request{myOwnRequests.length === 1 ? '' : 's'}
            </p>
          </div>

          <div className="flex items-center gap-1 rounded-xl bg-slate-100 dark:bg-slate-900 p-1 self-start sm:self-auto">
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
                className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  historyFilter === key
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {filteredHistory.length === 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No requests in this view yet. Tap a date on the calendar above to submit one.
          </div>
        ) : (
          <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
            {filteredHistory.map((req) => (
              <div
                key={req.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3.5"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <span className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {req.date}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {formatHumanDate(req.date)}
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="font-mono text-xs font-semibold text-slate-800 dark:text-slate-200">
                      {req.code}
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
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
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                      {req.swapPartnerName ? `Swap partner: ${req.swapPartnerName}` : ''}
                      {req.swapPartnerName && req.reason ? ' — ' : ''}
                      {req.reason}
                    </p>
                  )}

                  {(req.tlNote || req.wfmNote) && (
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {req.tlNote && <span>TL note: {req.tlNote}</span>}
                      {req.wfmNote && <span>WFM note: {req.wfmNote}</span>}
                    </div>
                  )}
                </div>

                {req.status === 'Pending' && (
                  <button
                    type="button"
                    disabled={cancellingId === req.id}
                    onClick={() => handleCancel(req)}
                    className="inline-flex min-h-[40px] items-center justify-center gap-1.5 self-start sm:self-auto rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>{cancellingId === req.id ? 'Cancelling...' : 'Cancel'}</span>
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
