import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Search,
  Users,
  X,
} from 'lucide-react';
import { reviewRequestAsTL } from '../lib/firestoreService';
import { calculateDailyCap, formatHumanDate } from '../lib/wfmEngine';
import {
  type AgentProfile,
  type DailyQuota,
  type LobConfig,
  type ScheduleRequest,
  type UserAccount,
  VALIDATION_LIMITS,
} from '../types/wfm';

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

  const lobById = useMemo(() => new Map(lobs.map((l) => [l.id, l])), [lobs]);

  // Scope strictly to this TL's team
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
          r.code.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [teamRequests, statusTab, search]);

  const pendingCount = useMemo(
    () => teamRequests.filter((r) => r.status === 'Pending').length,
    [teamRequests]
  );

  // Teammates already off or approved/pending on each date (excluding the current request's agent)
  const getTeammateOffsForDate = (req: ScheduleRequest) => {
    return teamRequests.filter(
      (other) =>
        other.id !== req.id &&
        other.date === req.date &&
        other.status !== 'Rejected' &&
        other.code !== 'SWAP'
    );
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

  return (
    <div className="space-y-6 pb-8">
      {/* Header & Team Selector */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Team Leader Queue
            </h1>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
              <span>
                Team:{' '}
                <strong className="font-medium text-slate-700 dark:text-slate-200">
                  {isAdmin
                    ? selectedTlName || 'All Teams'
                    : account.agentName || account.displayName}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{teamMemberCount} active agents</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400 font-semibold">
                {pendingCount} pending review
              </span>
            </div>
          </div>

          {isAdmin && tlNames.length > 0 && (
            <div className="flex items-center gap-2">
              <label
                htmlFor="tl-filter-select"
                className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap"
              >
                Inspect Team:
              </label>
              <select
                id="tl-filter-select"
                value={selectedTlName}
                onChange={(e) => setSelectedTlName(e.target.value)}
                className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs font-medium text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
              >
                <option value="">All Teams (Admin Preview)</option>
                {tlNames.map((tl) => (
                  <option key={tl} value={tl}>
                    {tl}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Filter Bar */}
        <div className="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800 pt-4">
          <div className="flex items-center gap-1 rounded-xl bg-slate-100 dark:bg-slate-900 p-1 self-start">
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
                onClick={() => setStatusTab(key)}
                className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  statusTab === key
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter agent, ID, or date..."
              className="min-h-[40px] w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 pl-9 pr-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
            />
          </div>
        </div>
      </section>

      {/* Queue List */}
      {filteredRequests.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-800 bg-white dark:bg-[#111827] py-12 px-4 text-center">
          <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
            {statusTab === 'pending'
              ? 'No pending requests for your team.'
              : 'No matching team requests found.'}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            New agent submissions routed to your team appear here in real time.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredRequests.map((req) => {
            const teammatesOff = getTeammateOffsForDate(req);
            const lob = lobById.get(req.lobId);
            const quotaKey = `${req.lobId}_${req.date}`;
            const quota = quotaMap[quotaKey];
            const maxSlots = lob ? calculateDailyCap(lob, req.date) : quota?.maxSlots ?? 0;
            const usedSlots = quota?.usedSlots ?? 0;
            const isBusy = busyId === req.id;

            return (
              <article
                key={req.id}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {req.agentName}
                        </span>
                        <span className="font-mono text-xs text-blue-600 dark:text-blue-400 tabular-nums">
                          {req.agentId}
                        </span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
                        <span>{req.lobName}</span>
                        <span aria-hidden="true">·</span>
                        <span>TL: {req.teamLeader}</span>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                        {req.date}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {formatHumanDate(req.date)}
                        {req.isWeekend ? ' · Weekend' : ''}
                      </div>
                    </div>
                  </div>

                  {/* Code, Status & Reason */}
                  <div className="mt-3 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs border-t border-slate-100 dark:border-slate-800 pt-3">
                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {req.code}
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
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
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                        <span className="text-slate-600 dark:text-slate-300">
                          Swap w/ {req.swapPartnerName}
                        </span>
                      </>
                    )}
                  </div>

                  {req.reason && (
                    <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                      {req.reason}
                    </p>
                  )}

                  {/* Teammate Overlap & LOB Quota Check BEFORE Approving */}
                  <div
                    className={`mt-3 rounded-xl border px-3 py-2.5 text-xs ${
                      teammatesOff.length >= 2
                        ? 'border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        {teammatesOff.length >= 2 ? (
                          <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                        ) : (
                          <Users className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        )}
                        <span className="tabular-nums">
                          {teammatesOff.length} other teammate{teammatesOff.length === 1 ? '' : 's'} off/pending on {req.date}
                        </span>
                      </span>
                      <span className="font-mono text-[11px] tabular-nums">
                        LOB Slots: {usedSlots}/{maxSlots}
                      </span>
                    </div>
                    {teammatesOff.length > 0 && (
                      <p className="mt-1 text-[11px] opacity-85">
                        {teammatesOff
                          .map((t) => `${t.agentName} (${t.code} · ${t.status})`)
                          .join(', ')}
                      </p>
                    )}
                  </div>
                </div>

                {/* 1-Tap Approve / Reject Controls */}
                {req.status === 'Pending' ? (
                  <div className="mt-4 space-y-2.5 border-t border-slate-100 dark:border-slate-800 pt-3.5">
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
                      placeholder="Optional TL note (e.g., coverage confirmed)..."
                      className="min-h-[40px] w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDecision(req, 'TL Approved')}
                        className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors cursor-pointer"
                      >
                        <Check className="h-4 w-4" />
                        <span>{isBusy ? 'Saving...' : 'Approve'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDecision(req, 'Rejected')}
                        className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3 py-2.5 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/70 disabled:opacity-50 transition-colors cursor-pointer"
                      >
                        <X className="h-4 w-4" />
                        <span>Reject</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  (req.tlNote || req.wfmNote) && (
                    <div className="mt-3 border-t border-slate-100 dark:border-slate-800 pt-2.5 text-xs text-slate-500 dark:text-slate-400 space-y-0.5">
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
