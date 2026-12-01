import {
  type AgentProfile,
  type BulkAgentRow,
  type DailyQuota,
  type FairnessMetrics,
  type LeaveBalanceSummary,
  type LobConfig,
  type RequestCode,
  type ScheduleRequest,
  type ShiftWindow,
  type UserRole,
  type WfmSettings,
  VALIDATION_LIMITS,
} from '../types/wfm';

// ============================================================================
// DATE & CALENDAR HELPERS (Local calendar YYYY-MM-DD, timezone-safe)
// ============================================================================

export function formatDateISO(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseDateISO(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function getTodayISO(): string {
  return formatDateISO(new Date());
}

export function isWeekendDate(dateStr: string): boolean {
  const d = parseDateISO(dateStr);
  const day = d.getDay(); // 0 = Sun, 6 = Sat
  return day === 0 || day === 6;
}

export function getDayShortLabel(dateStr: string): string {
  const d = parseDateISO(dateStr);
  return d.toLocaleDateString('en-US', { weekday: 'short' });
}

export function formatHumanDate(dateStr: string): string {
  const d = parseDateISO(dateStr);
  return d.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

export function getWeekStartISO(dateStr: string, weekStartDay = 1): string {
  const d = parseDateISO(dateStr);
  const currentDay = d.getDay();
  const diff = (currentDay - weekStartDay + 7) % 7;
  d.setDate(d.getDate() - diff);
  return formatDateISO(d);
}

export function addDaysISO(dateStr: string, days: number): string {
  const d = parseDateISO(dateStr);
  d.setDate(d.getDate() + days);
  return formatDateISO(d);
}

export function diffDaysISO(fromISO: string, toISO: string): number {
  const a = parseDateISO(fromISO);
  const b = parseDateISO(toISO);
  return Math.round((b.getTime() - a.getTime()) / (1000 * 60 * 60 * 24));
}

export function getMonthCalendarGrid(year: number, monthIndex: number): (string | null)[] {
  const firstDay = new Date(year, monthIndex, 1);
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  // Monday-first grid (0 = Mon ... 6 = Sun)
  const leadingBlanks = (firstDay.getDay() + 6) % 7;
  const cells: (string | null)[] = [];
  for (let i = 0; i < leadingBlanks; i++) {
    cells.push(null);
  }
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push(formatDateISO(new Date(year, monthIndex, day)));
  }
  while (cells.length % 7 !== 0) {
    cells.push(null);
  }
  return cells;
}

// ============================================================================
// DYNAMIC HC-BASED QUOTA ENGINE (1:1 parity with firestore.rules computeLobCap)
// ============================================================================

export function calculateDailyCap(lob: LobConfig, dateStr: string): number {
  const weekend = isWeekendDate(dateStr);
  if (weekend) {
    if (lob.weekendSlotOverride >= 0) {
      return Math.floor(lob.weekendSlotOverride);
    }
    const raw = (lob.activeHeadcount * lob.weekendQuotaPct) / 100;
    if (raw < 1) {
      return lob.weekendQuotaPct > 0 ? 1 : 0;
    }
    return Math.floor(raw);
  } else {
    if (lob.weekdaySlotOverride >= 0) {
      return Math.floor(lob.weekdaySlotOverride);
    }
    const raw = (lob.activeHeadcount * lob.weekdayQuotaPct) / 100;
    if (raw < 1) {
      return lob.weekdayQuotaPct > 0 ? 1 : 0;
    }
    return Math.floor(raw);
  }
}

export interface DaySlotStatus {
  date: string;
  isWeekend: boolean;
  maxSlots: number;
  usedSlots: number;
  remainingSlots: number;
  isBlackout: boolean;
  isPastCutoff: boolean;
  isPastDate: boolean;
  cutoffDateISO: string;
  state: 'open' | 'low' | 'locked';
  lockReason?: 'Past' | 'Cutoff' | 'Blackout' | 'Full';
}

export function evaluateDaySlotStatus(
  dateStr: string,
  lob: LobConfig,
  settings: WfmSettings,
  quotaMap: Record<string, DailyQuota>,
  todayISO = getTodayISO()
): DaySlotStatus {
  const isWeekend = isWeekendDate(dateStr);
  const maxSlots = calculateDailyCap(lob, dateStr);
  const quotaKey = `${lob.id}_${dateStr}`;
  const usedSlots = quotaMap[quotaKey]?.usedSlots ?? 0;
  const remainingSlots = Math.max(0, maxSlots - usedSlots);

  const isBlackout = lob.blackoutDates.includes(dateStr);
  const isPastDate = dateStr < todayISO;

  // Cutoff rule: lock requests X days before the roster week starts
  const weekStart = getWeekStartISO(dateStr, settings.weekStartDay);
  const cutoffDateISO = addDaysISO(weekStart, -settings.cutoffDaysBeforeWeekStart);
  const isPastCutoff = settings.cutoffDaysBeforeWeekStart > 0 && todayISO > cutoffDateISO;

  let state: 'open' | 'low' | 'locked' = 'open';
  let lockReason: DaySlotStatus['lockReason'];

  if (isPastDate) {
    state = 'locked';
    lockReason = 'Past';
  } else if (isBlackout) {
    state = 'locked';
    lockReason = 'Blackout';
  } else if (isPastCutoff) {
    state = 'locked';
    lockReason = 'Cutoff';
  } else if (remainingSlots <= 0) {
    state = 'locked';
    lockReason = 'Full';
  } else if (remainingSlots === 1 || remainingSlots / Math.max(1, maxSlots) <= 0.25) {
    state = 'low';
  }

  return {
    date: dateStr,
    isWeekend,
    maxSlots,
    usedSlots,
    remainingSlots,
    isBlackout,
    isPastCutoff,
    isPastDate,
    cutoffDateISO,
    state,
    lockReason,
  };
}

// ============================================================================
// FAIRNESS SCORING & LIMIT CHECKS
// ============================================================================

export function calculateAgentFairness(
  agentId: string,
  allRequests: ScheduleRequest[],
  settings: WfmSettings,
  referenceDateISO = getTodayISO()
): FairnessMetrics {
  const currentYear = referenceDateISO.slice(0, 4);
  const windowStartISO = addDaysISO(referenceDateISO, -settings.weekendFairnessWindowDays);

  let yearlyReqOffApproved = 0;
  let yearlyWeekendApproved = 0;
  let recentWeekendApproved = 0;

  for (const r of allRequests) {
    if (r.agentId !== agentId) continue;
    if (r.status !== 'WFM Approved') continue;

    if (r.date.startsWith(currentYear)) {
      if (r.code === 'REQ OFF') {
        yearlyReqOffApproved += 1;
      }
      if (r.isWeekend && r.code !== 'SWAP') {
        yearlyWeekendApproved += 1;
      }
    }

    if (r.isWeekend && r.code !== 'SWAP' && r.date >= windowStartISO && r.date <= referenceDateISO) {
      recentWeekendApproved += 1;
    }
  }

  const isFlaggedForWeekendFairness =
    recentWeekendApproved >= settings.weekendFairnessThreshold;

  // Fairness priority score (100 = no recent weekend offs / high priority; drops with recent weekend & REQ OFF volume)
  const rawScore = 100 - recentWeekendApproved * 25 - yearlyWeekendApproved * 4 - yearlyReqOffApproved * 1.5;
  const fairnessScore = Math.max(5, Math.min(100, Math.round(rawScore)));

  return {
    yearlyReqOffApproved,
    yearlyWeekendApproved,
    recentWeekendApproved,
    isFlaggedForWeekendFairness,
    fairnessScore,
  };
}

export function checkReqOffLimits(
  agentId: string,
  candidateDates: string[],
  code: RequestCode,
  existingRequests: ScheduleRequest[],
  settings: WfmSettings
): string | null {
  if (code !== 'REQ OFF') return null;

  const activeReqOffs = existingRequests.filter(
    (r) => r.agentId === agentId && r.code === 'REQ OFF' && r.status !== 'Rejected'
  );

  // Count per roster week and per calendar month including candidates
  const weekCounts = new Map<string, number>();
  const monthCounts = new Map<string, number>();

  for (const r of activeReqOffs) {
    const wk = getWeekStartISO(r.date, settings.weekStartDay);
    weekCounts.set(wk, (weekCounts.get(wk) ?? 0) + 1);
    const mo = r.date.slice(0, 7);
    monthCounts.set(mo, (monthCounts.get(mo) ?? 0) + 1);
  }

  for (const d of candidateDates) {
    const wk = getWeekStartISO(d, settings.weekStartDay);
    const nextWk = (weekCounts.get(wk) ?? 0) + 1;
    if (nextWk > settings.maxReqOffPerWeek) {
      return `Weekly REQ OFF limit reached (max ${settings.maxReqOffPerWeek}/week for week of ${wk}).`;
    }
    weekCounts.set(wk, nextWk);

    const mo = d.slice(0, 7);
    const nextMo = (monthCounts.get(mo) ?? 0) + 1;
    if (nextMo > settings.maxReqOffPerMonth) {
      return `Monthly REQ OFF limit reached (max ${settings.maxReqOffPerMonth}/month for ${mo}).`;
    }
    monthCounts.set(mo, nextMo);
  }

  return null;
}

export function calculateLeaveBalance(
  agent: AgentProfile,
  allRequests: ScheduleRequest[],
  referenceDateISO = getTodayISO()
): LeaveBalanceSummary {
  const currentYear = referenceDateISO.slice(0, 4);
  const alAllowance = typeof agent.alBalance === 'number' ? agent.alBalance : 12;
  const slAllowance = typeof agent.slBalance === 'number' ? agent.slBalance : 10;

  let alUsed = 0;
  let slUsed = 0;

  for (const r of allRequests) {
    if (r.agentId !== agent.agentId) continue;
    if (r.status !== 'WFM Approved') continue;
    if (!r.date.startsWith(currentYear)) continue;
    if (r.code === 'AL') alUsed += 1;
    if (r.code === 'SL') slUsed += 1;
  }

  return {
    alAllowance,
    alUsed,
    alRemaining: Math.max(0, alAllowance - alUsed),
    slAllowance,
    slUsed,
    slRemaining: Math.max(0, slAllowance - slUsed),
  };
}

export function getShiftOffBreakdown(
  date: string,
  lobId: string,
  allRequests: ScheduleRequest[],
  excludeRequestId?: string
): Record<ShiftWindow, number> {
  const counts: Record<ShiftWindow, number> = { AM: 0, Mid: 0, Night: 0 };
  for (const r of allRequests) {
    if (excludeRequestId && r.id === excludeRequestId) continue;
    if (r.date !== date || r.lobId !== lobId) continue;
    if (r.status === 'Rejected' || r.code === 'SWAP') continue;
    const s: ShiftWindow = r.shift === 'Mid' || r.shift === 'Night' ? r.shift : 'AM';
    counts[s] += 1;
  }
  return counts;
}

export function normalizeShiftWindow(raw?: string): ShiftWindow {
  const clean = (raw ?? '').trim().toLowerCase();
  if (clean === 'mid' || clean === 'afternoon' || clean === 'pm') return 'Mid';
  if (clean === 'night' || clean === 'gy' || clean === 'graveyard') return 'Night';
  return 'AM';
}

// ============================================================================
// DEFENSIVE INPUT VALIDATION & SANITIZATION
// ============================================================================

export function slugifyId(input: string, maxLen = 64): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen);
}

export function sanitizeAgentId(input: string): string {
  return input
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, VALIDATION_LIMITS.AGENT_ID_MAX);
}

export function sanitizeText(input: string, maxLen: number): string {
  return input.replace(/[\r\n\t]+/g, ' ').trim().slice(0, maxLen);
}

export function validateRequestForm(params: {
  dates: string[];
  code: RequestCode;
  swapPartnerName: string;
  reason: string;
}): string | null {
  if (params.dates.length === 0) {
    return 'Select at least one date on the calendar.';
  }
  if (params.dates.length > 14) {
    return 'You can submit at most 14 dates per batch.';
  }
  for (const d of params.dates) {
    if (!VALIDATION_LIMITS.DATE_PATTERN.test(d)) {
      return `Invalid date format: ${d}. Expected YYYY-MM-DD.`;
    }
  }
  if (params.code === 'SWAP' && params.swapPartnerName.trim().length < 2) {
    return 'Shift Swap requires a valid swap partner name.';
  }
  if (params.swapPartnerName.trim().length > VALIDATION_LIMITS.NAME_MAX) {
    return `Swap partner name must be ${VALIDATION_LIMITS.NAME_MAX} characters or fewer.`;
  }
  if (params.reason.trim().length > VALIDATION_LIMITS.REASON_MAX) {
    return `Reason must be ${VALIDATION_LIMITS.REASON_MAX} characters or fewer.`;
  }
  return null;
}

export function parseBulkAgentsText(
  rawText: string,
  lobs: LobConfig[]
): BulkAgentRow[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const lobByNameLower = new Map<string, LobConfig>();
  const lobByIdLower = new Map<string, LobConfig>();
  for (const lob of lobs) {
    lobByNameLower.set(lob.name.toLowerCase(), lob);
    lobByIdLower.set(lob.id.toLowerCase(), lob);
  }

  const seenIds = new Set<string>();
  const rows: BulkAgentRow[] = [];

  lines.forEach((line, idx) => {
    const lineNumber = idx + 1;
    // Skip obvious header line
    if (
      idx === 0 &&
      /agent\s*id/i.test(line) &&
      /agent\s*name/i.test(line)
    ) {
      return;
    }

    // Support Tab-separated (Excel/Sheets paste) OR comma-separated
    const parts = line.includes('\t')
      ? line.split('\t').map((p) => p.trim())
      : line.split(',').map((p) => p.trim());

    const rawId = parts[0] ?? '';
    const rawName = parts[1] ?? '';
    const rawLob = parts[2] ?? '';
    const rawTl = parts[3] ?? '';
    const rawRole = (parts[4] ?? 'agent').toLowerCase();
    const rawShift = parts[5] ?? 'AM';
    const rawAl = parts[6];
    const rawSl = parts[7];

    const agentId = sanitizeAgentId(rawId);
    const agentName = sanitizeText(rawName, VALIDATION_LIMITS.NAME_MAX);
    const teamLeader = sanitizeText(rawTl, VALIDATION_LIMITS.NAME_MAX);
    const matchedLob =
      lobByNameLower.get(rawLob.toLowerCase()) ||
      lobByIdLower.get(rawLob.toLowerCase());

    let role: UserRole = 'agent';
    if (rawRole === 'tl' || rawRole === 'team leader') role = 'tl';
    else if (rawRole === 'admin' || rawRole === 'wfm') role = 'admin';

    const shift = normalizeShiftWindow(rawShift);
    const parsedAl = rawAl !== undefined && rawAl !== '' ? Number(rawAl) : 12;
    const parsedSl = rawSl !== undefined && rawSl !== '' ? Number(rawSl) : 10;
    const alBalance = Number.isFinite(parsedAl)
      ? Math.max(0, Math.min(VALIDATION_LIMITS.LEAVE_BALANCE_MAX, Math.round(parsedAl)))
      : 12;
    const slBalance = Number.isFinite(parsedSl)
      ? Math.max(0, Math.min(VALIDATION_LIMITS.LEAVE_BALANCE_MAX, Math.round(parsedSl)))
      : 10;

    let error: string | undefined;
    if (!agentId || !VALIDATION_LIMITS.ID_PATTERN.test(agentId)) {
      error = 'Invalid Agent ID (use letters, numbers, - or _).';
    } else if (seenIds.has(agentId.toLowerCase())) {
      error = `Duplicate Agent ID "${agentId}" in import batch.`;
    } else if (!agentName) {
      error = 'Missing Agent Name.';
    } else if (!matchedLob) {
      error = `Unknown LOB "${rawLob}". Add this LOB in Quota Engine first.`;
    } else if (!teamLeader) {
      error = 'Missing Team Leader.';
    }

    if (agentId) {
      seenIds.add(agentId.toLowerCase());
    }

    rows.push({
      lineNumber,
      agentId,
      agentName,
      lobName: matchedLob?.name ?? rawLob,
      lobId: matchedLob?.id ?? '',
      teamLeader,
      role,
      shift,
      alBalance,
      slBalance,
      error,
    });
  });

  return rows;
}

// ============================================================================
// EXPORT & DIGEST GENERATORS
// ============================================================================

const cleanTsvCell = (val: string): string =>
  val.replace(/[\t\r\n]+/g, ' ').trim();

/**
 * Exact WFM Tool TSV column order required:
 * Date\tAgent ID\tAgent Name\tLOB\tTL\tCode\tStatus\tReason
 */
export function generateApprovedTsv(requests: ScheduleRequest[]): string {
  const header = ['Date', 'Agent ID', 'Agent Name', 'LOB', 'TL', 'Code', 'Status', 'Reason'].join('\t');
  const sorted = [...requests].sort((a, b) =>
    a.date !== b.date
      ? a.date.localeCompare(b.date)
      : a.lobName !== b.lobName
      ? a.lobName.localeCompare(b.lobName)
      : a.agentId.localeCompare(b.agentId)
  );

  const lines = sorted.map((r) => {
    const reasonText =
      r.code === 'SWAP' && r.swapPartnerName
        ? `Swap w/ ${r.swapPartnerName}${r.reason ? ` — ${r.reason}` : ''}`
        : r.reason;

    return [
      cleanTsvCell(r.date),
      cleanTsvCell(r.agentId),
      cleanTsvCell(r.agentName),
      cleanTsvCell(r.lobName),
      cleanTsvCell(r.teamLeader),
      cleanTsvCell(r.code),
      cleanTsvCell(r.status),
      cleanTsvCell(reasonText),
    ].join('\t');
  });

  return [header, ...lines].join('\n');
}

export function generateRequestsCsv(requests: ScheduleRequest[]): string {
  const escapeCsv = (val: string) => {
    const cleaned = val.replace(/[\r\n]+/g, ' ').trim();
    if (/[",]/.test(cleaned)) {
      return `"${cleaned.replace(/"/g, '""')}"`;
    }
    return cleaned;
  };
  const header = ['Date', 'Agent ID', 'Agent Name', 'LOB', 'TL', 'Code', 'Status', 'Reason']
    .map(escapeCsv)
    .join(',');

  const sorted = [...requests].sort((a, b) =>
    a.date !== b.date ? a.date.localeCompare(b.date) : a.agentId.localeCompare(b.agentId)
  );

  const rows = sorted.map((r) => {
    const reasonText =
      r.code === 'SWAP' && r.swapPartnerName
        ? `Swap w/ ${r.swapPartnerName}${r.reason ? ` — ${r.reason}` : ''}`
        : r.reason;

    return [
      r.date,
      r.agentId,
      r.agentName,
      r.lobName,
      r.teamLeader,
      r.code,
      r.status,
      reasonText,
    ]
      .map(escapeCsv)
      .join(',');
  });

  return [header, ...rows].join('\n');
}

export function generateEmailDigest(
  requests: ScheduleRequest[],
  dateRangeLabel: string
): string {
  if (requests.length === 0) {
    return `WFM Schedule Request Digest (${dateRangeLabel})\nNo matching requests found.`;
  }

  const byLob = new Map<string, Map<string, ScheduleRequest[]>>();
  for (const r of requests) {
    if (!byLob.has(r.lobName)) byLob.set(r.lobName, new Map());
    const dateMap = byLob.get(r.lobName)!;
    if (!dateMap.has(r.date)) dateMap.set(r.date, []);
    dateMap.get(r.date)!.push(r);
  }

  const lines: string[] = [
    `WFM SCHEDULE REQUEST DIGEST — ${dateRangeLabel}`,
    `Total Entries: ${requests.length}`,
    '============================================================',
  ];

  const lobNames = Array.from(byLob.keys()).sort();
  for (const lobName of lobNames) {
    const dateMap = byLob.get(lobName)!;
    const lobCount = Array.from(dateMap.values()).reduce((sum, list) => sum + list.length, 0);
    lines.push('');
    lines.push(`LOB: ${lobName} (${lobCount} requests)`);
    lines.push('------------------------------------------------------------');

    const dates = Array.from(dateMap.keys()).sort();
    for (const date of dates) {
      const dayItems = dateMap.get(date)!.sort((a, b) => a.agentName.localeCompare(b.agentName));
      lines.push(`  ${date} (${getDayShortLabel(date)}) — ${dayItems.length} agent(s):`);
      for (const item of dayItems) {
        const swapPart =
          item.code === 'SWAP' && item.swapPartnerName ? ` [Swap: ${item.swapPartnerName}]` : '';
        const reasonPart = item.reason ? ` | ${item.reason}` : '';
        const shiftPart = item.shift ? ` [${item.shift}]` : '';
        lines.push(
          `    - ${item.agentId} | ${item.agentName}${shiftPart} (TL: ${item.teamLeader}) — ${item.code} [${item.status}]${swapPart}${reasonPart}`
        );
      }
    }
  }

  return lines.join('\n');
}
