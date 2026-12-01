import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ClipboardCopy,
  Download,
  FileSpreadsheet,
  Mail,
  Plus,
  Printer,
  Save,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  addWfmAdminEmail,
  bulkImportAgents,
  deleteLobConfig,
  removeWfmAdminEmail,
  reviewRequestAsWFM,
  saveLobConfig,
  saveWfmSettings,
  seedSampleRosterAndRequests,
  toggleAgentActive,
  upsertAgentProfile,
} from '../lib/firestoreService';
import {
  addDaysISO,
  calculateAgentFairness,
  calculateDailyCap,
  formatHumanDate,
  generateApprovedTsv,
  generateEmailDigest,
  generateRequestsCsv,
  getTodayISO,
  getWeekStartISO,
  parseBulkAgentsText,
  slugifyId,
} from '../lib/wfmEngine';
import {
  type AgentProfile,
  type DailyQuota,
  type LobConfig,
  type ScheduleRequest,
  type UserAccount,
  type UserRole,
  VALIDATION_LIMITS,
  type WfmSettings,
} from '../types/wfm';

interface WfmAdminViewProps {
  account: UserAccount;
  lobs: LobConfig[];
  settings: WfmSettings;
  agents: AgentProfile[];
  requests: ScheduleRequest[];
  quotaMap: Record<string, DailyQuota>;
  adminEmails: string[];
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

type AdminSubTab = 'queue' | 'quota' | 'export' | 'directory';

const WEEKDAYS_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const WfmAdminView: React.FC<WfmAdminViewProps> = ({
  account,
  lobs,
  settings,
  agents,
  requests,
  quotaMap,
  adminEmails,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<AdminSubTab>('queue');

  // --- Approval Queue state ---
  const [queueFilter, setQueueFilter] = useState<'tl_approved' | 'pending' | 'approved' | 'rejected' | 'all'>('tl_approved');
  const [queueLob, setQueueLob] = useState('all');
  const [queueSearch, setQueueSearch] = useState('');
  const [wfmNotes, setWfmNotes] = useState<Record<string, string>>({});
  const [reviewingId, setReviewingId] = useState<string | null>(null);

  // --- Quota Engine & Rules state ---
  const [editingLob, setEditingLob] = useState<Omit<LobConfig, 'updatedAt'> | null>(null);
  const [newBlackoutDate, setNewBlackoutDate] = useState('');
  const [savingLob, setSavingLob] = useState(false);

  const [rulesDraft, setRulesDraft] = useState({
    cutoffDaysBeforeWeekStart: settings.cutoffDaysBeforeWeekStart,
    weekStartDay: settings.weekStartDay,
    maxReqOffPerWeek: settings.maxReqOffPerWeek,
    maxReqOffPerMonth: settings.maxReqOffPerMonth,
    weekendFairnessWindowDays: settings.weekendFairnessWindowDays,
    weekendFairnessThreshold: settings.weekendFairnessThreshold,
  });
  const [savingRules, setSavingRules] = useState(false);
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [savingAdminEmail, setSavingAdminEmail] = useState(false);

  useEffect(() => {
    setRulesDraft({
      cutoffDaysBeforeWeekStart: settings.cutoffDaysBeforeWeekStart,
      weekStartDay: settings.weekStartDay,
      maxReqOffPerWeek: settings.maxReqOffPerWeek,
      maxReqOffPerMonth: settings.maxReqOffPerMonth,
      weekendFairnessWindowDays: settings.weekendFairnessWindowDays,
      weekendFairnessThreshold: settings.weekendFairnessThreshold,
    });
  }, [
    settings.cutoffDaysBeforeWeekStart,
    settings.weekStartDay,
    settings.maxReqOffPerWeek,
    settings.maxReqOffPerMonth,
    settings.weekendFairnessWindowDays,
    settings.weekendFairnessThreshold,
  ]);

  // --- Export & Digest state ---
  const todayISO = getTodayISO();
  const defaultWeekStart = getWeekStartISO(todayISO, settings.weekStartDay);
  const [exportFrom, setExportFrom] = useState(defaultWeekStart);
  const [exportTo, setExportTo] = useState(addDaysISO(defaultWeekStart, 27));
  const [exportLob, setExportLob] = useState('all');
  const [exportStatus, setExportStatus] = useState<'WFM Approved' | 'Active' | 'All'>('WFM Approved');
  const [copiedMode, setCopiedMode] = useState<'tsv' | 'digest' | null>(null);

  // --- Directory & Bulk Import state ---
  const [dirSearch, setDirSearch] = useState('');
  const [dirLob, setDirLob] = useState('all');
  const [dirPageSize, setDirPageSize] = useState(50);
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [importingBulk, setImportingBulk] = useState(false);
  const [seedingSample, setSeedingSample] = useState(false);

  const [newAgent, setNewAgent] = useState({
    agentId: '',
    agentName: '',
    lobId: lobs[0]?.id ?? 'asl',
    teamLeader: '',
    role: 'agent' as UserRole,
  });
  const [savingAgent, setSavingAgent] = useState(false);

  const lobById = useMemo(() => new Map(lobs.map((l) => [l.id, l])), [lobs]);

  const totalHeadcount = useMemo(
    () => lobs.filter((l) => l.active).reduce((sum, l) => sum + l.activeHeadcount, 0),
    [lobs]
  );

  const tlApprovedCount = useMemo(
    () => requests.filter((r) => r.status === 'TL Approved').length,
    [requests]
  );

  const pendingAllCount = useMemo(
    () => requests.filter((r) => r.status === 'Pending').length,
    [requests]
  );

  // =========================================================================
  // 1. APPROVAL QUEUE LOGIC
  // =========================================================================

  const queueItems = useMemo(() => {
    const q = queueSearch.trim().toLowerCase();
    return requests
      .filter((r) => {
        if (queueFilter === 'tl_approved') return r.status === 'TL Approved';
        if (queueFilter === 'pending') return r.status === 'Pending';
        if (queueFilter === 'approved') return r.status === 'WFM Approved';
        if (queueFilter === 'rejected') return r.status === 'Rejected';
        return true;
      })
      .filter((r) => queueLob === 'all' || r.lobId === queueLob)
      .filter((r) => {
        if (!q) return true;
        return (
          r.agentName.toLowerCase().includes(q) ||
          r.agentId.toLowerCase().includes(q) ||
          r.teamLeader.toLowerCase().includes(q) ||
          r.date.includes(q) ||
          r.code.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [requests, queueFilter, queueLob, queueSearch]);

  const handleWfmDecision = async (
    req: ScheduleRequest,
    decision: 'WFM Approved' | 'Rejected'
  ) => {
    setReviewingId(req.id);
    try {
      await reviewRequestAsWFM({
        request: req,
        decision,
        note: wfmNotes[req.id] ?? '',
        reviewerName: account.agentName || account.displayName || 'WFM Admin',
      });
      onNotify(
        decision === 'WFM Approved'
          ? `WFM Approved ${req.agentName} (${req.date} · ${req.code}).`
          : `Rejected ${req.agentName} (${req.date}) and freed slot.`,
        'success'
      );
      setWfmNotes((prev) => {
        const copy = { ...prev };
        delete copy[req.id];
        return copy;
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'WFM action failed.', 'error');
    } finally {
      setReviewingId(null);
    }
  };

  // =========================================================================
  // 2. QUOTA ENGINE & SETTINGS HANDLERS
  // =========================================================================

  const openNewLobEditor = () => {
    setEditingLob({
      id: '',
      name: '',
      activeHeadcount: 30,
      weekdayQuotaPct: 10,
      weekendQuotaPct: 8,
      weekdaySlotOverride: -1,
      weekendSlotOverride: -1,
      blackoutDates: [],
      active: true,
    });
    setNewBlackoutDate('');
  };

  const handleSaveLob = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLob) return;
    setSavingLob(true);
    try {
      const id = editingLob.id || slugifyId(editingLob.name, VALIDATION_LIMITS.LOB_ID_MAX);
      await saveLobConfig({ ...editingLob, id });
      onNotify(`Saved LOB "${editingLob.name}" quota configuration.`, 'success');
      setEditingLob(null);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save LOB.', 'error');
    } finally {
      setSavingLob(false);
    }
  };

  const handleDeleteLob = async (lob: LobConfig) => {
    const linkedAgents = agents.filter((a) => a.lobId === lob.id && a.active).length;
    if (linkedAgents > 0) {
      onNotify(
        `Cannot delete ${lob.name}: ${linkedAgents} active agent(s) are assigned to it.`,
        'error'
      );
      return;
    }
    try {
      await deleteLobConfig(lob.id);
      onNotify(`Deleted LOB "${lob.name}".`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete LOB.', 'error');
    }
  };

  const handleSaveRules = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingRules(true);
    try {
      await saveWfmSettings(rulesDraft, account.uid);
      onNotify('Saved global WFM cutoff and fairness rules.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save WFM rules.', 'error');
    } finally {
      setSavingRules(false);
    }
  };

  // =========================================================================
  // 3. EXPORT & DIGEST LOGIC
  // =========================================================================

  const exportRequests = useMemo(() => {
    return requests
      .filter((r) => (!exportFrom || r.date >= exportFrom) && (!exportTo || r.date <= exportTo))
      .filter((r) => exportLob === 'all' || r.lobId === exportLob)
      .filter((r) => {
        if (exportStatus === 'WFM Approved') return r.status === 'WFM Approved';
        if (exportStatus === 'Active') return r.status !== 'Rejected';
        return true;
      })
      .sort((a, b) =>
        a.date !== b.date ? a.date.localeCompare(b.date) : a.agentId.localeCompare(b.agentId)
      );
  }, [requests, exportFrom, exportTo, exportLob, exportStatus]);

  const approvedTsv = useMemo(
    () => generateApprovedTsv(exportRequests),
    [exportRequests]
  );

  const emailDigestText = useMemo(
    () => generateEmailDigest(exportRequests, `${exportFrom} to ${exportTo}`),
    [exportRequests, exportFrom, exportTo]
  );

  const copyToClipboard = async (text: string, mode: 'tsv' | 'digest') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMode(mode);
      onNotify(
        mode === 'tsv'
          ? `Copied ${exportRequests.length} rows as WFM Tool TSV.`
          : `Copied Email Digest (${exportRequests.length} entries).`,
        'success'
      );
      setTimeout(() => setCopiedMode(null), 2200);
    } catch {
      onNotify('Clipboard access blocked. Select text manually from preview.', 'error');
    }
  };

  const handleDownloadCsv = () => {
    const csv = generateRequestsCsv(exportRequests);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `shiftdesk-wfm-${exportFrom}-to-${exportTo}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify(`Downloaded CSV (${exportRequests.length} rows).`, 'success');
  };

  // =========================================================================
  // 4. AGENT DIRECTORY & BULK IMPORT LOGIC
  // =========================================================================

  const filteredDirectory = useMemo(() => {
    const q = dirSearch.trim().toLowerCase();
    return agents
      .filter((a) => dirLob === 'all' || a.lobId === dirLob)
      .filter((a) => {
        if (!q) return true;
        return (
          a.agentId.toLowerCase().includes(q) ||
          a.agentName.toLowerCase().includes(q) ||
          a.teamLeader.toLowerCase().includes(q) ||
          a.lobName.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.agentId.localeCompare(b.agentId));
  }, [agents, dirSearch, dirLob]);

  const parsedBulkRows = useMemo(
    () => parseBulkAgentsText(bulkText, lobs),
    [bulkText, lobs]
  );

  const validBulkCount = useMemo(
    () => parsedBulkRows.filter((r) => !r.error).length,
    [parsedBulkRows]
  );

  const handleBulkImport = async () => {
    if (validBulkCount === 0) return;
    setImportingBulk(true);
    try {
      const res = await bulkImportAgents(parsedBulkRows, agents);
      onNotify(`Imported ${res.imported} agent profile(s) into active directory.`, 'success');
      setBulkText('');
      setShowBulkModal(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Bulk import failed.', 'error');
    } finally {
      setImportingBulk(false);
    }
  };

  const handleAddSingleAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    const matchedLob = lobById.get(newAgent.lobId);
    if (!matchedLob) {
      onNotify('Select a valid LOB.', 'error');
      return;
    }
    setSavingAgent(true);
    try {
      await upsertAgentProfile({
        agentId: newAgent.agentId,
        agentName: newAgent.agentName,
        lobId: matchedLob.id,
        lobName: matchedLob.name,
        teamLeader: newAgent.teamLeader,
        teamLeaderUid: '',
        role: newAgent.role,
        claimedUid: '',
        active: true,
      });
      onNotify(`Added ${newAgent.agentName} (${newAgent.agentId}).`, 'success');
      setNewAgent((prev) => ({
        ...prev,
        agentId: '',
        agentName: '',
      }));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not add agent.', 'error');
    } finally {
      setSavingAgent(false);
    }
  };

  const handleSeedSample = async () => {
    setSeedingSample(true);
    try {
      const res = await seedSampleRosterAndRequests(
        account.uid,
        account.displayName || 'WFM Admin',
        lobs
      );
      onNotify(
        `Loaded ${res.agentsAdded} roster profiles and ${res.requestsAdded} live requests.`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Seeding failed.', 'error');
    } finally {
      setSeedingSample(false);
    }
  };

  return (
    <div className="space-y-6 pb-8">
      {/* Top KPI Strip + Sub-Navigation (Hidden on print) */}
      <section className="no-print rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              WFM Operations Console
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <span>Active LOBs: <strong className="font-mono text-slate-900 dark:text-slate-100">{lobs.filter((l) => l.active).length}</strong></span>
              <span aria-hidden="true">·</span>
              <span>Configured HC: <strong className="font-mono text-slate-900 dark:text-slate-100">{totalHeadcount}</strong></span>
              <span aria-hidden="true">·</span>
              <span>Directory Profiles: <strong className="font-mono text-slate-900 dark:text-slate-100">{agents.filter((a) => a.active).length}</strong></span>
              <span aria-hidden="true">·</span>
              <span>Awaiting WFM: <strong className="font-mono text-blue-600 dark:text-blue-400">{tlApprovedCount}</strong></span>
            </div>
          </div>

          {/* 4-Tab Sub-Navigation */}
          <div className="flex items-center gap-1 overflow-x-auto rounded-xl bg-slate-100 dark:bg-slate-900 p-1">
            {(
              [
                ['queue', `Approval Queue (${tlApprovedCount})`, Check],
                ['quota', 'Quota Engine', SlidersHorizontal],
                ['export', 'Export & Digest', FileSpreadsheet],
                ['directory', `Directory (${agents.length})`, Users],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                onClick={() => setSubTab(key)}
                className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  subTab === key
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* =================================================================== */}
      {/* TAB 1: FINAL WFM APPROVAL QUEUE                                     */}
      {/* =================================================================== */}
      {subTab === 'queue' && (
        <div className="no-print space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
            <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 dark:bg-slate-900 p-1">
              {(
                [
                  ['tl_approved', `TL Approved (${tlApprovedCount})`],
                  ['pending', `Pending TL (${pendingAllCount})`],
                  ['approved', 'WFM Approved'],
                  ['rejected', 'Rejected'],
                  ['all', 'All'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setQueueFilter(key)}
                  className={`min-h-[36px] rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    queueFilter === key
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <select
                value={queueLob}
                onChange={(e) => setQueueLob(e.target.value)}
                aria-label="Filter queue by LOB"
                className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
              >
                <option value="all">All LOBs</option>
                {lobs.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>

              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={queueSearch}
                  onChange={(e) => setQueueSearch(e.target.value)}
                  placeholder="Search agent, TL, date..."
                  className="min-h-[40px] w-full sm:w-56 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 pl-9 pr-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {queueItems.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-800 bg-white dark:bg-[#111827] py-12 px-4 text-center">
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                No requests match this queue filter.
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Switch filter tabs above or load sample roster data in the Directory tab to test the full flow.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {queueItems.map((req) => {
                const fairness = calculateAgentFairness(req.agentId, requests, settings, todayISO);
                const lob = lobById.get(req.lobId);
                const quota = quotaMap[`${req.lobId}_${req.date}`];
                const maxSlots = lob ? calculateDailyCap(lob, req.date) : quota?.maxSlots ?? 0;
                const usedSlots = quota?.usedSlots ?? 0;
                const sameTeamSameDate = requests.filter(
                  (o) =>
                    o.id !== req.id &&
                    o.date === req.date &&
                    o.teamLeader === req.teamLeader &&
                    o.status !== 'Rejected' &&
                    o.code !== 'SWAP'
                ).length;

                const warnings: string[] = [];
                if (req.isWeekend && fairness.isFlaggedForWeekendFairness) {
                  warnings.push(
                    `Weekend Fairness Flag: ${fairness.recentWeekendApproved} weekend off(s) approved in last ${settings.weekendFairnessWindowDays}d`
                  );
                }
                if (req.code !== 'SWAP' && maxSlots > 0 && usedSlots >= maxSlots) {
                  warnings.push(`LOB Quota at cap (${usedSlots}/${maxSlots})`);
                }
                if (sameTeamSameDate >= 2) {
                  warnings.push(`Team overlap: ${sameTeamSameDate} other teammates off on ${req.date}`);
                }
                if (lob?.blackoutDates.includes(req.date)) {
                  warnings.push(`Date is marked as a blackout date for ${lob.name}`);
                }

                const isBusy = reviewingId === req.id;

                return (
                  <article
                    key={req.id}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                          <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                            {req.date}
                          </span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            {formatHumanDate(req.date)}
                          </span>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">
                            {req.code}
                          </span>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                          <span
                            className={`text-xs font-semibold ${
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
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {req.agentName}
                          </span>
                          <span className="font-mono text-slate-500 tabular-nums">{req.agentId}</span>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                          <span>LOB: {req.lobName}</span>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                          <span>TL: {req.teamLeader}</span>
                        </div>

                        {/* Fairness & Slot Telemetry Line */}
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          <span>
                            Fairness Score:{' '}
                            <strong
                              className={`font-mono ${
                                fairness.fairnessScore >= 75
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : fairness.fairnessScore >= 50
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {fairness.fairnessScore}/100
                            </strong>
                          </span>
                          <span>
                            YTD REQ OFF: <strong className="font-mono text-slate-800 dark:text-slate-200">{fairness.yearlyReqOffApproved}</strong>
                          </span>
                          <span>
                            YTD Weekends: <strong className="font-mono text-slate-800 dark:text-slate-200">{fairness.yearlyWeekendApproved}</strong>
                          </span>
                          <span>
                            LOB Slots: <strong className="font-mono text-slate-800 dark:text-slate-200">{usedSlots}/{maxSlots}</strong>
                          </span>
                        </div>

                        {(req.swapPartnerName || req.reason || req.tlNote) && (
                          <div className="text-xs text-slate-600 dark:text-slate-300 space-y-0.5">
                            {req.swapPartnerName && (
                              <p>Swap Partner: <strong>{req.swapPartnerName}</strong></p>
                            )}
                            {req.reason && <p>Agent Reason: {req.reason}</p>}
                            {req.tlNote && (
                              <p className="text-slate-500 dark:text-slate-400">
                                TL Note ({req.tlReviewedBy || req.teamLeader}): {req.tlNote}
                              </p>
                            )}
                          </div>
                        )}

                        {warnings.length > 0 && (
                          <div className="flex flex-col gap-1 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
                            {warnings.map((w) => (
                              <div key={w} className="flex items-center gap-1.5">
                                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                                <span>{w}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* WFM Action Column */}
                      <div className="w-full lg:w-72 shrink-0 space-y-2">
                        <input
                          type="text"
                          maxLength={VALIDATION_LIMITS.NOTE_MAX}
                          value={wfmNotes[req.id] ?? req.wfmNote ?? ''}
                          onChange={(e) =>
                            setWfmNotes((prev) => ({
                              ...prev,
                              [req.id]: e.target.value,
                            }))
                          }
                          placeholder="Optional WFM note..."
                          className="min-h-[40px] w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            disabled={isBusy || req.status === 'WFM Approved'}
                            onClick={() => handleWfmDecision(req, 'WFM Approved')}
                            className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-45 transition-colors cursor-pointer"
                          >
                            <Check className="h-4 w-4" />
                            <span>{req.status === 'WFM Approved' ? 'Approved' : 'WFM Approve'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy || req.status === 'Rejected'}
                            onClick={() => handleWfmDecision(req, 'Rejected')}
                            className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/70 disabled:opacity-45 transition-colors cursor-pointer"
                          >
                            <X className="h-4 w-4" />
                            <span>{req.status === 'Rejected' ? 'Rejected' : 'Reject'}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 2: DYNAMIC HC-BASED QUOTA ENGINE & CUTOFF RULES                 */}
      {/* =================================================================== */}
      {subTab === 'quota' && (
        <div className="no-print grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: LOB Quota Cards + Editor */}
          <section className="lg:col-span-7 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  LOB Headcount &amp; Daily Quota Caps
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Formula: floor(Active HC × Quota %) unless an explicit slot override is set.
                </p>
              </div>
              <button
                type="button"
                onClick={openNewLobEditor}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                <span>Add LOB</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {lobs.map((lob) => {
                // Sample weekday (2026-12-07 Mon) & weekend (2026-12-12 Sat) caps
                const weekdayCap = calculateDailyCap(lob, '2026-12-07');
                const weekendCap = calculateDailyCap(lob, '2026-12-12');
                const rosterCount = agents.filter((a) => a.lobId === lob.id && a.active).length;

                return (
                  <div
                    key={lob.id}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 flex flex-col justify-between"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                            {lob.name}
                          </h3>
                          <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                            ID: {lob.id} · {rosterCount} in directory
                          </p>
                        </div>
                        <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400 tabular-nums">
                          {lob.activeHeadcount} HC
                        </span>
                      </div>

                      <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-100 dark:border-slate-800 pt-3 text-xs tabular-nums">
                        <div>
                          <span className="text-slate-500 dark:text-slate-400">Weekday Cap</span>
                          <p className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {weekdayCap} slots/day
                          </p>
                          <span className="text-[11px] text-slate-400">
                            {lob.weekdaySlotOverride >= 0
                              ? 'Manual override'
                              : `${lob.weekdayQuotaPct}% of HC`}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400">Weekend Cap</span>
                          <p className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {weekendCap} slots/day
                          </p>
                          <span className="text-[11px] text-slate-400">
                            {lob.weekendSlotOverride >= 0
                              ? 'Manual override'
                              : `${lob.weekendQuotaPct}% of HC`}
                          </span>
                        </div>
                      </div>

                      <p className="mt-2.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        Blackout Dates: {lob.blackoutDates.length > 0 ? lob.blackoutDates.join(', ') : 'None'}
                      </p>
                    </div>

                    <div className="mt-4 flex items-center gap-2 border-t border-slate-100 dark:border-slate-800 pt-3">
                      <button
                        type="button"
                        onClick={() =>
                          setEditingLob({
                            id: lob.id,
                            name: lob.name,
                            activeHeadcount: lob.activeHeadcount,
                            weekdayQuotaPct: lob.weekdayQuotaPct,
                            weekendQuotaPct: lob.weekendQuotaPct,
                            weekdaySlotOverride: lob.weekdaySlotOverride,
                            weekendSlotOverride: lob.weekendSlotOverride,
                            blackoutDates: [...lob.blackoutDates],
                            active: lob.active,
                          })
                        }
                        className="flex-1 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                      >
                        Configure
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteLob(lob)}
                        className="flex h-[38px] w-[38px] items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                        aria-label={`Delete ${lob.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* LOB Editor Form */}
            {editingLob && (
              <form
                onSubmit={handleSaveLob}
                className="rounded-2xl border border-blue-200 dark:border-blue-900 bg-white dark:bg-[#111827] p-5 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    {editingLob.id ? `Edit LOB: ${editingLob.name}` : 'Create New LOB'}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setEditingLob(null)}
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      LOB Name
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={VALIDATION_LIMITS.LOB_NAME_MAX}
                      value={editingLob.name}
                      onChange={(e) =>
                        setEditingLob({ ...editingLob, name: e.target.value })
                      }
                      placeholder="e.g., Germany, VIP Chat"
                      className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Active Headcount (HC)
                    </label>
                    <input
                      type="number"
                      required
                      min={1}
                      max={5000}
                      value={editingLob.activeHeadcount}
                      onChange={(e) =>
                        setEditingLob({
                          ...editingLob,
                          activeHeadcount: Number(e.target.value),
                        })
                      }
                      className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-sm text-slate-900 dark:text-slate-100 tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Weekday Max Off Quota (%)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="0.5"
                      value={editingLob.weekdayQuotaPct}
                      onChange={(e) =>
                        setEditingLob({
                          ...editingLob,
                          weekdayQuotaPct: Number(e.target.value),
                        })
                      }
                      className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-sm text-slate-900 dark:text-slate-100 tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Weekend Max Off Quota (%)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="0.5"
                      value={editingLob.weekendQuotaPct}
                      onChange={(e) =>
                        setEditingLob({
                          ...editingLob,
                          weekendQuotaPct: Number(e.target.value),
                        })
                      }
                      className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-sm text-slate-900 dark:text-slate-100 tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Weekday Override (-1 = use %)
                    </label>
                    <input
                      type="number"
                      min={-1}
                      max={5000}
                      value={editingLob.weekdaySlotOverride}
                      onChange={(e) =>
                        setEditingLob({
                          ...editingLob,
                          weekdaySlotOverride: Number(e.target.value),
                        })
                      }
                      className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-sm text-slate-900 dark:text-slate-100 tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Weekend Override (-1 = use %)
                    </label>
                    <input
                      type="number"
                      min={-1}
                      max={5000}
                      value={editingLob.weekendSlotOverride}
                      onChange={(e) =>
                        setEditingLob({
                          ...editingLob,
                          weekendSlotOverride: Number(e.target.value),
                        })
                      }
                      className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-sm text-slate-900 dark:text-slate-100 tabular-nums"
                    />
                  </div>
                </div>

                {/* Blackout Dates Editor */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Blackout Dates (locked on calendar &amp; database rules)
                  </label>
                  <div className="mt-1.5 flex gap-2">
                    <input
                      type="date"
                      value={newBlackoutDate}
                      onChange={(e) => setNewBlackoutDate(e.target.value)}
                      className="min-h-[40px] flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (
                          VALIDATION_LIMITS.DATE_PATTERN.test(newBlackoutDate) &&
                          !editingLob.blackoutDates.includes(newBlackoutDate)
                        ) {
                          setEditingLob({
                            ...editingLob,
                            blackoutDates: [...editingLob.blackoutDates, newBlackoutDate].sort(),
                          });
                          setNewBlackoutDate('');
                        }
                      }}
                      className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Add Date
                    </button>
                  </div>
                  {editingLob.blackoutDates.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {editingLob.blackoutDates.map((d) => (
                        <span
                          key={d}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-700 dark:text-slate-300 tabular-nums"
                        >
                          {d}
                          <button
                            type="button"
                            onClick={() =>
                              setEditingLob({
                                ...editingLob,
                                blackoutDates: editingLob.blackoutDates.filter((x) => x !== d),
                              })
                            }
                            className="text-slate-400 hover:text-rose-500 cursor-pointer"
                            aria-label={`Remove blackout ${d}`}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setEditingLob(null)}
                    className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 px-4 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingLob}
                    className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-blue-600 px-5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Save className="h-4 w-4" />
                    <span>{savingLob ? 'Saving...' : 'Save LOB'}</span>
                  </button>
                </div>
              </form>
            )}
          </section>

          {/* Right: Global Cutoff, REQ OFF Limits & Fairness Settings */}
          <section className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Global Cutoff &amp; Fairness Rules
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Applied live to every LOB calendar and the WFM Approval Queue.
            </p>

            <form onSubmit={handleSaveRules} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Submission Cutoff (days before roster week starts)
                </label>
                <input
                  type="number"
                  min={0}
                  max={30}
                  value={rulesDraft.cutoffDaysBeforeWeekStart}
                  onChange={(e) =>
                    setRulesDraft({
                      ...rulesDraft,
                      cutoffDaysBeforeWeekStart: Number(e.target.value),
                    })
                  }
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-sm text-slate-900 dark:text-slate-100 tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Roster Week Start Day
                </label>
                <select
                  value={rulesDraft.weekStartDay}
                  onChange={(e) =>
                    setRulesDraft({
                      ...rulesDraft,
                      weekStartDay: Number(e.target.value),
                    })
                  }
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100"
                >
                  {WEEKDAYS_FULL.map((day, idx) => (
                    <option key={day} value={idx}>
                      {day}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Max REQ OFF / Week
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={7}
                    value={rulesDraft.maxReqOffPerWeek}
                    onChange={(e) =>
                      setRulesDraft({
                        ...rulesDraft,
                        maxReqOffPerWeek: Number(e.target.value),
                      })
                    }
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-sm text-slate-900 dark:text-slate-100 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Max REQ OFF / Month
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    value={rulesDraft.maxReqOffPerMonth}
                    onChange={(e) =>
                      setRulesDraft({
                        ...rulesDraft,
                        maxReqOffPerMonth: Number(e.target.value),
                      })
                    }
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-sm text-slate-900 dark:text-slate-100 tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Weekend Fairness Window (days)
                  </label>
                  <input
                    type="number"
                    min={7}
                    max={365}
                    value={rulesDraft.weekendFairnessWindowDays}
                    onChange={(e) =>
                      setRulesDraft({
                        ...rulesDraft,
                        weekendFairnessWindowDays: Number(e.target.value),
                      })
                    }
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-sm text-slate-900 dark:text-slate-100 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Flag After X Weekend Offs
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={rulesDraft.weekendFairnessThreshold}
                    onChange={(e) =>
                      setRulesDraft({
                        ...rulesDraft,
                        weekendFairnessThreshold: Number(e.target.value),
                      })
                    }
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-sm text-slate-900 dark:text-slate-100 tabular-nums"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={savingRules}
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Save className="h-4 w-4" />
                <span>{savingRules ? 'Saving Rules...' : 'Save WFM Rules'}</span>
              </button>
            </form>

            {/* Delegated WFM Admin Accounts */}
            <div className="mt-6 border-t border-slate-100 dark:border-slate-800 pt-5">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                WFM Admin Google Accounts
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Authorize another work Gmail so you can sign in to ShiftDesk as WFM Admin with a separate Google account.
              </p>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newAdminEmail.trim()) return;
                  setSavingAdminEmail(true);
                  try {
                    const added = await addWfmAdminEmail(newAdminEmail, account.uid);
                    setNewAdminEmail('');
                    onNotify(`Authorized ${added} as WFM Admin.`, 'success');
                  } catch (err) {
                    onNotify(
                      err instanceof Error ? err.message : 'Could not add WFM Admin email.',
                      'error'
                    );
                  } finally {
                    setSavingAdminEmail(false);
                  }
                }}
                className="mt-3 flex gap-2"
              >
                <input
                  type="email"
                  required
                  value={newAdminEmail}
                  onChange={(e) => setNewAdminEmail(e.target.value)}
                  placeholder="work.wfm@gmail.com"
                  className="min-h-[40px] flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={savingAdminEmail}
                  className="min-h-[40px] rounded-xl bg-slate-900 dark:bg-slate-100 px-3.5 text-xs font-semibold text-white dark:text-slate-900 hover:opacity-90 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  {savingAdminEmail ? 'Adding...' : 'Add Admin'}
                </button>
              </form>

              {adminEmails.length > 0 && (
                <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
                  {adminEmails.map((email) => (
                    <div
                      key={email}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                    >
                      <span className="font-mono text-slate-700 dark:text-slate-200 truncate">
                        {email}
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await removeWfmAdminEmail(email);
                            onNotify(`Removed WFM Admin access for ${email}.`, 'success');
                          } catch (err) {
                            onNotify(
                              err instanceof Error ? err.message : 'Could not remove admin.',
                              'error'
                            );
                          }
                        }}
                        className="text-rose-600 dark:text-rose-400 hover:underline font-medium shrink-0 cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 3: EXPORT & EMAIL DIGEST PANEL                                  */}
      {/* =================================================================== */}
      {subTab === 'export' && (
        <div className="space-y-5">
          {/* Controls Bar */}
          <section className="no-print rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  From Date
                </label>
                <input
                  type="date"
                  value={exportFrom}
                  onChange={(e) => setExportFrom(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  To Date
                </label>
                <input
                  type="date"
                  value={exportTo}
                  onChange={(e) => setExportTo(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  LOB Scope
                </label>
                <select
                  value={exportLob}
                  onChange={(e) => setExportLob(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value="all">All LOBs</option>
                  {lobs.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Status Filter
                </label>
                <select
                  value={exportStatus}
                  onChange={(e) =>
                    setExportStatus(e.target.value as 'WFM Approved' | 'Active' | 'All')
                  }
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value="WFM Approved">WFM Approved Only (Tool Ready)</option>
                  <option value="Active">All Non-Rejected (Pending + Approved)</option>
                  <option value="All">All Statuses</option>
                </select>
              </div>
            </div>

            {/* 1-Click Action Buttons */}
            <div className="flex flex-wrap items-center gap-2.5 border-t border-slate-100 dark:border-slate-800 pt-4">
              <button
                type="button"
                onClick={() => copyToClipboard(approvedTsv, 'tsv')}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-blue-700 transition-colors cursor-pointer"
              >
                <ClipboardCopy className="h-4 w-4 shrink-0" />
                <span>
                  {copiedMode === 'tsv'
                    ? 'Copied Approved TSV!'
                    : 'Copy Approved TSV for WFM Tool'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => copyToClipboard(emailDigestText, 'digest')}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Mail className="h-4 w-4 shrink-0" />
                <span>
                  {copiedMode === 'digest' ? 'Copied Email Digest!' : 'Copy Email Digest'}
                </span>
              </button>

              <button
                type="button"
                onClick={handleDownloadCsv}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Download className="h-4 w-4 shrink-0" />
                <span>Download CSV</span>
              </button>

              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Printer className="h-4 w-4 shrink-0" />
                <span>Print Weekly View</span>
              </button>
            </div>
          </section>

          {/* Printable / Tabular WFM Tool Output Preview */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  WFM Schedule Export ({exportFrom} to {exportTo})
                </h2>
                <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  Columns: Date · Agent ID · Agent Name · LOB · TL · Code · Status · Reason ({exportRequests.length} rows)
                </p>
              </div>
            </div>

            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                    <th className="py-2 pr-3 font-semibold">Date</th>
                    <th className="py-2 pr-3 font-semibold">Agent ID</th>
                    <th className="py-2 pr-3 font-semibold">Agent Name</th>
                    <th className="py-2 pr-3 font-semibold">LOB</th>
                    <th className="py-2 pr-3 font-semibold">TL</th>
                    <th className="py-2 pr-3 font-semibold">Code</th>
                    <th className="py-2 pr-3 font-semibold">Status</th>
                    <th className="py-2 font-semibold">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {exportRequests.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500 dark:text-slate-400">
                        No requests in the selected date range and status filter.
                      </td>
                    </tr>
                  ) : (
                    exportRequests.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                        <td className="py-2.5 pr-3 font-mono tabular-nums whitespace-nowrap">{r.date}</td>
                        <td className="py-2.5 pr-3 font-mono tabular-nums whitespace-nowrap">{r.agentId}</td>
                        <td className="py-2.5 pr-3 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">{r.agentName}</td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">{r.lobName}</td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">{r.teamLeader}</td>
                        <td className="py-2.5 pr-3 font-mono font-semibold whitespace-nowrap">{r.code}</td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">{r.status}</td>
                        <td className="py-2.5 text-slate-600 dark:text-slate-300">
                          {r.code === 'SWAP' && r.swapPartnerName
                            ? `Swap w/ ${r.swapPartnerName}${r.reason ? ` — ${r.reason}` : ''}`
                            : r.reason || '—'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Plain-Text Email Digest Preview */}
          <section className="no-print rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Email Digest Preview (Grouped by LOB &amp; Date)
            </h2>
            <pre className="mt-3 max-h-72 overflow-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
              {emailDigestText}
            </pre>
          </section>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 4: ACTIVE AGENT DIRECTORY & BULK PASTE/IMPORT                   */}
      {/* =================================================================== */}
      {subTab === 'directory' && (
        <div className="no-print space-y-5">
          {/* Toolbar */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Active Agent Directory
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {agents.filter((a) => a.active).length} active · {agents.length} total (scales cleanly to 500+ agents)
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowBulkModal((v) => !v)}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 transition-colors cursor-pointer"
                >
                  <Upload className="h-4 w-4" />
                  <span>{showBulkModal ? 'Hide Bulk Import' : 'Bulk Paste / Import'}</span>
                </button>
                <button
                  type="button"
                  disabled={seedingSample}
                  onClick={handleSeedSample}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <span>{seedingSample ? 'Loading...' : 'Load Sample Roster'}</span>
                </button>
              </div>
            </div>

            {/* Bulk Paste Panel */}
            {showBulkModal && (
              <div className="rounded-xl border border-blue-200 dark:border-blue-900 bg-slate-50/70 dark:bg-slate-900/60 p-4 space-y-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Bulk Paste Roster from Excel or Google Sheets
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Format per line (Tab or Comma separated):{' '}
                    <code className="font-mono text-slate-800 dark:text-slate-200">
                      Agent ID, Agent Name, LOB, TL[, Role]
                    </code>
                  </p>
                </div>

                <textarea
                  rows={6}
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  placeholder={`AG-1010\tElena Gomez\tASL\tMaria Santos\nAG-1011\tMarcus Chen\tPromo\tCarlos Rivera\nAG-1012\tNadia Benali\tFrance\tClaire Dubois`}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-3 font-mono text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
                />

                {parsedBulkRows.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        Parsed {parsedBulkRows.length} rows:{' '}
                        <strong className="text-emerald-600 dark:text-emerald-400">
                          {validBulkCount} valid
                        </strong>
                        {parsedBulkRows.length - validBulkCount > 0 && (
                          <span className="ml-2 text-rose-600 dark:text-rose-400 font-semibold">
                            · {parsedBulkRows.length - validBulkCount} with errors
                          </span>
                        )}
                      </span>
                      <button
                        type="button"
                        disabled={validBulkCount === 0 || importingBulk}
                        onClick={handleBulkImport}
                        className="min-h-[40px] rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors cursor-pointer"
                      >
                        {importingBulk
                          ? 'Importing...'
                          : `Import ${validBulkCount} Valid Agent(s)`}
                      </button>
                    </div>

                    <div className="max-h-44 overflow-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                      {parsedBulkRows.slice(0, 50).map((row) => (
                        <div
                          key={`${row.lineNumber}-${row.agentId}`}
                          className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 ${
                            row.error ? 'bg-rose-50/70 dark:bg-rose-950/30' : ''
                          }`}
                        >
                          <div className="font-mono tabular-nums">
                            <span className="text-slate-400 mr-2">L{row.lineNumber}</span>
                            <span className="font-semibold text-slate-900 dark:text-slate-100">{row.agentId || '—'}</span>
                            <span className="mx-1.5 text-slate-400">·</span>
                            <span className="font-sans">{row.agentName || '—'}</span>
                            <span className="mx-1.5 text-slate-400">·</span>
                            <span className="font-sans">{row.lobName || '—'}</span>
                            <span className="mx-1.5 text-slate-400">·</span>
                            <span className="font-sans">{row.teamLeader || '—'}</span>
                          </div>
                          {row.error ? (
                            <span className="text-rose-600 dark:text-rose-400 font-medium">{row.error}</span>
                          ) : (
                            <span className="text-emerald-600 dark:text-emerald-400 font-medium">Ready</span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Quick Single-Agent Add Form */}
            <form
              onSubmit={handleAddSingleAgent}
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 border-t border-slate-100 dark:border-slate-800 pt-4"
            >
              <input
                type="text"
                required
                maxLength={VALIDATION_LIMITS.AGENT_ID_MAX}
                value={newAgent.agentId}
                onChange={(e) => setNewAgent({ ...newAgent, agentId: e.target.value })}
                placeholder="Agent ID (e.g. AG-1050)"
                className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100"
              />
              <input
                type="text"
                required
                maxLength={VALIDATION_LIMITS.NAME_MAX}
                value={newAgent.agentName}
                onChange={(e) => setNewAgent({ ...newAgent, agentName: e.target.value })}
                placeholder="Agent Full Name"
                className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100"
              />
              <select
                value={newAgent.lobId}
                onChange={(e) => setNewAgent({ ...newAgent, lobId: e.target.value })}
                className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100"
              >
                {lobs.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                maxLength={VALIDATION_LIMITS.NAME_MAX}
                value={newAgent.teamLeader}
                onChange={(e) => setNewAgent({ ...newAgent, teamLeader: e.target.value })}
                placeholder="Team Leader Name"
                className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100"
              />
              <select
                value={newAgent.role}
                onChange={(e) => setNewAgent({ ...newAgent, role: e.target.value as UserRole })}
                className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="agent">Agent</option>
                <option value="tl">Team Leader</option>
                <option value="admin">WFM Admin</option>
              </select>
              <button
                type="submit"
                disabled={savingAgent}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-slate-900 dark:bg-slate-100 px-3 text-xs font-semibold text-white dark:text-slate-900 hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                <UserPlus className="h-3.5 w-3.5" />
                <span>{savingAgent ? 'Adding...' : 'Add Agent'}</span>
              </button>
            </form>
          </section>

          {/* Directory Table */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5">
            <div className="flex flex-col sm:flex-row gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={dirSearch}
                  onChange={(e) => setDirSearch(e.target.value)}
                  placeholder="Search directory by Agent ID, Name, LOB, or TL..."
                  className="min-h-[40px] w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 pl-9 pr-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <select
                value={dirLob}
                onChange={(e) => setDirLob(e.target.value)}
                className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="all">All LOBs</option>
                {lobs.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 pr-3 font-semibold">Agent ID</th>
                    <th className="py-2.5 pr-3 font-semibold">Agent Name</th>
                    <th className="py-2.5 pr-3 font-semibold">LOB</th>
                    <th className="py-2.5 pr-3 font-semibold">Team Leader</th>
                    <th className="py-2.5 pr-3 font-semibold">Role</th>
                    <th className="py-2.5 pr-3 font-semibold">Account</th>
                    <th className="py-2.5 text-right font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {filteredDirectory.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500 dark:text-slate-400">
                        No agents found. Use Bulk Paste / Import or Load Sample Roster above.
                      </td>
                    </tr>
                  ) : (
                    filteredDirectory.slice(0, dirPageSize).map((a) => (
                      <tr key={a.agentId} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                        <td className="py-2.5 pr-3 font-mono font-semibold text-blue-600 dark:text-blue-400 tabular-nums whitespace-nowrap">
                          {a.agentId}
                        </td>
                        <td className="py-2.5 pr-3 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {a.agentName}
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">{a.lobName}</td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">{a.teamLeader}</td>
                        <td className="py-2.5 pr-3 whitespace-nowrap capitalize">{a.role}</td>
                        <td className="py-2.5 pr-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {a.claimedUid ? 'Linked' : 'Unclaimed'}
                        </td>
                        <td className="py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await toggleAgentActive(a.agentId, !a.active);
                                onNotify(
                                  `${a.agentName} marked ${!a.active ? 'Active' : 'Inactive'}.`,
                                  'success'
                                );
                              } catch (err) {
                                onNotify(
                                  err instanceof Error ? err.message : 'Update failed.',
                                  'error'
                                );
                              }
                            }}
                            className={`text-xs font-semibold cursor-pointer ${
                              a.active
                                ? 'text-emerald-600 dark:text-emerald-400 hover:underline'
                                : 'text-slate-400 hover:underline'
                            }`}
                          >
                            {a.active ? 'Active' : 'Inactive'}
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {filteredDirectory.length > dirPageSize && (
              <div className="mt-4 text-center">
                <button
                  type="button"
                  onClick={() => setDirPageSize((n) => n + 100)}
                  className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 px-4 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Load more ({filteredDirectory.length - dirPageSize} remaining)
                </button>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
