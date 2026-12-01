import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckSquare,
  ClipboardCopy,
  Download,
  FileSpreadsheet,
  Mail,
  Megaphone,
  Pencil,
  Plus,
  Printer,
  Save,
  Search,
  SlidersHorizontal,
  Square,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  addWfmAdminEmail,
  adminUnlinkAgent,
  bulkImportAgents,
  bulkReviewRequestsAsWFM,
  deleteLobConfig,
  leaveWaitlist,
  promoteWaitlistEntry,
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
  getShiftOffBreakdown,
  getTodayISO,
  getWeekStartISO,
  parseBulkAgentsText,
  slugifyId,
} from '../lib/wfmEngine';
import {
  SHIFT_WINDOWS,
  type AgentProfile,
  type DailyQuota,
  type LobConfig,
  type ScheduleRequest,
  type ShiftWindow,
  type UserAccount,
  type UserRole,
  VALIDATION_LIMITS,
  type WaitlistEntry,
  type WfmSettings,
} from '../types/wfm';
import { AuditHistoryToggle } from './AuditHistoryToggle';

interface WfmAdminViewProps {
  account: UserAccount;
  lobs: LobConfig[];
  settings: WfmSettings;
  agents: AgentProfile[];
  requests: ScheduleRequest[];
  waitlist: WaitlistEntry[];
  quotaMap: Record<string, DailyQuota>;
  adminEmails: string[];
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

type AdminSubTab = 'queue' | 'quota' | 'export' | 'directory';
type QueueFilter = 'tl_approved' | 'pending' | 'waitlist' | 'approved' | 'rejected' | 'all';

const WEEKDAYS_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const WfmAdminView: React.FC<WfmAdminViewProps> = ({
  account,
  lobs,
  settings,
  agents,
  requests,
  waitlist,
  quotaMap,
  adminEmails,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<AdminSubTab>('queue');

  // --- Approval Queue state ---
  const [queueFilter, setQueueFilter] = useState<QueueFilter>('tl_approved');
  const [queueLob, setQueueLob] = useState('all');
  const [queueSearch, setQueueSearch] = useState('');
  const [wfmNotes, setWfmNotes] = useState<Record<string, string>>({});
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [selectedReqIds, setSelectedReqIds] = useState<string[]>([]);
  const [bulkWfmNote, setBulkWfmNote] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [promotingId, setPromotingId] = useState<string | null>(null);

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
    announcement: settings.announcement ?? '',
  });
  const [savingRules, setSavingRules] = useState(false);
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [savingAdminEmail, setSavingAdminEmail] = useState(false);
  const [unlinkingAgentId, setUnlinkingAgentId] = useState<string | null>(null);

  useEffect(() => {
    setRulesDraft({
      cutoffDaysBeforeWeekStart: settings.cutoffDaysBeforeWeekStart,
      weekStartDay: settings.weekStartDay,
      maxReqOffPerWeek: settings.maxReqOffPerWeek,
      maxReqOffPerMonth: settings.maxReqOffPerMonth,
      weekendFairnessWindowDays: settings.weekendFairnessWindowDays,
      weekendFairnessThreshold: settings.weekendFairnessThreshold,
      announcement: settings.announcement ?? '',
    });
  }, [
    settings.cutoffDaysBeforeWeekStart,
    settings.weekStartDay,
    settings.maxReqOffPerWeek,
    settings.maxReqOffPerMonth,
    settings.weekendFairnessWindowDays,
    settings.weekendFairnessThreshold,
    settings.announcement,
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

  const [editingAgentId, setEditingAgentId] = useState<string | null>(null);
  const [newAgent, setNewAgent] = useState({
    agentId: '',
    agentName: '',
    lobId: lobs[0]?.id ?? 'asl',
    teamLeader: '',
    role: 'agent' as UserRole,
    shift: 'AM' as ShiftWindow,
    alBalance: 12,
    slBalance: 10,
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

  const waitingCount = useMemo(
    () => waitlist.filter((w) => w.status === 'Waiting').length,
    [waitlist]
  );

  // =========================================================================
  // 1. APPROVAL QUEUE LOGIC
  // =========================================================================

  const queueItems = useMemo(() => {
    if (queueFilter === 'waitlist') return [];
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

  const waitlistPositionMap = useMemo(() => {
    const grouped = new Map<string, WaitlistEntry[]>();
    for (const w of waitlist) {
      if (w.status !== 'Waiting') continue;
      const key = `${w.lobId}_${w.date}`;
      const list = grouped.get(key) ?? [];
      list.push(w);
      grouped.set(key, list);
    }
    const posMap = new Map<string, number>();
    for (const list of grouped.values()) {
      list.sort((a, b) => (a.createdAt?.seconds ?? 0) - (b.createdAt?.seconds ?? 0));
      list.forEach((entry, idx) => posMap.set(entry.id, idx + 1));
    }
    return posMap;
  }, [waitlist]);

  const waitingList = useMemo(() => {
    const q = queueSearch.trim().toLowerCase();
    return waitlist
      .filter((w) => w.status === 'Waiting')
      .filter((w) => queueLob === 'all' || w.lobId === queueLob)
      .filter((w) => {
        if (!q) return true;
        return (
          w.agentName.toLowerCase().includes(q) ||
          w.agentId.toLowerCase().includes(q) ||
          w.teamLeader.toLowerCase().includes(q) ||
          w.date.includes(q) ||
          w.code.toLowerCase().includes(q)
        );
      })
      .sort((a, b) =>
        a.date !== b.date
          ? a.date.localeCompare(b.date)
          : (a.createdAt?.seconds ?? 0) - (b.createdAt?.seconds ?? 0)
      );
  }, [waitlist, queueLob, queueSearch]);

  const visibleSelectedReqs = useMemo(
    () => queueItems.filter((r) => selectedReqIds.includes(r.id)),
    [queueItems, selectedReqIds]
  );

  const toggleSelectReq = (id: string) => {
    setSelectedReqIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleSelectAllVisible = () => {
    if (visibleSelectedReqs.length === queueItems.length) {
      setSelectedReqIds([]);
    } else {
      setSelectedReqIds(queueItems.map((r) => r.id));
    }
  };

  const handleBulkWfmDecision = async (decision: 'WFM Approved' | 'Rejected') => {
    const targets = visibleSelectedReqs.filter((r) =>
      decision === 'WFM Approved' ? r.status !== 'WFM Approved' : r.status !== 'Rejected'
    );
    if (targets.length === 0) return;

    setBulkBusy(true);
    try {
      const res = await bulkReviewRequestsAsWFM({
        requests: targets,
        decision,
        note: bulkWfmNote,
        reviewerName: account.agentName || account.displayName || 'WFM Admin',
      });
      onNotify(
        `${decision === 'WFM Approved' ? 'WFM Approved' : 'Rejected'} ${res.succeeded} request(s)${
          res.failed > 0 ? ` (${res.failed} skipped)` : ''
        }.`,
        res.succeeded > 0 ? 'success' : 'error'
      );
      setSelectedReqIds([]);
      setBulkWfmNote('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Bulk action failed.', 'error');
    } finally {
      setBulkBusy(false);
    }
  };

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
      setSelectedReqIds((prev) => prev.filter((id) => id !== req.id));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'WFM action failed.', 'error');
    } finally {
      setReviewingId(null);
    }
  };

  const handlePromoteWaitlist = async (entry: WaitlistEntry) => {
    const lob = lobById.get(entry.lobId);
    if (!lob) {
      onNotify(`LOB "${entry.lobName}" not found.`, 'error');
      return;
    }
    setPromotingId(entry.id);
    try {
      await promoteWaitlistEntry({
        entry,
        lob,
        reviewerName: account.agentName || account.displayName || 'WFM Admin',
      });
      onNotify(
        `Promoted ${entry.agentName} (${entry.date} · ${entry.code}) from waitlist and WFM Approved.`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not promote waitlist entry.', 'error');
    } finally {
      setPromotingId(null);
    }
  };

  const handleDismissWaitlist = async (entry: WaitlistEntry) => {
    setPromotingId(entry.id);
    try {
      await leaveWaitlist(entry.id);
      onNotify(`Removed ${entry.agentName} (${entry.date}) from waitlist.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not dismiss waitlist entry.', 'error');
    } finally {
      setPromotingId(null);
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
    const existing = agents.find(
      (a) => a.agentId.toLowerCase() === newAgent.agentId.trim().toLowerCase()
    );
    setSavingAgent(true);
    try {
      await upsertAgentProfile({
        agentId: newAgent.agentId,
        agentName: newAgent.agentName,
        lobId: matchedLob.id,
        lobName: matchedLob.name,
        teamLeader: newAgent.teamLeader,
        teamLeaderUid: existing?.teamLeaderUid ?? '',
        role: newAgent.role,
        shift: newAgent.shift,
        alBalance: newAgent.alBalance,
        slBalance: newAgent.slBalance,
        claimedUid: existing?.claimedUid ?? '',
        active: existing ? existing.active : true,
      });
      onNotify(
        editingAgentId
          ? `Updated ${newAgent.agentName} (${newAgent.agentId}).`
          : `Added ${newAgent.agentName} (${newAgent.agentId}).`,
        'success'
      );
      setEditingAgentId(null);
      setNewAgent((prev) => ({
        ...prev,
        agentId: '',
        agentName: '',
        shift: 'AM',
        alBalance: 12,
        slBalance: 10,
      }));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save agent.', 'error');
    } finally {
      setSavingAgent(false);
    }
  };

  const startEditAgent = (a: AgentProfile) => {
    setEditingAgentId(a.agentId);
    setNewAgent({
      agentId: a.agentId,
      agentName: a.agentName,
      lobId: a.lobId,
      teamLeader: a.teamLeader,
      role: a.role,
      shift: a.shift ?? 'AM',
      alBalance: typeof a.alBalance === 'number' ? a.alBalance : 12,
      slBalance: typeof a.slBalance === 'number' ? a.slBalance : 10,
    });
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

  const inputClass =
    'min-h-[42px] w-full rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-white/[0.03] px-3 text-xs text-zinc-950 dark:text-zinc-100 placeholder:text-zinc-400 focus:border-zinc-400 dark:focus:border-white/25 focus:bg-white dark:focus:bg-[#171A24] focus:outline-none transition-colors';

  return (
    <div className="space-y-6 pb-8">
      {/* Top KPI Strip + Sub-Navigation (Hidden on print) */}
      <section className="no-print rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#12141C] p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-[-0.025em] text-zinc-950 dark:text-zinc-50">
              WFM Operations Console
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
              <span>
                Active LOBs{' '}
                <strong className="font-mono font-semibold text-zinc-950 dark:text-zinc-100">
                  {lobs.filter((l) => l.active).length}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Configured HC{' '}
                <strong className="font-mono font-semibold text-zinc-950 dark:text-zinc-100">
                  {totalHeadcount}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Directory{' '}
                <strong className="font-mono font-semibold text-zinc-950 dark:text-zinc-100">
                  {agents.filter((a) => a.active).length}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Awaiting WFM{' '}
                <strong className="font-mono font-semibold text-blue-600 dark:text-blue-400">
                  {tlApprovedCount}
                </strong>
              </span>
              {waitingCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    Waitlist{' '}
                    <strong className="font-mono font-semibold text-amber-600 dark:text-amber-400">
                      {waitingCount}
                    </strong>
                  </span>
                </>
              )}
            </div>
          </div>

          {/* 4-Tab Sub-Navigation */}
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar rounded-xl bg-zinc-100 dark:bg-white/[0.05] p-1">
            {(
              [
                ['queue', `Queue (${tlApprovedCount + waitingCount})`, Check],
                ['quota', 'Quota Engine', SlidersHorizontal],
                ['export', 'Export & Digest', FileSpreadsheet],
                ['directory', `Directory (${agents.length})`, Users],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                onClick={() => setSubTab(key)}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                  subTab === key
                    ? 'bg-white dark:bg-[#1E212E] text-zinc-950 dark:text-zinc-50 shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                    : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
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
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#12141C] p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar rounded-xl bg-zinc-100 dark:bg-white/[0.05] p-1">
              {(
                [
                  ['tl_approved', `TL Approved (${tlApprovedCount})`],
                  ['pending', `Pending TL (${pendingAllCount})`],
                  ['waitlist', `Waitlist (${waitingCount})`],
                  ['approved', 'WFM Approved'],
                  ['rejected', 'Rejected'],
                  ['all', 'All'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setQueueFilter(key);
                    setSelectedReqIds([]);
                  }}
                  className={`min-h-[34px] rounded-lg px-2.5 py-1.5 text-xs font-medium transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                    queueFilter === key
                      ? 'bg-white dark:bg-[#1E212E] text-zinc-950 dark:text-zinc-50 shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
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
                className="min-h-[40px] rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-white/[0.03] px-3 text-xs text-zinc-950 dark:text-zinc-100 focus:border-zinc-400 dark:focus:border-white/25 focus:outline-none"
              >
                <option value="all">All LOBs</option>
                {lobs.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>

              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                <input
                  type="text"
                  value={queueSearch}
                  onChange={(e) => setQueueSearch(e.target.value)}
                  placeholder="Search agent, TL, date…"
                  className="min-h-[40px] w-full sm:w-56 rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-white/[0.03] pl-9 pr-3 text-xs text-zinc-950 dark:text-zinc-100 placeholder:text-zinc-400 focus:border-zinc-400 dark:focus:border-white/25 focus:bg-white dark:focus:bg-[#171A24] focus:outline-none transition-colors"
                />
              </div>
            </div>
          </div>

          {queueFilter === 'waitlist' ? (
            waitingList.length === 0 ? (
              <div className="rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#12141C] py-14 px-4 text-center shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                <p className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  No agents on the standby waitlist
                </p>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  When an agent taps a full date and joins the waitlist, their timestamped standby entry appears here in FIFO order.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {waitingList.map((entry) => {
                  const pos = waitlistPositionMap.get(entry.id) ?? 1;
                  const lob = lobById.get(entry.lobId);
                  const quota = quotaMap[`${entry.lobId}_${entry.date}`];
                  const maxSlots = lob ? calculateDailyCap(lob, entry.date) : quota?.maxSlots ?? 0;
                  const usedSlots = quota?.usedSlots ?? 0;
                  const hasOpenSlot = maxSlots > 0 && usedSlots < maxSlots;
                  const isBusy = promotingId === entry.id;

                  return (
                    <article
                      key={entry.id}
                      className="rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#12141C] p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
                    >
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                            <span className="font-mono text-xs font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                              #{pos} in queue
                            </span>
                            <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
                            <span className="font-mono text-sm font-semibold text-zinc-950 dark:text-zinc-50 tabular-nums">
                              {entry.date}
                            </span>
                            <span className="text-xs text-zinc-500 dark:text-zinc-400">
                              {formatHumanDate(entry.date)}
                            </span>
                            <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
                            <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">
                              {entry.code}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-zinc-600 dark:text-zinc-300">
                            <span className="font-semibold text-zinc-950 dark:text-zinc-100">
                              {entry.agentName}
                            </span>
                            <span className="font-mono text-zinc-500 tabular-nums">{entry.agentId}</span>
                            <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
                            <span>{entry.lobName}</span>
                            <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
                            <span className="font-mono">{entry.shift}</span>
                            <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
                            <span>TL {entry.teamLeader}</span>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                            <span>
                              LOB Slots{' '}
                              <strong
                                className={`font-mono ${
                                  hasOpenSlot
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-amber-600 dark:text-amber-400'
                                }`}
                              >
                                {usedSlots}/{maxSlots}
                              </strong>
                              {hasOpenSlot ? ' (Slot available)' : ' (Over-cap promotion)'}
                            </span>
                            {entry.reason && <span>Reason: {entry.reason}</span>}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handlePromoteWaitlist(entry)}
                            className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-zinc-950 dark:bg-white px-4 py-2 text-xs font-semibold text-white dark:text-zinc-950 hover:opacity-90 active:scale-[0.98] disabled:opacity-45 transition-all duration-150 cursor-pointer whitespace-nowrap"
                          >
                            <ArrowUpRight className="h-4 w-4" />
                            <span>{isBusy ? 'Promoting…' : 'Promote & Approve'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleDismissWaitlist(entry)}
                            className="inline-flex min-h-[42px] items-center justify-center gap-1 rounded-xl bg-rose-50 dark:bg-rose-500/10 px-3.5 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-500/20 disabled:opacity-45 transition-colors cursor-pointer"
                          >
                            <X className="h-3.5 w-3.5" />
                            <span>Dismiss</span>
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )
          ) : queueItems.length === 0 ? (
            <div className="rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#12141C] py-14 px-4 text-center shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
              <p className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                No requests match this filter
              </p>
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                Switch filter tabs above or load sample roster data in the Directory tab to test the full flow.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {/* Bulk Action Bar */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#12141C] px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                <button
                  type="button"
                  onClick={toggleSelectAllVisible}
                  className="inline-flex items-center gap-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:text-zinc-950 dark:hover:text-white cursor-pointer"
                >
                  {visibleSelectedReqs.length === queueItems.length && queueItems.length > 0 ? (
                    <CheckSquare className="h-4 w-4 text-zinc-950 dark:text-white" />
                  ) : (
                    <Square className="h-4 w-4 text-zinc-400" />
                  )}
                  <span className="tabular-nums">
                    {visibleSelectedReqs.length > 0
                      ? `${visibleSelectedReqs.length} of ${queueItems.length} selected`
                      : `Select all visible (${queueItems.length})`}
                  </span>
                </button>

                {visibleSelectedReqs.length > 0 && (
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <input
                      type="text"
                      maxLength={VALIDATION_LIMITS.NOTE_MAX}
                      value={bulkWfmNote}
                      onChange={(e) => setBulkWfmNote(e.target.value)}
                      placeholder="Optional bulk WFM note…"
                      className="min-h-[38px] sm:w-56 rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-white/[0.03] px-3 text-xs text-zinc-950 dark:text-zinc-100 placeholder:text-zinc-400 focus:border-zinc-400 dark:focus:border-white/25 focus:outline-none"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={bulkBusy}
                        onClick={() => handleBulkWfmDecision('WFM Approved')}
                        className="flex-1 sm:flex-initial inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-zinc-950 dark:bg-white px-3.5 text-xs font-semibold text-white dark:text-zinc-950 hover:opacity-90 disabled:opacity-45 transition-opacity cursor-pointer whitespace-nowrap"
                      >
                        <Check className="h-3.5 w-3.5" />
                        <span>{bulkBusy ? 'Working…' : `WFM Approve (${visibleSelectedReqs.length})`}</span>
                      </button>
                      <button
                        type="button"
                        disabled={bulkBusy}
                        onClick={() => handleBulkWfmDecision('Rejected')}
                        className="flex-1 sm:flex-initial inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 px-3.5 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-500/20 disabled:opacity-45 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <X className="h-3.5 w-3.5" />
                        <span>Reject</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {queueItems.map((req) => {
                const fairness = calculateAgentFairness(req.agentId, requests, settings, todayISO);
                const lob = lobById.get(req.lobId);
                const quota = quotaMap[`${req.lobId}_${req.date}`];
                const maxSlots = lob ? calculateDailyCap(lob, req.date) : quota?.maxSlots ?? 0;
                const usedSlots = quota?.usedSlots ?? 0;
                const shiftWindow: ShiftWindow = req.shift ?? 'AM';
                const shiftOff = getShiftOffBreakdown(req.date, req.lobId, requests, req.id);
                const sameShiftOff = shiftOff[shiftWindow];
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
                if (req.code !== 'SWAP' && sameShiftOff >= 2) {
                  warnings.push(
                    `Shift concentration: ${sameShiftOff} other ${shiftWindow} shift agent(s) off in ${req.lobName}`
                  );
                }
                if (sameTeamSameDate >= 2) {
                  warnings.push(`Team overlap: ${sameTeamSameDate} other teammates off on ${req.date}`);
                }
                if (req.code === 'SWAP' && req.swapPartnerStatus === 'Pending') {
                  warnings.push(`Awaiting swap partner confirmation from ${req.swapPartnerName || 'partner'}`);
                }
                if (lob?.blackoutDates.includes(req.date)) {
                  warnings.push(`Date is marked as a blackout date for ${lob.name}`);
                }

                const isBusy = reviewingId === req.id;
                const isSelected = selectedReqIds.includes(req.id);

                return (
                  <article
                    key={req.id}
                    className={`rounded-2xl border bg-white dark:bg-[#12141C] p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-colors ${
                      isSelected
                        ? 'border-zinc-900 dark:border-white/40'
                        : 'border-zinc-200/80 dark:border-white/[0.08]'
                    }`}
                  >
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-5">
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => toggleSelectReq(req.id)}
                          aria-label={`Select request for ${req.agentName} on ${req.date}`}
                          className="mt-0.5 shrink-0 text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                        >
                          {isSelected ? (
                            <CheckSquare className="h-4 w-4 text-zinc-950 dark:text-white" />
                          ) : (
                            <Square className="h-4 w-4" />
                          )}
                        </button>

                        <div className="min-w-0 flex-1 space-y-2.5">
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                            <span className="font-mono text-sm font-semibold text-zinc-950 dark:text-zinc-50 tabular-nums">
                              {req.date}
                            </span>
                            <span className="text-xs text-zinc-500 dark:text-zinc-400">
                              {formatHumanDate(req.date)}
                            </span>
                            <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
                            <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">
                              {req.code}
                            </span>
                            <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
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

                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-zinc-600 dark:text-zinc-300">
                            <span className="font-semibold text-zinc-950 dark:text-zinc-100">
                              {req.agentName}
                            </span>
                            <span className="font-mono text-zinc-500 tabular-nums">{req.agentId}</span>
                            <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
                            <span>{req.lobName}</span>
                            <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
                            <span className="font-mono text-zinc-700 dark:text-zinc-200">{shiftWindow}</span>
                            <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
                            <span>TL {req.teamLeader}</span>
                          </div>

                          {/* Fairness, Shift Coverage & Slot Telemetry Line */}
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                            <span>
                              Fairness{' '}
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
                              YTD REQ OFF{' '}
                              <strong className="font-mono text-zinc-800 dark:text-zinc-200">
                                {fairness.yearlyReqOffApproved}
                              </strong>
                            </span>
                            <span>
                              YTD Weekends{' '}
                              <strong className="font-mono text-zinc-800 dark:text-zinc-200">
                                {fairness.yearlyWeekendApproved}
                              </strong>
                            </span>
                            <span>
                              LOB Slots{' '}
                              <strong className="font-mono text-zinc-800 dark:text-zinc-200">
                                {usedSlots}/{maxSlots}
                              </strong>
                            </span>
                            <span>
                              Shift off{' '}
                              <strong className="font-mono text-zinc-800 dark:text-zinc-200">
                                AM {shiftOff.AM} · Mid {shiftOff.Mid} · Night {shiftOff.Night}
                              </strong>
                            </span>
                          </div>

                          {(req.swapPartnerName || req.reason || req.tlNote) && (
                            <div className="text-xs text-zinc-600 dark:text-zinc-300 space-y-0.5">
                              {req.swapPartnerName && (
                                <p>
                                  Swap Partner:{' '}
                                  <strong className="font-medium text-zinc-900 dark:text-zinc-100">
                                    {req.swapPartnerName}
                                  </strong>
                                  {req.swapPartnerStatus && req.swapPartnerStatus !== 'N/A' && (
                                    <span
                                      className={`ml-2 font-semibold ${
                                        req.swapPartnerStatus === 'Accepted'
                                          ? 'text-emerald-600 dark:text-emerald-400'
                                          : req.swapPartnerStatus === 'Declined'
                                          ? 'text-rose-600 dark:text-rose-400'
                                          : 'text-amber-600 dark:text-amber-400'
                                      }`}
                                    >
                                      ·{' '}
                                      {req.swapPartnerStatus === 'Accepted'
                                        ? 'Partner Confirmed'
                                        : req.swapPartnerStatus === 'Declined'
                                        ? 'Partner Declined'
                                        : 'Awaiting Partner'}
                                    </span>
                                  )}
                                </p>
                              )}
                              {req.reason && <p>Reason: {req.reason}</p>}
                              {req.tlNote && (
                                <p className="text-zinc-500 dark:text-zinc-400">
                                  TL Note ({req.tlReviewedBy || req.teamLeader}): {req.tlNote}
                                </p>
                              )}
                            </div>
                          )}

                          {warnings.length > 0 && (
                            <div className="flex flex-col gap-1 rounded-xl bg-amber-50/90 dark:bg-amber-500/[0.09] px-3.5 py-2.5 text-xs text-amber-950 dark:text-amber-200">
                              {warnings.map((w) => (
                                <div key={w} className="flex items-center gap-1.5">
                                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                                  <span>{w}</span>
                                </div>
                              ))}
                            </div>
                          )}

                          <AuditHistoryToggle entries={req.auditLog} />
                        </div>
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
                          placeholder="Optional WFM note…"
                          className={inputClass}
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            disabled={isBusy || bulkBusy || req.status === 'WFM Approved'}
                            onClick={() => handleWfmDecision(req, 'WFM Approved')}
                            className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-zinc-950 dark:bg-white px-3 py-2 text-xs font-semibold text-white dark:text-zinc-950 hover:opacity-90 active:scale-[0.98] disabled:opacity-40 transition-all duration-150 cursor-pointer"
                          >
                            <Check className="h-4 w-4" />
                            <span>{req.status === 'WFM Approved' ? 'Approved' : 'WFM Approve'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy || bulkBusy || req.status === 'Rejected'}
                            onClick={() => handleWfmDecision(req, 'Rejected')}
                            className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-500/20 active:scale-[0.98] disabled:opacity-40 transition-all duration-150 cursor-pointer"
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
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold tracking-[-0.015em] text-zinc-950 dark:text-zinc-50">
                  LOB Headcount &amp; Daily Caps
                </h2>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  floor(Active HC × Quota %) unless a manual slot override is set.
                </p>
              </div>
              <button
                type="button"
                onClick={openNewLobEditor}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-zinc-950 dark:bg-white px-3.5 py-2 text-xs font-semibold text-white dark:text-zinc-950 hover:opacity-90 active:scale-[0.98] transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                <span>Add LOB</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {lobs.map((lob) => {
                const weekdayCap = calculateDailyCap(lob, '2026-12-07');
                const weekendCap = calculateDailyCap(lob, '2026-12-12');
                const rosterCount = agents.filter((a) => a.lobId === lob.id && a.active).length;

                return (
                  <div
                    key={lob.id}
                    className="rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#12141C] p-5 flex flex-col justify-between shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="text-base font-semibold tracking-[-0.015em] text-zinc-950 dark:text-zinc-50">
                            {lob.name}
                          </h3>
                          <p className="font-mono text-[11px] text-zinc-500 tabular-nums">
                            {lob.id} · {rosterCount} in directory
                          </p>
                        </div>
                        <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400 tabular-nums">
                          {lob.activeHeadcount} HC
                        </span>
                      </div>

                      <div className="mt-4 grid grid-cols-2 gap-3 border-t border-zinc-100 dark:border-white/[0.06] pt-3.5 text-xs tabular-nums">
                        <div>
                          <span className="text-zinc-500 dark:text-zinc-400">Weekday Cap</span>
                          <p className="mt-0.5 font-mono text-sm font-semibold text-zinc-950 dark:text-zinc-100">
                            {weekdayCap} / day
                          </p>
                          <span className="text-[11px] text-zinc-400">
                            {lob.weekdaySlotOverride >= 0
                              ? 'Manual override'
                              : `${lob.weekdayQuotaPct}% of HC`}
                          </span>
                        </div>
                        <div>
                          <span className="text-zinc-500 dark:text-zinc-400">Weekend Cap</span>
                          <p className="mt-0.5 font-mono text-sm font-semibold text-zinc-950 dark:text-zinc-100">
                            {weekendCap} / day
                          </p>
                          <span className="text-[11px] text-zinc-400">
                            {lob.weekendSlotOverride >= 0
                              ? 'Manual override'
                              : `${lob.weekendQuotaPct}% of HC`}
                          </span>
                        </div>
                      </div>

                      <p className="mt-3 text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                        Blackout Dates: {lob.blackoutDates.length > 0 ? lob.blackoutDates.join(', ') : 'None'}
                      </p>
                    </div>

                    <div className="mt-4 flex items-center gap-2 border-t border-zinc-100 dark:border-white/[0.06] pt-3.5">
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
                        className="flex-1 min-h-[38px] rounded-xl border border-zinc-200/80 dark:border-white/[0.1] px-3 py-1.5 text-xs font-semibold text-zinc-800 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/[0.04] transition-colors cursor-pointer"
                      >
                        Configure
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteLob(lob)}
                        className="flex h-[38px] w-[38px] items-center justify-center rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition-colors cursor-pointer"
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
                className="rounded-2xl border border-zinc-300 dark:border-white/[0.16] bg-white dark:bg-[#12141C] p-5 space-y-4 shadow-sm"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                    {editingLob.id ? `Edit LOB: ${editingLob.name}` : 'Create New LOB'}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setEditingLob(null)}
                    className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/[0.06] cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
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
                      className={`mt-1 ${inputClass}`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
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
                      className={`mt-1 font-mono tabular-nums ${inputClass}`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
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
                      className={`mt-1 font-mono tabular-nums ${inputClass}`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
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
                      className={`mt-1 font-mono tabular-nums ${inputClass}`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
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
                      className={`mt-1 font-mono tabular-nums ${inputClass}`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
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
                      className={`mt-1 font-mono tabular-nums ${inputClass}`}
                    />
                  </div>
                </div>

                {/* Blackout Dates Editor */}
                <div>
                  <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                    Blackout Dates (locked on calendar &amp; database rules)
                  </label>
                  <div className="mt-1.5 flex gap-2">
                    <input
                      type="date"
                      value={newBlackoutDate}
                      onChange={(e) => setNewBlackoutDate(e.target.value)}
                      className={`flex-1 font-mono ${inputClass}`}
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
                      className="min-h-[42px] rounded-xl border border-zinc-200/80 dark:border-white/[0.1] px-3.5 text-xs font-semibold text-zinc-800 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/[0.04] whitespace-nowrap cursor-pointer"
                    >
                      Add Date
                    </button>
                  </div>
                  {editingLob.blackoutDates.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {editingLob.blackoutDates.map((d) => (
                        <span
                          key={d}
                          className="inline-flex items-center gap-1 rounded-lg bg-zinc-100 dark:bg-white/[0.07] px-2.5 py-1 font-mono text-[11px] text-zinc-800 dark:text-zinc-200 tabular-nums"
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
                            className="text-zinc-400 hover:text-rose-500 cursor-pointer"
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
                    className="min-h-[42px] rounded-xl border border-zinc-200/80 dark:border-white/[0.1] px-4 text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-white/[0.04] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingLob}
                    className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-zinc-950 dark:bg-white px-5 text-xs font-semibold text-white dark:text-zinc-950 hover:opacity-90 disabled:opacity-50 cursor-pointer"
                  >
                    <Save className="h-4 w-4" />
                    <span>{savingLob ? 'Saving…' : 'Save LOB'}</span>
                  </button>
                </div>
              </form>
            )}
          </section>

          {/* Right: Global Cutoff, REQ OFF Limits & Fairness Settings */}
          <section className="lg:col-span-5 rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#12141C] p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            <h2 className="text-base font-semibold tracking-[-0.015em] text-zinc-950 dark:text-zinc-50">
              Global Cutoff &amp; Fairness Rules
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              Applied live to every LOB calendar and the WFM Approval Queue.
            </p>

            <form onSubmit={handleSaveRules} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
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
                  className={`mt-1 font-mono tabular-nums ${inputClass}`}
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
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
                  className={`mt-1 ${inputClass}`}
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
                  <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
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
                    className={`mt-1 font-mono tabular-nums ${inputClass}`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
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
                    className={`mt-1 font-mono tabular-nums ${inputClass}`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                    Weekend Window (days)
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
                    className={`mt-1 font-mono tabular-nums ${inputClass}`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                    Flag After X Weekends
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
                    className={`mt-1 font-mono tabular-nums ${inputClass}`}
                  />
                </div>
              </div>

              <div className="border-t border-zinc-100 dark:border-white/[0.06] pt-4">
                <div className="flex items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    <Megaphone className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                    <span>WFM Notice Banner (Optional)</span>
                  </label>
                  {rulesDraft.announcement.trim().length > 0 && (
                    <button
                      type="button"
                      onClick={() => setRulesDraft({ ...rulesDraft, announcement: '' })}
                      className="text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <textarea
                  rows={2}
                  maxLength={VALIDATION_LIMITS.ANNOUNCEMENT_MAX}
                  value={rulesDraft.announcement}
                  onChange={(e) =>
                    setRulesDraft({
                      ...rulesDraft,
                      announcement: e.target.value,
                    })
                  }
                  placeholder="e.g. Week 50 cutoff is Thu 6 PM — Holiday blackout Dec 24–26"
                  className="mt-1.5 w-full rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-white/[0.03] px-3 py-2 text-xs text-zinc-950 dark:text-zinc-100 placeholder:text-zinc-400 focus:border-zinc-400 dark:focus:border-white/25 focus:bg-white dark:focus:bg-[#171A24] focus:outline-none transition-colors"
                />
                <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                  Pinned at the top of Agent, TL, and WFM workspaces when non-empty.
                </p>
              </div>

              <button
                type="submit"
                disabled={savingRules}
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-zinc-950 dark:bg-white px-4 py-2.5 text-sm font-semibold text-white dark:text-zinc-950 hover:opacity-90 active:scale-[0.99] disabled:opacity-50 transition-all duration-150 cursor-pointer"
              >
                <Save className="h-4 w-4" />
                <span>{savingRules ? 'Saving Rules…' : 'Save WFM Rules'}</span>
              </button>
            </form>

            {/* Delegated WFM Admin Accounts */}
            <div className="mt-6 border-t border-zinc-100 dark:border-white/[0.06] pt-5">
              <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                WFM Admin Google Accounts
              </h3>
              <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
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
                  className={`flex-1 ${inputClass}`}
                />
                <button
                  type="submit"
                  disabled={savingAdminEmail}
                  className="min-h-[42px] rounded-xl bg-zinc-950 dark:bg-white px-4 text-xs font-semibold text-white dark:text-zinc-950 hover:opacity-90 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  {savingAdminEmail ? 'Adding…' : 'Add Admin'}
                </button>
              </form>

              {adminEmails.length > 0 && (
                <div className="mt-3 divide-y divide-zinc-100 dark:divide-white/[0.06] rounded-xl bg-zinc-50 dark:bg-white/[0.03]">
                  {adminEmails.map((email) => (
                    <div
                      key={email}
                      className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                    >
                      <span className="font-mono text-zinc-700 dark:text-zinc-200 truncate">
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
          <section className="no-print rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#12141C] p-5 sm:p-6 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                  From Date
                </label>
                <input
                  type="date"
                  value={exportFrom}
                  onChange={(e) => setExportFrom(e.target.value)}
                  className={`mt-1 font-mono ${inputClass}`}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                  To Date
                </label>
                <input
                  type="date"
                  value={exportTo}
                  onChange={(e) => setExportTo(e.target.value)}
                  className={`mt-1 font-mono ${inputClass}`}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                  LOB Scope
                </label>
                <select
                  value={exportLob}
                  onChange={(e) => setExportLob(e.target.value)}
                  className={`mt-1 ${inputClass}`}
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
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                  Status Filter
                </label>
                <select
                  value={exportStatus}
                  onChange={(e) =>
                    setExportStatus(e.target.value as 'WFM Approved' | 'Active' | 'All')
                  }
                  className={`mt-1 ${inputClass}`}
                >
                  <option value="WFM Approved">WFM Approved Only (Tool Ready)</option>
                  <option value="Active">All Non-Rejected (Pending + Approved)</option>
                  <option value="All">All Statuses</option>
                </select>
              </div>
            </div>

            {/* 1-Click Action Buttons */}
            <div className="flex flex-wrap items-center gap-2.5 border-t border-zinc-100 dark:border-white/[0.06] pt-4">
              <button
                type="button"
                onClick={() => copyToClipboard(approvedTsv, 'tsv')}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-zinc-950 dark:bg-white px-4 py-2.5 text-xs font-semibold text-white dark:text-zinc-950 hover:opacity-90 active:scale-[0.98] transition-all duration-150 cursor-pointer"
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
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-zinc-200/80 dark:border-white/[0.1] px-4 py-2.5 text-xs font-semibold text-zinc-800 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/[0.04] transition-colors cursor-pointer"
              >
                <Mail className="h-4 w-4 shrink-0" />
                <span>
                  {copiedMode === 'digest' ? 'Copied Email Digest!' : 'Copy Email Digest'}
                </span>
              </button>

              <button
                type="button"
                onClick={handleDownloadCsv}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-zinc-200/80 dark:border-white/[0.1] px-4 py-2.5 text-xs font-semibold text-zinc-800 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/[0.04] transition-colors cursor-pointer"
              >
                <Download className="h-4 w-4 shrink-0" />
                <span>Download CSV</span>
              </button>

              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-zinc-200/80 dark:border-white/[0.1] px-4 py-2.5 text-xs font-semibold text-zinc-800 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/[0.04] transition-colors cursor-pointer"
              >
                <Printer className="h-4 w-4 shrink-0" />
                <span>Print Weekly View</span>
              </button>
            </div>
          </section>

          {/* Printable / Tabular WFM Tool Output Preview */}
          <section className="rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#12141C] p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 border-b border-zinc-100 dark:border-white/[0.06]">
              <div>
                <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  WFM Schedule Export ({exportFrom} to {exportTo})
                </h2>
                <p className="mt-0.5 font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                  Date · Agent ID · Agent Name · LOB · TL · Code · Status · Reason ({exportRequests.length} rows)
                </p>
              </div>
            </div>

            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-zinc-200/80 dark:border-white/[0.08] text-zinc-500 dark:text-zinc-400">
                    <th className="py-2.5 pr-3 font-medium">Date</th>
                    <th className="py-2.5 pr-3 font-medium">Agent ID</th>
                    <th className="py-2.5 pr-3 font-medium">Agent Name</th>
                    <th className="py-2.5 pr-3 font-medium">LOB</th>
                    <th className="py-2.5 pr-3 font-medium">TL</th>
                    <th className="py-2.5 pr-3 font-medium">Code</th>
                    <th className="py-2.5 pr-3 font-medium">Status</th>
                    <th className="py-2.5 font-medium">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-white/[0.05]">
                  {exportRequests.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-zinc-500 dark:text-zinc-400">
                        No requests in the selected date range and status filter.
                      </td>
                    </tr>
                  ) : (
                    exportRequests.map((r) => (
                      <tr key={r.id} className="hover:bg-zinc-50/70 dark:hover:bg-white/[0.025] transition-colors">
                        <td className="py-3 pr-3 font-mono tabular-nums whitespace-nowrap">{r.date}</td>
                        <td className="py-3 pr-3 font-mono tabular-nums whitespace-nowrap">{r.agentId}</td>
                        <td className="py-3 pr-3 font-medium text-zinc-950 dark:text-zinc-100 whitespace-nowrap">{r.agentName}</td>
                        <td className="py-3 pr-3 whitespace-nowrap">{r.lobName}</td>
                        <td className="py-3 pr-3 whitespace-nowrap">{r.teamLeader}</td>
                        <td className="py-3 pr-3 font-mono font-semibold whitespace-nowrap">{r.code}</td>
                        <td className="py-3 pr-3 whitespace-nowrap">{r.status}</td>
                        <td className="py-3 text-zinc-600 dark:text-zinc-300">
                          {r.code === 'SWAP' && r.swapPartnerName
                            ? `Swap with ${r.swapPartnerName}${r.reason ? ` — ${r.reason}` : ''}`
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
          <section className="no-print rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#12141C] p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
              Email Digest Preview (Grouped by LOB &amp; Date)
            </h2>
            <pre className="mt-3 max-h-72 overflow-auto rounded-xl bg-zinc-50 dark:bg-white/[0.03] p-4 font-mono text-xs leading-relaxed text-zinc-800 dark:text-zinc-200 whitespace-pre-wrap">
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
          <section className="rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#12141C] p-5 sm:p-6 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold tracking-[-0.015em] text-zinc-950 dark:text-zinc-50">
                  Active Agent Directory
                </h2>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                  {agents.filter((a) => a.active).length} active · {agents.length} total
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowBulkModal((v) => !v)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-zinc-950 dark:bg-white px-4 py-2 text-xs font-semibold text-white dark:text-zinc-950 hover:opacity-90 active:scale-[0.98] transition-all duration-150 cursor-pointer"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>{showBulkModal ? 'Hide Bulk Import' : 'Bulk Paste / Import'}</span>
                </button>
                <button
                  type="button"
                  disabled={seedingSample}
                  onClick={handleSeedSample}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-zinc-200/80 dark:border-white/[0.1] px-3.5 py-2 text-xs font-semibold text-zinc-800 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/[0.04] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <span>{seedingSample ? 'Loading…' : 'Load Sample Roster'}</span>
                </button>
              </div>
            </div>

            {/* Bulk Paste Panel (flat recessed surface, zero nested border clutter) */}
            {showBulkModal && (
              <div className="rounded-xl bg-zinc-50 dark:bg-white/[0.03] p-4 space-y-3">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                    Bulk Paste Roster from Excel or Google Sheets
                  </h3>
                  <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                    Format per line (Tab or Comma separated):{' '}
                    <code className="font-mono text-zinc-800 dark:text-zinc-200">
                      Agent ID, Agent Name, LOB, TL[, Role[, Shift[, AL[, SL]]]]
                    </code>
                  </p>
                </div>

                <textarea
                  rows={6}
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  placeholder={`AG-1010\tElena Gomez\tASL\tMaria Santos\tagent\tAM\t12\t10\nAG-1011\tMarcus Chen\tPromo\tCarlos Rivera\tagent\tMid\t12\t10\nAG-1012\tNadia Benali\tFrance\tClaire Dubois\tagent\tNight\t15\t10`}
                  className="w-full rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#0D0F16] p-3 font-mono text-xs text-zinc-950 dark:text-zinc-100 placeholder:text-zinc-400 focus:border-zinc-400 dark:focus:border-white/25 focus:outline-none"
                />

                {parsedBulkRows.length > 0 && (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                      <span className="font-medium text-zinc-700 dark:text-zinc-300">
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
                        className="min-h-[40px] rounded-xl bg-zinc-950 dark:bg-white px-4 py-2 text-xs font-semibold text-white dark:text-zinc-950 hover:opacity-90 disabled:opacity-45 transition-opacity cursor-pointer"
                      >
                        {importingBulk
                          ? 'Importing…'
                          : `Import ${validBulkCount} Valid Agent(s)`}
                      </button>
                    </div>

                    <div className="max-h-44 overflow-auto rounded-xl bg-white dark:bg-[#0D0F16] divide-y divide-zinc-100 dark:divide-white/[0.05] text-xs">
                      {parsedBulkRows.slice(0, 50).map((row) => (
                        <div
                          key={`${row.lineNumber}-${row.agentId}`}
                          className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 ${
                            row.error ? 'bg-rose-50/70 dark:bg-rose-500/10' : ''
                          }`}
                        >
                          <div className="font-mono tabular-nums">
                            <span className="text-zinc-400 mr-2">L{row.lineNumber}</span>
                            <span className="font-semibold text-zinc-950 dark:text-zinc-100">{row.agentId || '—'}</span>
                            <span className="mx-1.5 text-zinc-400">·</span>
                            <span className="font-sans">{row.agentName || '—'}</span>
                            <span className="mx-1.5 text-zinc-400">·</span>
                            <span className="font-sans">{row.lobName || '—'}</span>
                            <span className="mx-1.5 text-zinc-400">·</span>
                            <span className="font-sans">{row.teamLeader || '—'}</span>
                            <span className="mx-1.5 text-zinc-400">·</span>
                            <span>{row.shift}</span>
                            <span className="mx-1.5 text-zinc-400">·</span>
                            <span className="text-zinc-500">AL {row.alBalance} / SL {row.slBalance}</span>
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

            {/* Quick Single-Agent Add / Edit Form */}
            <form
              onSubmit={handleAddSingleAgent}
              className="space-y-2.5 border-t border-zinc-100 dark:border-white/[0.06] pt-4"
            >
              {editingAgentId && (
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-blue-600 dark:text-blue-400">
                    Editing profile <span className="font-mono font-semibold">{editingAgentId}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingAgentId(null);
                      setNewAgent({
                        agentId: '',
                        agentName: '',
                        lobId: lobs[0]?.id ?? 'asl',
                        teamLeader: '',
                        role: 'agent',
                        shift: 'AM',
                        alBalance: 12,
                        slBalance: 10,
                      });
                    }}
                    className="text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 font-medium cursor-pointer"
                  >
                    Cancel edit
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                <input
                  type="text"
                  required
                  disabled={Boolean(editingAgentId)}
                  maxLength={VALIDATION_LIMITS.AGENT_ID_MAX}
                  value={newAgent.agentId}
                  onChange={(e) => setNewAgent({ ...newAgent, agentId: e.target.value })}
                  placeholder="Agent ID (e.g. AG-1050)"
                  className={`font-mono disabled:opacity-60 ${inputClass}`}
                />
                <input
                  type="text"
                  required
                  maxLength={VALIDATION_LIMITS.NAME_MAX}
                  value={newAgent.agentName}
                  onChange={(e) => setNewAgent({ ...newAgent, agentName: e.target.value })}
                  placeholder="Agent Full Name"
                  className={inputClass}
                />
                <select
                  value={newAgent.lobId}
                  onChange={(e) => setNewAgent({ ...newAgent, lobId: e.target.value })}
                  aria-label="Agent LOB"
                  className={inputClass}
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
                  className={inputClass}
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                <select
                  value={newAgent.role}
                  onChange={(e) => setNewAgent({ ...newAgent, role: e.target.value as UserRole })}
                  aria-label="Agent role"
                  className={inputClass}
                >
                  <option value="agent">Agent</option>
                  <option value="tl">Team Leader</option>
                  <option value="admin">WFM Admin</option>
                </select>
                <select
                  value={newAgent.shift}
                  onChange={(e) => setNewAgent({ ...newAgent, shift: e.target.value as ShiftWindow })}
                  aria-label="Agent shift window"
                  className={inputClass}
                >
                  {SHIFT_WINDOWS.map((sw) => (
                    <option key={sw} value={sw}>
                      Shift: {sw}
                    </option>
                  ))}
                </select>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-[11px] text-zinc-400">
                    AL
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={VALIDATION_LIMITS.LEAVE_BALANCE_MAX}
                    value={newAgent.alBalance}
                    onChange={(e) =>
                      setNewAgent({ ...newAgent, alBalance: Number(e.target.value) })
                    }
                    aria-label="Annual Leave yearly allowance"
                    className={`pl-9 font-mono tabular-nums ${inputClass}`}
                  />
                </div>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-[11px] text-zinc-400">
                    SL
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={VALIDATION_LIMITS.LEAVE_BALANCE_MAX}
                    value={newAgent.slBalance}
                    onChange={(e) =>
                      setNewAgent({ ...newAgent, slBalance: Number(e.target.value) })
                    }
                    aria-label="Sick Leave yearly allowance"
                    className={`pl-9 font-mono tabular-nums ${inputClass}`}
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingAgent}
                  className="col-span-2 sm:col-span-1 inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-zinc-950 dark:bg-white px-3 text-xs font-semibold text-white dark:text-zinc-950 hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  {editingAgentId ? <Save className="h-3.5 w-3.5" /> : <UserPlus className="h-3.5 w-3.5" />}
                  <span>
                    {savingAgent
                      ? 'Saving…'
                      : editingAgentId
                      ? 'Save Agent'
                      : 'Add Agent'}
                  </span>
                </button>
              </div>
            </form>
          </section>

          {/* Directory Table */}
          <section className="rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#12141C] p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            <div className="flex flex-col sm:flex-row gap-2.5 pb-4 border-b border-zinc-100 dark:border-white/[0.06]">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                <input
                  type="text"
                  value={dirSearch}
                  onChange={(e) => setDirSearch(e.target.value)}
                  placeholder="Search directory by Agent ID, Name, LOB, or TL…"
                  className="min-h-[42px] w-full rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-white/[0.03] pl-9 pr-3 text-xs text-zinc-950 dark:text-zinc-100 placeholder:text-zinc-400 focus:border-zinc-400 dark:focus:border-white/25 focus:bg-white dark:focus:bg-[#171A24] focus:outline-none transition-colors"
                />
              </div>
              <select
                value={dirLob}
                onChange={(e) => setDirLob(e.target.value)}
                className="min-h-[42px] rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-white/[0.03] px-3 text-xs text-zinc-950 dark:text-zinc-100 focus:border-zinc-400 dark:focus:border-white/25 focus:outline-none"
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
                  <tr className="border-b border-zinc-200/80 dark:border-white/[0.08] text-zinc-500 dark:text-zinc-400">
                    <th className="py-2.5 pr-3 font-medium">Agent ID</th>
                    <th className="py-2.5 pr-3 font-medium">Agent Name</th>
                    <th className="py-2.5 pr-3 font-medium">LOB</th>
                    <th className="py-2.5 pr-3 font-medium">Shift</th>
                    <th className="py-2.5 pr-3 font-medium">Team Leader</th>
                    <th className="py-2.5 pr-3 font-medium">AL / SL</th>
                    <th className="py-2.5 pr-3 font-medium">Role</th>
                    <th className="py-2.5 pr-3 font-medium">Account</th>
                    <th className="py-2.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-white/[0.05]">
                  {filteredDirectory.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-zinc-500 dark:text-zinc-400">
                        No agents found. Use Bulk Paste / Import or Load Sample Roster above.
                      </td>
                    </tr>
                  ) : (
                    filteredDirectory.slice(0, dirPageSize).map((a) => (
                      <tr key={a.agentId} className="hover:bg-zinc-50/70 dark:hover:bg-white/[0.025] transition-colors">
                        <td className="py-3 pr-3 font-mono font-semibold text-blue-600 dark:text-blue-400 tabular-nums whitespace-nowrap">
                          {a.agentId}
                        </td>
                        <td className="py-3 pr-3 font-medium text-zinc-950 dark:text-zinc-100 whitespace-nowrap">
                          {a.agentName}
                        </td>
                        <td className="py-3 pr-3 whitespace-nowrap">{a.lobName}</td>
                        <td className="py-3 pr-3 font-mono whitespace-nowrap">{a.shift ?? 'AM'}</td>
                        <td className="py-3 pr-3 whitespace-nowrap">{a.teamLeader}</td>
                        <td className="py-3 pr-3 font-mono text-zinc-600 dark:text-zinc-300 tabular-nums whitespace-nowrap">
                          {typeof a.alBalance === 'number' ? a.alBalance : 12} /{' '}
                          {typeof a.slBalance === 'number' ? a.slBalance : 10}
                        </td>
                        <td className="py-3 pr-3 whitespace-nowrap capitalize">{a.role}</td>
                        <td className="py-3 pr-3 text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                          {a.claimedUid ? (
                            <span className="inline-flex items-center gap-2">
                              <span className="text-zinc-700 dark:text-zinc-300 font-medium">Linked</span>
                              <button
                                type="button"
                                disabled={unlinkingAgentId === a.agentId}
                                onClick={async () => {
                                  setUnlinkingAgentId(a.agentId);
                                  try {
                                    await adminUnlinkAgent(a.agentId);
                                    onNotify(
                                      `Unlinked Google account from ${a.agentName} (${a.agentId}).`,
                                      'success'
                                    );
                                  } catch (err) {
                                    onNotify(
                                      err instanceof Error ? err.message : 'Unlink failed.',
                                      'error'
                                    );
                                  } finally {
                                    setUnlinkingAgentId(null);
                                  }
                                }}
                                className="text-rose-600 dark:text-rose-400 hover:underline font-medium disabled:opacity-50 cursor-pointer"
                              >
                                {unlinkingAgentId === a.agentId ? 'Unlinking…' : 'Unlink'}
                              </button>
                            </span>
                          ) : (
                            'Unclaimed'
                          )}
                        </td>
                        <td className="py-3 text-right whitespace-nowrap">
                          <span className="inline-flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => startEditAgent(a)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white cursor-pointer"
                            >
                              <Pencil className="h-3 w-3" />
                              <span>Edit</span>
                            </button>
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
                                  : 'text-zinc-400 hover:underline'
                              }`}
                            >
                              {a.active ? 'Active' : 'Inactive'}
                            </button>
                          </span>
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
                  className="min-h-[40px] rounded-xl border border-zinc-200/80 dark:border-white/[0.1] px-4 text-xs font-semibold text-zinc-800 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/[0.04] cursor-pointer"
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
