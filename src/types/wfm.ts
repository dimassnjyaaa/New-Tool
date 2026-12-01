import type { Timestamp } from 'firebase/firestore';

export type UserRole = 'agent' | 'tl' | 'admin';

export type RequestCode = 'REQ OFF' | 'AL' | 'SL' | 'EL' | 'SWAP';

export type RequestStatus = 'Pending' | 'TL Approved' | 'WFM Approved' | 'Rejected';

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
  LOB_ID_MAX: 64,
  LOB_NAME_MAX: 64,
  NAME_MAX: 100,
  REASON_MAX: 300,
  NOTE_MAX: 300,
  BLACKOUT_DATES_MAX: 60,
  HEADCOUNT_MIN: 1,
  HEADCOUNT_MAX: 5000,
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  DATE_PATTERN: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
} as const;

export const BOOTSTRAP_ADMIN_EMAIL = 'tratisjancuk6@gmail.com';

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
  weekdaySlotOverride: number; // -1 = dynamic percentage calculation
  weekendSlotOverride: number; // -1 = dynamic percentage calculation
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
  date: string; // YYYY-MM-DD
  isWeekend: boolean;
  code: RequestCode;
  swapPartnerName: string;
  reason: string;
  status: RequestStatus;
  tlNote: string;
  wfmNote: string;
  tlReviewedBy: string;
  wfmReviewedBy: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface FairnessMetrics {
  yearlyReqOffApproved: number;
  yearlyWeekendApproved: number;
  recentWeekendApproved: number;
  isFlaggedForWeekendFairness: boolean;
  fairnessScore: number; // 0-100 where higher = fresher / fairer priority
}

export interface BulkAgentRow {
  lineNumber: number;
  agentId: string;
  agentName: string;
  lobName: string;
  lobId: string;
  teamLeader: string;
  role: UserRole;
  error?: string;
}
