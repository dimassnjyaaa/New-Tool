import type { Timestamp } from 'firebase/firestore';

export type UserRole = 'agent' | 'tl' | 'admin';

export type ShiftWindow = 'AM' | 'Mid' | 'Night';

export const SHIFT_WINDOWS: ShiftWindow[] = ['AM', 'Mid', 'Night'];

export type RequestCode = 'REQ OFF' | 'AL' | 'SL' | 'EL' | 'SWAP';

export type RequestStatus = 'Pending' | 'TL Approved' | 'WFM Approved' | 'Rejected';

export type SwapPartnerStatus = 'N/A' | 'Pending' | 'Accepted' | 'Declined';

export type WaitlistStatus = 'Waiting' | 'Promoted' | 'Cancelled';

export const REQUEST_CODES: RequestCode[] = ['REQ OFF', 'AL', 'SL', 'EL', 'SWAP'];

export const REQUEST_CODE_LABELS: Record<RequestCode, string> = {
  'REQ OFF': 'Requested Day Off',
  AL: 'Annual Leave',
  SL: 'Sick Leave',
  EL: 'Emergency Leave',
  SWAP: 'Shift Swap',
};

export const REQUEST_STATUSES: RequestStatus[] = [
  'Pending',
  'TL Approved',
  'WFM Approved',
  'Rejected',
];

// Verbatim constraints synchronized with firebase-blueprint.json & firestore.rules
export const VALIDATION_LIMITS = {
  AGENT_ID_MAX: 32,
  NAME_MAX: 100,
  LOB_ID_MAX: 64,
  LOB_NAME_MAX: 64,
  REASON_MAX: 300,
  NOTE_MAX: 300,
  ANNOUNCEMENT_MAX: 240,
  AUDIT_LOG_MAX: 20,
  BLACKOUT_DATES_MAX: 60,
  HEADCOUNT_MIN: 1,
  HEADCOUNT_MAX: 5000,
  LEAVE_BALANCE_MAX: 365,
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  DATE_PATTERN: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
} as const;

export const BOOTSTRAP_ADMIN_EMAIL = 'tratisjancuk6@gmail.com';

export interface AuditLogEntry {
  action: string;
  actorName: string;
  actorRole: string;
  note: string;
  at: string; // ISO-8601 timestamp string
}

export interface UserAccount {
  uid: string;
  email: string;
  displayName: string;
  agentId: string;
  agentName: string;
  lobId: string;
  lobName: string;
  teamLeader: string;
  role: UserRole;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface LobConfig {
  id: string;
  name: string;
  activeHeadcount: number;
  weekdayQuotaPct: number;
  weekendQuotaPct: number;
  weekdaySlotOverride: number; // -1 = dynamic HC * pct
  weekendSlotOverride: number; // -1 = dynamic HC * pct
  blackoutDates: string[]; // YYYY-MM-DD
  active: boolean;
  updatedAt: Timestamp;
}

export interface WfmSettings {
  cutoffDaysBeforeWeekStart: number;
  weekStartDay: number; // 0 = Sun, 1 = Mon
  maxReqOffPerWeek: number;
  maxReqOffPerMonth: number;
  weekendFairnessWindowDays: number;
  weekendFairnessThreshold: number;
  announcement?: string;
  updatedAt: Timestamp;
  updatedBy: string;
}

export interface AgentProfile {
  agentId: string;
  agentName: string;
  lobId: string;
  lobName: string;
  teamLeader: string;
  teamLeaderUid: string;
  role: UserRole;
  shift?: ShiftWindow;
  alBalance?: number;
  slBalance?: number;
  claimedUid: string;
  active: boolean;
  updatedAt: Timestamp;
}

export interface DailyQuota {
  lobId: string;
  date: string; // YYYY-MM-DD
  isWeekend: boolean;
  usedSlots: number;
  maxSlots: number;
  lastRequestId: string;
  updatedAt: Timestamp;
}

export interface ScheduleRequest {
  id: string;
  ownerUid: string;
  agentId: string;
  agentName: string;
  lobId: string;
  lobName: string;
  teamLeader: string;
  teamLeaderUid: string;
  shift?: ShiftWindow;
  date: string; // YYYY-MM-DD
  isWeekend: boolean;
  code: RequestCode;
  swapPartnerName: string;
  swapPartnerAgentId?: string;
  swapPartnerUid?: string;
  swapPartnerStatus?: SwapPartnerStatus;
  reason: string;
  status: RequestStatus;
  tlNote: string;
  wfmNote: string;
  tlReviewedBy: string;
  wfmReviewedBy: string;
  auditLog?: AuditLogEntry[];
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface WaitlistEntry {
  id: string; // {agentId}_{date}
  ownerUid: string;
  agentId: string;
  agentName: string;
  lobId: string;
  lobName: string;
  teamLeader: string;
  teamLeaderUid: string;
  shift: ShiftWindow;
  date: string; // YYYY-MM-DD
  code: Exclude<RequestCode, 'SWAP'>;
  reason: string;
  status: WaitlistStatus;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface FairnessMetrics {
  yearlyReqOffApproved: number;
  yearlyWeekendApproved: number;
  recentWeekendApproved: number;
  isFlaggedForWeekendFairness: boolean;
  fairnessScore: number; // 0..100 (higher = fewer recent offs / higher priority)
}

export interface LeaveBalanceSummary {
  alAllowance: number;
  alUsed: number;
  alRemaining: number;
  slAllowance: number;
  slUsed: number;
  slRemaining: number;
}

export interface BulkAgentRow {
  lineNumber: number;
  agentId: string;
  agentName: string;
  lobName: string;
  lobId: string;
  teamLeader: string;
  role: UserRole;
  shift: ShiftWindow;
  alBalance: number;
  slBalance: number;
  error?: string;
}
