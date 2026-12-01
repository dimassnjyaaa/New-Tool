import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckSquare,
  Search,
  Square,
  Users,
  X,
} from 'lucide-react';
import { bulkReviewRequestsAsTL, reviewRequestAsTL } from '../lib/firestoreService';
import {
  calculateDailyCap,
  formatHumanDate,
  getShiftOffBreakdown,
} from '../lib/wfmEngine';
import {
  type AgentProfile,
  type DailyQuota,
  type LobConfig,
  type ScheduleRequest,
  type ShiftWindow,
  type UserAccount,
  VALIDATION_LIMITS,
} from '../types/wfm';
import { AuditHistoryToggle } from './AuditHistoryToggle';

interface TeamLeaderViewProps {
  account: UserAccount;
  isAdmin: boolean;
  agents: AgentProfile[];
  lobs: LobConfig[];
  quotaMap: Record<string, DailyQuota>;
  requests: ScheduleRequest[];
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export const TeamLeaderView: React.FC<TeamLeaderViewProps> = ({
  account,
  isAdmin,
  agents,
  lobs,
  quotaMap,
  requests,
  onNotify,
}) => {
  const tlNames = useMemo(() => {
    const set = new Set<string>();
    agents.forEach((a) => {
      if (a.teamLeader) set.add(a.teamLeader);
    });
    requests.forEach((r) => {
      if (r.teamLeader) set.add(r.teamLeader);
    });
    return Array.from(set).sort();
  }, [agents, requests]);

  const [selectedTlName, setSelectedTlName] = useState<string>(() => {
    if (!isAdmin) return account.agentName || account.displayName;
    return tlNames[0] || '';
  });

  const [statusTab, setStatusTab] = useState<'pending' | 'reviewed' | 'all'>('pending');
  const [search, setSearch] = useState('');
  const [notesByReqId, setNotesByReqId] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkNote, setBulkNote] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);

  const lobById = useMemo(() => new Map(lobs.map((l) => [l.id, l])), [lobs]);

  const teamRequests = useMemo(() => {
    if (isAdmin) {
      if (!selectedTlName) return requests;
      return requests.filter(
        (r) => r.teamLeader.toLowerCase() === selectedTlName.toLowerCase()
      );
    }
    return requests.filter(
      (r) =>
        r.teamLeaderUid === account.uid ||
        (account.agentName &&
          r.teamLeader.toLowerCase() === account.agentName.toLowerCase())
    );
  }, [requests, isAdmin, selectedTlName, account.uid, account.agentName]);

  const teamMemberCount = useMemo(() => {
    const activeTl = isAdmin ? selectedTlName : account.agentName || account.displayName;
    if (!activeTl) return agents.filter((a) => a.active).length;
    return agents.filter(
      (a) =>
        a.active &&
        (a.teamLeaderUid === account.uid ||
          a.teamLeader.toLowerCase() === activeTl.toLowerCase())
    ).length;
  }, [agents, isAdmin, selectedTlName, account.uid, account.agentName, account.displayName]);

  const filteredRequests = useMemo(() => {
    const q = search.trim().toLowerCase();
    return teamRequests
      .filter((r) => {
        if (statusTab === 'pending') return r.status === 'Pending';
        if (statusTab === 'reviewed') return r.status !== 'Pending';
        return true;
      })
      .filter((r) => {
        if (!q) return true;
        return (
          r.agentName.toLowerCase().includes(q) ||
          r.agentId.toLowerCase().includes(q) ||
          r.date.includes(q) ||
          r.code.toLowerCase().includes(q) ||
          (r.shift ?? 'AM').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [teamRequests, statusTab, search]);

  const selectablePending = useMemo(
    () => filteredRequests.filter((r) => r.status === 'Pending'),
    [filteredRequests]
  );

  const pendingCount = useMemo(
    () => teamRequests.filter((r) => r.status === 'Pending').length,
    [teamRequests]
  );

  const getTeammateOffsForDate = (req: ScheduleRequest) => {
    return teamRequests.filter(
      (other) =>
        other.id !== req.id &&
        other.date === req.date &&
        other.status !== 'Rejected' &&
        other.code !== 'SWAP'
    );
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAll = () => {
    if (selectedIds.length === selectablePending.length && selectablePending.length > 0) {
      setSelectedIds([]);
    } else {
      setSelectedIds(selectablePending.map((r) => r.id));
    }
  };

  const handleDecision = async (
    req: ScheduleRequest,
    decision: 'TL Approved' | 'Rejected'
  ) => {
    setBusyId(req.id);
    try {
      await reviewRequestAsTL({
        request: req,
        decision,
        note: notesByReqId[req.id] ?? '',
        reviewerName: account.agentName || account.displayName || 'Team Leader',
      });
      onNotify(
        decision === 'TL Approved'
          ? `Approved ${req.agentName} (${req.date}) — forwarded to WFM.`
          : `Rejected ${req.agentName} (${req.date}) and released slot.`,
        'success'
      );
      setSelectedIds((prev) => prev.filter((id) => id !== req.id));
      setNotesByReqId((prev) => {
        const next = { ...prev };
        delete next[req.id];
        return next;
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Action failed.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleBulkDecision = async (decision: 'TL Approved' | 'Rejected') => {
    const targets = selectablePending.filter((r) => selectedIds.includes(r.id));
    if (targets.length === 0) return;
    setBulkBusy(true);
    try {
      const res = await bulkReviewRequestsAsTL({
        requests: targets,
        decision,
        note: bulkNote,
        reviewerName: account.agentName || account.displayName || 'Team Leader',
      });
      onNotify(
        `${decision === 'TL Approved' ? 'Approved' : 'Rejected'} ${res.succeeded} request(s)${
          res.failed > 0 ? ` (${res.failed} skipped)` : ''
        }.`,
        res.failed > 0 && res.succeeded === 0 ? 'error' : 'success'
      );
      setSelectedIds([]);
      setBulkNote('');
    } finally {
      setBulkBusy(false);
    }
  };

  return (
    <div className="space-y-6 pb-8">
      {/* Header & Team Filter Bar */}
      <section className="rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#12141C] p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-[-0.025em] text-zinc-950 dark:text-zinc-50">
              Team Leader Queue
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 text-xs text-zinc-500 dark:text-zinc-400">
              <span>
                Team{' '}
                <strong className="font-medium text-zinc-800 dark:text-zinc-200">
                  {isAdmin
                    ? selectedTlName || 'All Teams'
                    : account.agentName || account.displayName}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{teamMemberCount} active agents</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-amber-600 dark:text-amber-400 font-semibold">
                {pendingCount} pending review
              </span>
            </div>
          </div>

          {isAdmin && tlNames.length > 0 && (
            <div className="flex items-center gap-2">
              <label
                htmlFor="tl-filter-select"
                className="text-xs font-medium text-zinc-500 dark:text-zinc-400 whitespace-nowrap"
              >
                Team
              </label>
              <select
                id="tl-filter-select"
                value={selectedTlName}
                onChange={(e) => {
                  setSelectedTlName(e.target.value);
                  setSelectedIds([]);
                }}
                className="min-h-[40px] rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-white/[0.03] px-3 text-xs font-medium text-zinc-900 dark:text-zinc-100 focus:border-zinc-400 dark:focus:border-white/25 focus:outline-none"
              >
                <option value="">All Teams</option>
                {tlNames.map((tl) => (
                  <option key={tl} value={tl}>
                    {tl}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Filter Controls */}
        <div className="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-zinc-100 dark:border-white/[0.06] pt-4">
          <div className="flex items-center gap-1 rounded-xl bg-zinc-100 dark:bg-white/[0.05] p-1 self-start">
            {(
              [
                ['pending', `Pending (${pendingCount})`],
                ['reviewed', 'Reviewed'],
                ['all', 'All'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setStatusTab(key);
                  setSelectedIds([]);
                }}
                className={`min-h-[34px] rounded-lg px-3 py-1.5 text-xs font-medium transition-all duration-150 whitespace-nowrap cursor-pointer ${
                  statusTab === key
                    ? 'bg-white dark:bg-[#1E212E] text-zinc-950 dark:text-zinc-50 shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                    : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter agent, shift, ID, date…"
              className="min-h-[40px] w-full rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-white/[0.03] pl-9 pr-3 text-xs text-zinc-950 dark:text-zinc-100 placeholder:text-zinc-400 focus:border-zinc-400 dark:focus:border-white/25 focus:bg-white dark:focus:bg-[#171A24] focus:outline-none transition-colors"
            />
          </div>
        </div>

        {/* Bulk Action Bar */}
        {selectablePending.length > 0 && (
          <div className="mt-3.5 flex flex-col md:flex-row md:items-center justify-between gap-2.5 rounded-xl bg-zinc-50 dark:bg-white/[0.03] px-3.5 py-2.5 text-xs">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={toggleSelectAll}
                className="inline-flex items-center gap-1.5 font-medium text-zinc-700 dark:text-zinc-200 hover:text-zinc-950 dark:hover:text-white cursor-pointer"
              >
                {selectedIds.length === selectablePending.length && selectablePending.length > 0 ? (
                  <CheckSquare className="h-4 w-4 text-zinc-950 dark:text-white" />
                ) : (
                  <Square className="h-4 w-4 text-zinc-400" />
                )}
                <span>Select all pending ({selectablePending.length})</span>
              </button>
              {selectedIds.length > 0 && (
                <span className="font-mono text-blue-600 dark:text-blue-400 font-semibold tabular-nums">
                  {selectedIds.length} selected
                </span>
              )}
            </div>

            {selectedIds.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  maxLength={VALIDATION_LIMITS.NOTE_MAX}
                  value={bulkNote}
                  onChange={(e) => setBulkNote(e.target.value)}
                  placeholder="Optional bulk note…"
                  className="min-h-[36px] flex-1 sm:w-48 rounded-lg border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#12141C] px-2.5 text-xs text-zinc-950 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => handleBulkDecision('TL Approved')}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-zinc-950 dark:bg-white px-3 py-1.5 text-xs font-semibold text-white dark:text-zinc-950 hover:opacity-90 disabled:opacity-45 cursor-pointer"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>{bulkBusy ? 'Processing…' : `Approve (${selectedIds.length})`}</span>
                </button>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => handleBulkDecision('Rejected')}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-rose-50 dark:bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-500/20 disabled:opacity-45 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Reject</span>
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Queue Grid */}
      {filteredRequests.length === 0 ? (
        <div className="rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#12141C] py-14 px-4 text-center shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
          <p className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
            {statusTab === 'pending'
              ? 'All caught up — no pending requests.'
              : 'No matching team requests found.'}
          </p>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            New agent submissions routed to your team appear here in real time.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredRequests.map((req) => {
            const teammatesOff = getTeammateOffsForDate(req);
            const shiftBreakdown = getShiftOffBreakdown(req.date, req.lobId, requests, req.id);
            const reqShift: ShiftWindow =
              req.shift === 'Mid' || req.shift === 'Night' ? req.shift : 'AM';
            const sameShiftOff = shiftBreakdown[reqShift];
            const lob = lobById.get(req.lobId);
            const quotaKey = `${req.lobId}_${req.date}`;
            const quota = quotaMap[quotaKey];
            const maxSlots = lob ? calculateDailyCap(lob, req.date) : quota?.maxSlots ?? 0;
            const usedSlots = quota?.usedSlots ?? 0;
            const isBusy = busyId === req.id || bulkBusy;
            const isChecked = selectedIds.includes(req.id);
            const hasOverlapWarning = teammatesOff.length >= 2 || sameShiftOff >= 2;

            return (
              <article
                key={req.id}
                className={`flex flex-col justify-between rounded-2xl border bg-white dark:bg-[#12141C] p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-colors ${
                  isChecked
                    ? 'border-zinc-950 dark:border-white/50'
                    : 'border-zinc-200/80 dark:border-white/[0.08]'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      {req.status === 'Pending' && (
                        <button
                          type="button"
                          onClick={() => toggleSelect(req.id)}
                          aria-label={`Select ${req.agentName} for bulk action`}
                          className="mt-0.5 shrink-0 text-zinc-400 hover:text-zinc-950 dark:hover:text-white cursor-pointer"
                        >
                          {isChecked ? (
                            <CheckSquare className="h-4 w-4 text-zinc-950 dark:text-white" />
                          ) : (
                            <Square className="h-4 w-4" />
                          )}
                        </button>
                      )}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <span className="text-[15px] font-semibold tracking-[-0.01em] text-zinc-950 dark:text-zinc-50">
                            {req.agentName}
                          </span>
                          <span className="font-mono text-xs text-blue-600 dark:text-blue-400 tabular-nums">
                            {req.agentId}
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-zinc-500 dark:text-zinc-400">
                          <span>{req.lobName}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono font-medium text-zinc-700 dark:text-zinc-300">
                            {reqShift} Shift
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>TL {req.teamLeader}</span>
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="font-mono text-sm font-semibold text-zinc-950 dark:text-zinc-50 tabular-nums">
                        {req.date}
                      </div>
                      <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        {formatHumanDate(req.date)}
                        {req.isWeekend ? ' · Weekend' : ''}
                      </div>
                    </div>
                  </div>

                  {/* Code, Status & Swap Handshake */}
                  <div className="mt-3.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs border-t border-zinc-100 dark:border-white/[0.06] pt-3">
                    <span className="font-mono font-semibold text-zinc-950 dark:text-zinc-100">
                      {req.code}
                    </span>
                    <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
                    <span
                      className={`font-semibold ${
                        req.status === 'WFM Approved'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : req.status === 'TL Approved'
                          ? 'text-blue-600 dark:text-blue-400'
                          : req.status === 'Rejected'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {req.status}
                    </span>
                    {req.swapPartnerName && (
                      <>
                        <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
                        <span className="text-zinc-600 dark:text-zinc-300">
                          Swap w/ {req.swapPartnerName}
                          {req.swapPartnerStatus && req.swapPartnerStatus !== 'N/A' && (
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
                        </span>
                      </>
                    )}
                  </div>

                  {req.reason && (
                    <p className="mt-2 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                      {req.reason}
                    </p>
                  )}

                  {/* Flat Tinted Overlap, Shift Breakdown & Quota Strip */}
                  <div
                    className={`mt-3.5 rounded-xl px-3.5 py-2.5 text-xs ${
                      hasOverlapWarning
                        ? 'bg-amber-50/90 dark:bg-amber-500/[0.09] text-amber-950 dark:text-amber-200'
                        : 'bg-zinc-50 dark:bg-white/[0.03] text-zinc-600 dark:text-zinc-300'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        {hasOverlapWarning ? (
                          <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                        ) : (
                          <Users className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
                        )}
                        <span className="tabular-nums">
                          {teammatesOff.length} other teammate{teammatesOff.length === 1 ? '' : 's'} off · {sameShiftOff} in {reqShift}
                        </span>
                      </span>
                      <span className="font-mono text-[11px] tabular-nums opacity-85">
                        LOB {usedSlots}/{maxSlots}
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-[11px] opacity-75 tabular-nums">
                      Shift off: AM {shiftBreakdown.AM} · Mid {shiftBreakdown.Mid} · Night {shiftBreakdown.Night}
                    </p>
                    {teammatesOff.length > 0 && (
                      <p className="mt-1 text-[11px] opacity-80">
                        {teammatesOff
                          .map((t) => `${t.agentName} (${t.shift || 'AM'} · ${t.code})`)
                          .join(', ')}
                      </p>
                    )}
                  </div>

                  <AuditHistoryToggle entries={req.auditLog} />
                </div>

                {/* 1-Tap Approve / Reject Controls */}
                {req.status === 'Pending' ? (
                  <div className="mt-4 space-y-2.5 border-t border-zinc-100 dark:border-white/[0.06] pt-3.5">
                    <input
                      type="text"
                      maxLength={VALIDATION_LIMITS.NOTE_MAX}
                      value={notesByReqId[req.id] ?? ''}
                      onChange={(e) =>
                        setNotesByReqId((prev) => ({
                          ...prev,
                          [req.id]: e.target.value,
                        }))
                      }
                      placeholder="Optional TL note (e.g., coverage confirmed)…"
                      className="min-h-[40px] w-full rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-white/[0.03] px-3 text-xs text-zinc-950 dark:text-zinc-100 placeholder:text-zinc-400 focus:border-zinc-400 dark:focus:border-white/25 focus:bg-white dark:focus:bg-[#171A24] focus:outline-none transition-colors"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDecision(req, 'TL Approved')}
                        className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-zinc-950 dark:bg-white px-3 py-2.5 text-xs font-semibold text-white dark:text-zinc-950 hover:opacity-90 active:scale-[0.98] disabled:opacity-45 transition-all duration-150 cursor-pointer"
                      >
                        <Check className="h-4 w-4" />
                        <span>{isBusy ? 'Saving…' : 'Approve'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDecision(req, 'Rejected')}
                        className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 px-3 py-2.5 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-500/20 active:scale-[0.98] disabled:opacity-45 transition-all duration-150 cursor-pointer"
                      >
                        <X className="h-4 w-4" />
                        <span>Reject</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  (req.tlNote || req.wfmNote) && (
                    <div className="mt-3.5 border-t border-zinc-100 dark:border-white/[0.06] pt-2.5 text-xs text-zinc-500 dark:text-zinc-400 space-y-0.5">
                      {req.tlNote && (
                        <p>
                          TL Note ({req.tlReviewedBy || 'TL'}): {req.tlNote}
                        </p>
                      )}
                      {req.wfmNote && (
                        <p>
                          WFM Note ({req.wfmReviewedBy || 'WFM'}): {req.wfmNote}
                        </p>
                      )}
                    </div>
                  )
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
