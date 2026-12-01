import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import {
  type AgentProfile,
  type AuditLogEntry,
  BOOTSTRAP_ADMIN_EMAIL,
  type BulkAgentRow,
  type LobConfig,
  type RequestCode,
  type ScheduleRequest,
  type ShiftWindow,
  type SwapPartnerStatus,
  type UserAccount,
  type UserRole,
  VALIDATION_LIMITS,
  type WaitlistEntry,
  type WfmSettings,
} from '../types/wfm';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  addDaysISO,
  calculateDailyCap,
  getTodayISO,
  isWeekendDate,
  normalizeShiftWindow,
  sanitizeAgentId,
  sanitizeText,
  slugifyId,
} from './wfmEngine';

export const DEFAULT_WFM_SETTINGS: Omit<WfmSettings, 'updatedAt'> = {
  cutoffDaysBeforeWeekStart: 4,
  weekStartDay: 1, // Monday
  maxReqOffPerWeek: 2,
  maxReqOffPerMonth: 8,
  weekendFairnessWindowDays: 45,
  weekendFairnessThreshold: 2,
  announcement: '',
  updatedBy: 'system',
};

function makeAuditEntry(
  action: string,
  actorName: string,
  actorRole: string,
  note = ''
): AuditLogEntry {
  return {
    action: sanitizeText(action, 60) || 'Updated',
    actorName: sanitizeText(actorName, VALIDATION_LIMITS.NAME_MAX) || 'System',
    actorRole: sanitizeText(actorRole, 30) || 'User',
    note: sanitizeText(note, VALIDATION_LIMITS.NOTE_MAX),
    at: new Date().toISOString(),
  };
}

function appendAuditLog(
  existingLog: AuditLogEntry[] | undefined,
  entry: AuditLogEntry
): AuditLogEntry[] {
  const prev = Array.isArray(existingLog) ? existingLog : [];
  return [...prev, entry].slice(-VALIDATION_LIMITS.AUDIT_LOG_MAX);
}

export const STARTER_LOBS: Array<Omit<LobConfig, 'updatedAt'>> = [
  {
    id: 'asl',
    name: 'ASL',
    activeHeadcount: 40,
    weekdayQuotaPct: 10,
    weekendQuotaPct: 8,
    weekdaySlotOverride: -1,
    weekendSlotOverride: -1,
    blackoutDates: [],
    active: true,
  },
  {
    id: 'promo',
    name: 'Promo',
    activeHeadcount: 30,
    weekdayQuotaPct: 10,
    weekendQuotaPct: 7,
    weekdaySlotOverride: -1,
    weekendSlotOverride: -1,
    blackoutDates: [],
    active: true,
  },
  {
    id: 'france',
    name: 'France',
    activeHeadcount: 25,
    weekdayQuotaPct: 12,
    weekendQuotaPct: 8,
    weekdaySlotOverride: -1,
    weekendSlotOverride: -1,
    blackoutDates: [],
    active: true,
  },
];

// ============================================================================
// USER ACCOUNT & PROFILE BINDING
// ============================================================================

export async function ensureUserAccount(firebaseUser: {
  uid: string;
  email: string | null;
  displayName: string | null;
}): Promise<UserAccount> {
  const userRef = doc(db, 'users', firebaseUser.uid);
  const path = `users/${firebaseUser.uid}`;
  try {
    const emailLower = (firebaseUser.email ?? '').trim().toLowerCase();
    const isBootstrap = emailLower === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();

    let isDelegatedAdmin = false;
    if (!isBootstrap && emailLower) {
      try {
        const grantSnap = await getDoc(doc(db, 'adminEmails', emailLower));
        isDelegatedAdmin = grantSnap.exists();
      } catch {
        isDelegatedAdmin = false;
      }
    }

    const shouldBeAdmin = isBootstrap || isDelegatedAdmin;
    const snap = await getDoc(userRef);

    if (snap.exists()) {
      const existing = snap.data() as UserAccount;
      if (shouldBeAdmin && existing.role !== 'admin') {
        await updateDoc(userRef, {
          role: 'admin',
          updatedAt: serverTimestamp(),
        });
        return { ...existing, role: 'admin' };
      }
      return existing;
    }

    const role: UserRole = shouldBeAdmin ? 'admin' : 'agent';

    const payload = {
      uid: firebaseUser.uid,
      email: firebaseUser.email ?? '',
      displayName: sanitizeText(firebaseUser.displayName ?? 'Team Member', VALIDATION_LIMITS.NAME_MAX),
      agentId: '',
      agentName: '',
      lobId: '',
      lobName: '',
      teamLeader: '',
      role,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    await setDoc(userRef, payload);
    const createdSnap = await getDoc(userRef);
    return createdSnap.data() as UserAccount;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function addWfmAdminEmail(
  rawEmail: string,
  grantedByUid: string
): Promise<string> {
  const email = rawEmail.trim().toLowerCase();
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email) || email.length > 200) {
    throw new Error('Enter a valid Google email address.');
  }
  const path = `adminEmails/${email}`;
  try {
    await setDoc(doc(db, 'adminEmails', email), {
      email,
      grantedBy: grantedByUid,
      createdAt: serverTimestamp(),
    });
    return email;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function removeWfmAdminEmail(email: string): Promise<void> {
  const clean = email.trim().toLowerCase();
  const path = `adminEmails/${clean}`;
  try {
    await deleteDoc(doc(db, 'adminEmails', clean));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function claimAgentProfile(
  uid: string,
  agent: AgentProfile,
  currentRole: UserRole
): Promise<void> {
  const userRef = doc(db, 'users', uid);
  const agentRef = doc(db, 'agents', agent.agentId);
  try {
    await runTransaction(db, async (tx) => {
      const userSnap = await tx.get(userRef);
      const agentSnap = await tx.get(agentRef);
      if (!agentSnap.exists()) {
        throw new Error('Selected agent profile no longer exists.');
      }
      const liveAgent = agentSnap.data() as AgentProfile;
      if (!liveAgent.active) {
        throw new Error('This agent profile is inactive.');
      }
      if (liveAgent.claimedUid && liveAgent.claimedUid !== uid && currentRole !== 'admin') {
        throw new Error('This Agent ID is already linked to another account. Contact WFM Admin.');
      }

      // Release previously linked agent profile if switching to a different one
      const prevAgentId = userSnap.exists()
        ? (userSnap.data() as UserAccount).agentId
        : '';
      let prevAgentRefToRelease: ReturnType<typeof doc> | null = null;
      if (prevAgentId && prevAgentId !== agent.agentId) {
        const oldRef = doc(db, 'agents', prevAgentId);
        const oldSnap = await tx.get(oldRef);
        if (oldSnap.exists() && (oldSnap.data() as AgentProfile).claimedUid === uid) {
          prevAgentRefToRelease = oldRef;
        }
      }

      const nextRole: UserRole =
        currentRole === 'admin' ? 'admin' : liveAgent.role === 'admin' ? 'agent' : liveAgent.role;

      if (prevAgentRefToRelease) {
        tx.update(prevAgentRefToRelease, {
          claimedUid: '',
          updatedAt: serverTimestamp(),
        });
      }

      tx.update(agentRef, {
        claimedUid: uid,
        updatedAt: serverTimestamp(),
      });

      tx.update(userRef, {
        agentId: liveAgent.agentId,
        agentName: liveAgent.agentName,
        lobId: liveAgent.lobId,
        lobName: liveAgent.lobName,
        teamLeader: liveAgent.teamLeader,
        role: nextRole,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `agents/${agent.agentId}`);
  }
}

export async function unlinkAgentProfile(
  uid: string,
  currentAgentId: string,
  currentRole: UserRole
): Promise<void> {
  const userRef = doc(db, 'users', uid);
  try {
    await runTransaction(db, async (tx) => {
      const userSnap = await tx.get(userRef);
      const liveUser = userSnap.exists() ? (userSnap.data() as UserAccount) : null;
      const targetAgentId = currentAgentId || liveUser?.agentId || '';

      let shouldClearAgent = false;
      const agentRef = targetAgentId ? doc(db, 'agents', targetAgentId) : null;
      if (agentRef) {
        const agentSnap = await tx.get(agentRef);
        if (agentSnap.exists()) {
          const liveAgent = agentSnap.data() as AgentProfile;
          if (liveAgent.claimedUid === uid || currentRole === 'admin') {
            shouldClearAgent = true;
          }
        }
      }

      if (agentRef && shouldClearAgent) {
        tx.update(agentRef, {
          claimedUid: '',
          updatedAt: serverTimestamp(),
        });
      }

      if (liveUser) {
        tx.update(userRef, {
          agentId: '',
          agentName: '',
          lobId: '',
          lobName: '',
          teamLeader: '',
          role: currentRole === 'admin' ? 'admin' : 'agent',
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function adminUnlinkAgent(agentId: string): Promise<void> {
  const agentRef = doc(db, 'agents', agentId);
  try {
    await runTransaction(db, async (tx) => {
      const agentSnap = await tx.get(agentRef);
      if (!agentSnap.exists()) {
        throw new Error('Agent profile not found.');
      }
      const liveAgent = agentSnap.data() as AgentProfile;
      const claimedUid = liveAgent.claimedUid;

      let userRefToClear: ReturnType<typeof doc> | null = null;
      let nextUserRole: UserRole = 'agent';
      if (claimedUid) {
        const uRef = doc(db, 'users', claimedUid);
        const uSnap = await tx.get(uRef);
        if (uSnap.exists()) {
          const u = uSnap.data() as UserAccount;
          if (u.agentId === agentId) {
            userRefToClear = uRef;
            nextUserRole = u.role === 'admin' ? 'admin' : 'agent';
          }
        }
      }

      tx.update(agentRef, {
        claimedUid: '',
        updatedAt: serverTimestamp(),
      });

      if (userRefToClear) {
        tx.update(userRefToClear, {
          agentId: '',
          agentName: '',
          lobId: '',
          lobName: '',
          teamLeader: '',
          role: nextUserRole,
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `agents/${agentId}`);
  }
}

// ============================================================================
// ADMIN INITIALIZATION & SEEDING (Starter LOBs + Optional Sample Roster)
// ============================================================================

export async function seedStarterConfigIfEmpty(adminUid: string): Promise<void> {
  const settingsRef = doc(db, 'settings', 'wfmConfig');
  try {
    const settingsSnap = await getDoc(settingsRef);
    if (settingsSnap.exists()) return;

    const batch = writeBatch(db);
    batch.set(settingsRef, {
      ...DEFAULT_WFM_SETTINGS,
      updatedBy: adminUid,
      updatedAt: serverTimestamp(),
    });

    for (const lob of STARTER_LOBS) {
      batch.set(doc(db, 'lobs', lob.id), {
        ...lob,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'settings/wfmConfig');
  }
}

export async function seedSampleRosterAndRequests(
  adminUid: string,
  adminName: string,
  lobs: LobConfig[]
): Promise<{ agentsAdded: number; requestsAdded: number }> {
  const lobMap = new Map(lobs.map((l) => [l.id, l]));
  const ensureLob = (id: string, fallbackName: string) =>
    lobMap.get(id) ?? {
      id,
      name: fallbackName,
      activeHeadcount: 30,
      weekdayQuotaPct: 10,
      weekendQuotaPct: 8,
      weekdaySlotOverride: -1,
      weekendSlotOverride: -1,
      blackoutDates: [],
      active: true,
      updatedAt: null as unknown as Timestamp,
    };

  const sampleAgents: Array<Omit<AgentProfile, 'updatedAt'>> = [
    { agentId: 'AG-1001', agentName: 'Camille Laurent', lobId: 'asl', lobName: 'ASL', teamLeader: 'Maria Santos', teamLeaderUid: adminUid, role: 'agent', shift: 'AM', alBalance: 12, slBalance: 10, claimedUid: '', active: true },
    { agentId: 'AG-1002', agentName: 'Rafael Mendoza', lobId: 'asl', lobName: 'ASL', teamLeader: 'Maria Santos', teamLeaderUid: adminUid, role: 'agent', shift: 'AM', alBalance: 12, slBalance: 10, claimedUid: '', active: true },
    { agentId: 'AG-1003', agentName: 'Hannah Reyes', lobId: 'asl', lobName: 'ASL', teamLeader: 'Maria Santos', teamLeaderUid: adminUid, role: 'agent', shift: 'Mid', alBalance: 15, slBalance: 10, claimedUid: '', active: true },
    { agentId: 'AG-1004', agentName: 'Devon Brooks', lobId: 'asl', lobName: 'ASL', teamLeader: 'Kenji Takahashi', teamLeaderUid: '', role: 'agent', shift: 'Night', alBalance: 12, slBalance: 10, claimedUid: '', active: true },
    { agentId: 'AG-2001', agentName: 'Priya Nair', lobId: 'promo', lobName: 'Promo', teamLeader: 'Carlos Rivera', teamLeaderUid: '', role: 'agent', shift: 'AM', alBalance: 12, slBalance: 10, claimedUid: '', active: true },
    { agentId: 'AG-2002', agentName: 'Liam OConnor', lobId: 'promo', lobName: 'Promo', teamLeader: 'Carlos Rivera', teamLeaderUid: '', role: 'agent', shift: 'Mid', alBalance: 12, slBalance: 10, claimedUid: '', active: true },
    { agentId: 'AG-2003', agentName: 'Sofia Navarro', lobId: 'promo', lobName: 'Promo', teamLeader: 'Carlos Rivera', teamLeaderUid: '', role: 'agent', shift: 'Mid', alBalance: 12, slBalance: 10, claimedUid: '', active: true },
    { agentId: 'AG-3001', agentName: 'Lucas Moreau', lobId: 'france', lobName: 'France', teamLeader: 'Claire Dubois', teamLeaderUid: '', role: 'agent', shift: 'AM', alBalance: 18, slBalance: 10, claimedUid: '', active: true },
    { agentId: 'AG-3002', agentName: 'Chloe Bernard', lobId: 'france', lobName: 'France', teamLeader: 'Claire Dubois', teamLeaderUid: '', role: 'agent', shift: 'Night', alBalance: 18, slBalance: 10, claimedUid: '', active: true },
    { agentId: 'TL-001', agentName: 'Maria Santos', lobId: 'asl', lobName: 'ASL', teamLeader: 'WFM Ops', teamLeaderUid: adminUid, role: 'tl', shift: 'AM', alBalance: 15, slBalance: 10, claimedUid: '', active: true },
  ];

  try {
    const batch = writeBatch(db);
    for (const a of sampleAgents) {
      batch.set(doc(db, 'agents', a.agentId), {
        ...a,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();

    // Create sample requests across upcoming week dates using real atomic transactions
    const today = getTodayISO();
    const d1 = addDaysISO(today, 7);
    const d2 = addDaysISO(today, 9);
    const d3 = addDaysISO(today, 11);
    // Find upcoming Saturday
    let nextSat = addDaysISO(today, 7);
    for (let i = 7; i <= 14; i++) {
      const cand = addDaysISO(today, i);
      if (isWeekendDate(cand)) {
        nextSat = cand;
        break;
      }
    }

    const samples: Array<{
      agent: Omit<AgentProfile, 'updatedAt'>;
      date: string;
      code: RequestCode;
      swapPartnerName: string;
      reason: string;
      status: 'Pending' | 'TL Approved' | 'WFM Approved';
    }> = [
      { agent: sampleAgents[0], date: nextSat, code: 'REQ OFF', swapPartnerName: '', reason: 'Family gathering out of town', status: 'Pending' },
      { agent: sampleAgents[1], date: nextSat, code: 'REQ OFF', swapPartnerName: '', reason: 'Personal rest day', status: 'TL Approved' },
      { agent: sampleAgents[2], date: d1, code: 'AL', swapPartnerName: '', reason: 'Annual leave planned trip', status: 'WFM Approved' },
      { agent: sampleAgents[4], date: d2, code: 'REQ OFF', swapPartnerName: '', reason: 'Dental appointment morning', status: 'TL Approved' },
      { agent: sampleAgents[5], date: d2, code: 'SWAP', swapPartnerName: 'Sofia Navarro', reason: 'Mid-shift swap agreed on chat', status: 'Pending' },
      { agent: sampleAgents[7], date: d3, code: 'SL', swapPartnerName: '', reason: 'Follow-up medical checkup', status: 'WFM Approved' },
    ];

    let requestsAdded = 0;
    for (const s of samples) {
      const lob = ensureLob(s.agent.lobId, s.agent.lobName);
      const lockId = `${s.agent.agentId}_${s.date}`;
      const lockSnap = await getDoc(doc(db, 'dateLocks', lockId));
      if (lockSnap.exists()) continue;

      const reqId = `req_${s.agent.agentId}_${s.date.replace(/-/g, '')}_${Math.random().toString(36).slice(2, 6)}`;
      const isWeekend = isWeekendDate(s.date);
      const maxSlots = calculateDailyCap(lob, s.date);
      const quotaKey = `${lob.id}_${s.date}`;

      await runTransaction(db, async (tx) => {
        const quotaRef = doc(db, 'dailyQuotas', quotaKey);
        const quotaSnap = await tx.get(quotaRef);
        const currentUsed = quotaSnap.exists() ? (quotaSnap.data().usedSlots as number) : 0;

        if (s.code !== 'SWAP') {
          if (currentUsed + 1 > maxSlots) return;
          if (quotaSnap.exists()) {
            tx.update(quotaRef, {
              usedSlots: currentUsed + 1,
              maxSlots,
              lastRequestId: reqId,
              updatedAt: serverTimestamp(),
            });
          } else {
            tx.set(quotaRef, {
              lobId: lob.id,
              date: s.date,
              isWeekend,
              usedSlots: 1,
              maxSlots,
              lastRequestId: reqId,
              updatedAt: serverTimestamp(),
            });
          }
        }

        tx.set(doc(db, 'dateLocks', lockId), {
          agentId: s.agent.agentId,
          ownerUid: adminUid,
          date: s.date,
          requestId: reqId,
          teamLeaderUid: s.agent.teamLeaderUid,
          createdAt: serverTimestamp(),
        });

        const sampleAudit: AuditLogEntry[] = [
          makeAuditEntry('Submitted', s.agent.agentName, 'Agent', s.reason),
        ];
        if (s.status !== 'Pending') {
          sampleAudit.push(makeAuditEntry('TL Approved', s.agent.teamLeader, 'Team Leader', 'Coverage verified'));
        }
        if (s.status === 'WFM Approved') {
          sampleAudit.push(makeAuditEntry('WFM Approved', adminName, 'WFM Admin', 'Approved within LOB quota'));
        }

        tx.set(doc(db, 'requests', reqId), {
          id: reqId,
          ownerUid: adminUid,
          agentId: s.agent.agentId,
          agentName: s.agent.agentName,
          lobId: lob.id,
          lobName: lob.name,
          teamLeader: s.agent.teamLeader,
          teamLeaderUid: s.agent.teamLeaderUid,
          shift: s.agent.shift ?? 'AM',
          date: s.date,
          isWeekend,
          code: s.code,
          swapPartnerName: s.swapPartnerName,
          swapPartnerAgentId: s.code === 'SWAP' ? 'AG-2003' : '',
          swapPartnerUid: '',
          swapPartnerStatus: s.code === 'SWAP' ? 'Accepted' : 'N/A',
          reason: s.reason,
          status: s.status,
          tlNote: s.status !== 'Pending' ? 'Coverage verified' : '',
          wfmNote: s.status === 'WFM Approved' ? 'Approved within LOB quota' : '',
          tlReviewedBy: s.status !== 'Pending' ? s.agent.teamLeader : '',
          wfmReviewedBy: s.status === 'WFM Approved' ? adminName : '',
          auditLog: sampleAudit,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });

      requestsAdded += 1;
    }

    return { agentsAdded: sampleAgents.length, requestsAdded };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'agents');
  }
}

// ============================================================================
// ATOMIC REQUEST SUBMISSION, CANCELLATION & APPROVALS
// ============================================================================

export interface SubmitResult {
  succeededDates: string[];
  failedDates: Array<{ date: string; reason: string }>;
}

export async function submitScheduleRequests(params: {
  uid: string;
  agent: AgentProfile;
  lob: LobConfig;
  dates: string[];
  code: RequestCode;
  swapPartnerName: string;
  swapPartnerAgentId?: string;
  swapPartnerUid?: string;
  reason: string;
}): Promise<SubmitResult> {
  const succeededDates: string[] = [];
  const failedDates: Array<{ date: string; reason: string }> = [];

  const cleanPartner = sanitizeText(params.swapPartnerName, VALIDATION_LIMITS.NAME_MAX);
  const cleanPartnerAgentId =
    params.code === 'SWAP' && params.swapPartnerAgentId
      ? sanitizeAgentId(params.swapPartnerAgentId)
      : '';
  const cleanPartnerUid =
    params.code === 'SWAP' && params.swapPartnerUid ? params.swapPartnerUid : '';
  const swapPartnerStatus: SwapPartnerStatus =
    params.code === 'SWAP' && (cleanPartnerUid || cleanPartnerAgentId) ? 'Pending' : 'N/A';
  const cleanReason = sanitizeText(params.reason, VALIDATION_LIMITS.REASON_MAX);
  const agentShift: ShiftWindow = normalizeShiftWindow(params.agent.shift);

  // Submit each date in its own atomic transaction to guarantee race-free quota & duplicate checks
  for (const dateStr of params.dates) {
    const lockId = `${params.agent.agentId}_${dateStr}`;
    const quotaKey = `${params.lob.id}_${dateStr}`;
    const reqId = `req_${params.agent.agentId}_${dateStr.replace(/-/g, '')}_${Math.random().toString(36).slice(2, 7)}`;
    const isWeekend = isWeekendDate(dateStr);
    const maxSlots = calculateDailyCap(params.lob, dateStr);

    try {
      await runTransaction(db, async (tx) => {
        const lockRef = doc(db, 'dateLocks', lockId);
        const quotaRef = doc(db, 'dailyQuotas', quotaKey);
        const reqRef = doc(db, 'requests', reqId);

        const [lockSnap, quotaSnap] = await Promise.all([
          tx.get(lockRef),
          tx.get(quotaRef),
        ]);

        if (lockSnap.exists()) {
          throw new Error('Duplicate request: you already have an active request on this date.');
        }

        if (params.lob.blackoutDates.includes(dateStr)) {
          throw new Error('Blackout date: requests are locked by WFM for this date.');
        }

        if (params.code !== 'SWAP') {
          const currentUsed = quotaSnap.exists() ? (quotaSnap.data().usedSlots as number) : 0;
          if (currentUsed + 1 > maxSlots) {
            throw new Error(`Daily quota full (${currentUsed}/${maxSlots}) for ${params.lob.name}.`);
          }

          if (quotaSnap.exists()) {
            tx.update(quotaRef, {
              usedSlots: currentUsed + 1,
              maxSlots,
              lastRequestId: reqId,
              updatedAt: serverTimestamp(),
            });
          } else {
            tx.set(quotaRef, {
              lobId: params.lob.id,
              date: dateStr,
              isWeekend,
              usedSlots: 1,
              maxSlots,
              lastRequestId: reqId,
              updatedAt: serverTimestamp(),
            });
          }
        }

        tx.set(lockRef, {
          agentId: params.agent.agentId,
          ownerUid: params.uid,
          date: dateStr,
          requestId: reqId,
          teamLeaderUid: params.agent.teamLeaderUid,
          createdAt: serverTimestamp(),
        });

        tx.set(reqRef, {
          id: reqId,
          ownerUid: params.uid,
          agentId: params.agent.agentId,
          agentName: params.agent.agentName,
          lobId: params.lob.id,
          lobName: params.lob.name,
          teamLeader: params.agent.teamLeader,
          teamLeaderUid: params.agent.teamLeaderUid,
          shift: agentShift,
          date: dateStr,
          isWeekend,
          code: params.code,
          swapPartnerName: params.code === 'SWAP' ? cleanPartner : '',
          swapPartnerAgentId: cleanPartnerAgentId,
          swapPartnerUid: cleanPartnerUid,
          swapPartnerStatus,
          reason: cleanReason,
          status: 'Pending',
          tlNote: '',
          wfmNote: '',
          tlReviewedBy: '',
          wfmReviewedBy: '',
          auditLog: [
            makeAuditEntry(
              params.code === 'SWAP' ? `Submitted SWAP w/ ${cleanPartner}` : `Submitted ${params.code}`,
              params.agent.agentName,
              'Agent',
              cleanReason
            ),
          ],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });

      succeededDates.push(dateStr);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to submit request';
      if (msg.includes('Missing or insufficient permissions')) {
        handleFirestoreError(error, OperationType.CREATE, `requests/${reqId}`);
      }
      failedDates.push({ date: dateStr, reason: msg });
    }
  }

  return { succeededDates, failedDates };
}

export async function cancelPendingRequest(req: ScheduleRequest): Promise<void> {
  const reqRef = doc(db, 'requests', req.id);
  const lockRef = doc(db, 'dateLocks', `${req.agentId}_${req.date}`);
  const quotaRef = doc(db, 'dailyQuotas', `${req.lobId}_${req.date}`);

  try {
    await runTransaction(db, async (tx) => {
      const [reqSnap, lockSnap, quotaSnap] = await Promise.all([
        tx.get(reqRef),
        tx.get(lockRef),
        tx.get(quotaRef),
      ]);

      if (!reqSnap.exists()) return;
      const liveReq = reqSnap.data() as ScheduleRequest;
      if (liveReq.status !== 'Pending') {
        throw new Error('Only Pending requests can be cancelled.');
      }

      tx.delete(reqRef);
      if (lockSnap.exists()) {
        tx.delete(lockRef);
      }
      if (liveReq.code !== 'SWAP' && quotaSnap.exists()) {
        const used = quotaSnap.data().usedSlots as number;
        if (used > 0) {
          tx.update(quotaRef, {
            usedSlots: used - 1,
            lastRequestId: req.id,
            updatedAt: serverTimestamp(),
          });
        }
      }
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.DELETE, `requests/${req.id}`);
  }
}

export async function respondToSwapRequest(params: {
  request: ScheduleRequest;
  decision: 'Accepted' | 'Declined';
  responderName: string;
}): Promise<void> {
  const { request: req, decision, responderName } = params;
  const reqRef = doc(db, 'requests', req.id);
  const lockRef = doc(db, 'dateLocks', `${req.agentId}_${req.date}`);

  try {
    await runTransaction(db, async (tx) => {
      const [reqSnap, lockSnap] = await Promise.all([tx.get(reqRef), tx.get(lockRef)]);
      if (!reqSnap.exists()) throw new Error('Swap request no longer exists.');
      const liveReq = reqSnap.data() as ScheduleRequest;
      if (liveReq.code !== 'SWAP' || liveReq.status !== 'Pending') {
        throw new Error('This swap request is no longer awaiting confirmation.');
      }

      const nextAudit = appendAuditLog(
        liveReq.auditLog,
        makeAuditEntry(
          decision === 'Accepted' ? 'Swap Partner Accepted' : 'Swap Partner Declined',
          responderName,
          'Swap Partner',
          decision === 'Accepted' ? 'Confirmed shift swap agreement' : 'Declined shift swap'
        )
      );

      if (decision === 'Accepted') {
        tx.update(reqRef, {
          swapPartnerStatus: 'Accepted',
          auditLog: nextAudit,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.update(reqRef, {
          swapPartnerStatus: 'Declined',
          status: 'Rejected',
          auditLog: nextAudit,
          updatedAt: serverTimestamp(),
        });
        if (lockSnap.exists()) {
          tx.delete(lockRef);
        }
      }
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `requests/${req.id}`);
  }
}

export async function reviewRequestAsTL(params: {
  request: ScheduleRequest;
  decision: 'TL Approved' | 'Rejected';
  note: string;
  reviewerName: string;
}): Promise<void> {
  const { request: req, decision, reviewerName } = params;
  const cleanNote = sanitizeText(params.note, VALIDATION_LIMITS.NOTE_MAX);
  const cleanReviewer = sanitizeText(reviewerName, VALIDATION_LIMITS.NAME_MAX);

  const reqRef = doc(db, 'requests', req.id);
  const lockRef = doc(db, 'dateLocks', `${req.agentId}_${req.date}`);
  const quotaRef = doc(db, 'dailyQuotas', `${req.lobId}_${req.date}`);

  try {
    await runTransaction(db, async (tx) => {
      const [reqSnap, lockSnap, quotaSnap] = await Promise.all([
        tx.get(reqRef),
        tx.get(lockRef),
        tx.get(quotaRef),
      ]);

      if (!reqSnap.exists()) throw new Error('Request not found.');
      const liveReq = reqSnap.data() as ScheduleRequest;
      if (liveReq.status !== 'Pending') {
        throw new Error(`Request is already ${liveReq.status}.`);
      }

      const nextAudit = appendAuditLog(
        liveReq.auditLog,
        makeAuditEntry(
          decision === 'TL Approved' ? 'TL Approved' : 'TL Rejected',
          cleanReviewer,
          'Team Leader',
          cleanNote
        )
      );

      tx.update(reqRef, {
        status: decision,
        tlNote: cleanNote,
        tlReviewedBy: cleanReviewer,
        auditLog: nextAudit,
        updatedAt: serverTimestamp(),
      });

      // Release date lock and daily LOB slot when rejected
      if (decision === 'Rejected') {
        if (lockSnap.exists()) {
          tx.delete(lockRef);
        }
        if (liveReq.code !== 'SWAP' && quotaSnap.exists()) {
          const used = quotaSnap.data().usedSlots as number;
          if (used > 0) {
            tx.update(quotaRef, {
              usedSlots: used - 1,
              lastRequestId: req.id,
              updatedAt: serverTimestamp(),
            });
          }
        }
      }
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `requests/${req.id}`);
  }
}

export async function reviewRequestAsWFM(params: {
  request: ScheduleRequest;
  decision: 'WFM Approved' | 'Rejected';
  note: string;
  reviewerName: string;
}): Promise<void> {
  const { request: req, decision, reviewerName } = params;
  const cleanNote = sanitizeText(params.note, VALIDATION_LIMITS.NOTE_MAX);
  const cleanReviewer = sanitizeText(reviewerName, VALIDATION_LIMITS.NAME_MAX);

  const reqRef = doc(db, 'requests', req.id);
  const lockRef = doc(db, 'dateLocks', `${req.agentId}_${req.date}`);
  const quotaRef = doc(db, 'dailyQuotas', `${req.lobId}_${req.date}`);

  try {
    await runTransaction(db, async (tx) => {
      const [reqSnap, lockSnap, quotaSnap] = await Promise.all([
        tx.get(reqRef),
        tx.get(lockRef),
        tx.get(quotaRef),
      ]);

      if (!reqSnap.exists()) throw new Error('Request not found.');
      const liveReq = reqSnap.data() as ScheduleRequest;
      const wasActive = liveReq.status !== 'Rejected';

      const nextAudit = appendAuditLog(
        liveReq.auditLog,
        makeAuditEntry(
          decision === 'WFM Approved' ? 'WFM Approved' : 'WFM Rejected',
          cleanReviewer,
          'WFM Admin',
          cleanNote
        )
      );

      tx.update(reqRef, {
        status: decision,
        wfmNote: cleanNote,
        wfmReviewedBy: cleanReviewer,
        auditLog: nextAudit,
        updatedAt: serverTimestamp(),
      });

      if (decision === 'Rejected' && wasActive) {
        if (lockSnap.exists()) {
          tx.delete(lockRef);
        }
        if (liveReq.code !== 'SWAP' && quotaSnap.exists()) {
          const used = quotaSnap.data().usedSlots as number;
          if (used > 0) {
            tx.update(quotaRef, {
              usedSlots: used - 1,
              lastRequestId: req.id,
              updatedAt: serverTimestamp(),
            });
          }
        }
      }
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `requests/${req.id}`);
  }
}

export async function bulkReviewRequestsAsTL(params: {
  requests: ScheduleRequest[];
  decision: 'TL Approved' | 'Rejected';
  note: string;
  reviewerName: string;
}): Promise<{ succeeded: number; failed: number }> {
  let succeeded = 0;
  let failed = 0;
  for (const req of params.requests) {
    try {
      await reviewRequestAsTL({
        request: req,
        decision: params.decision,
        note: params.note,
        reviewerName: params.reviewerName,
      });
      succeeded += 1;
    } catch {
      failed += 1;
    }
  }
  return { succeeded, failed };
}

export async function bulkReviewRequestsAsWFM(params: {
  requests: ScheduleRequest[];
  decision: 'WFM Approved' | 'Rejected';
  note: string;
  reviewerName: string;
}): Promise<{ succeeded: number; failed: number }> {
  let succeeded = 0;
  let failed = 0;
  for (const req of params.requests) {
    try {
      await reviewRequestAsWFM({
        request: req,
        decision: params.decision,
        note: params.note,
        reviewerName: params.reviewerName,
      });
      succeeded += 1;
    } catch {
      failed += 1;
    }
  }
  return { succeeded, failed };
}

// ============================================================================
// WAITLIST QUEUE FOR FULL DATES
// ============================================================================

export async function joinWaitlist(params: {
  uid: string;
  agent: AgentProfile;
  lob: LobConfig;
  date: string;
  code: Exclude<RequestCode, 'SWAP'>;
  reason: string;
}): Promise<void> {
  const entryId = `${params.agent.agentId}_${params.date}`;
  const entryRef = doc(db, 'waitlist', entryId);
  const cleanReason = sanitizeText(params.reason, VALIDATION_LIMITS.REASON_MAX);
  const shift: ShiftWindow = normalizeShiftWindow(params.agent.shift);

  try {
    const existing = await getDoc(entryRef);
    if (existing.exists() && (existing.data() as WaitlistEntry).status === 'Waiting') {
      throw new Error(`You are already on the waitlist for ${params.date}.`);
    }

    await setDoc(entryRef, {
      id: entryId,
      ownerUid: params.uid,
      agentId: params.agent.agentId,
      agentName: params.agent.agentName,
      lobId: params.lob.id,
      lobName: params.lob.name,
      teamLeader: params.agent.teamLeader,
      teamLeaderUid: params.agent.teamLeaderUid,
      shift,
      date: params.date,
      code: params.code,
      reason: cleanReason,
      status: 'Waiting',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, `waitlist/${entryId}`);
  }
}

export async function leaveWaitlist(entryId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'waitlist', entryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `waitlist/${entryId}`);
  }
}

export async function promoteWaitlistEntry(params: {
  entry: WaitlistEntry;
  lob: LobConfig;
  reviewerName: string;
}): Promise<void> {
  const { entry, lob, reviewerName } = params;
  const entryRef = doc(db, 'waitlist', entry.id);
  const lockId = `${entry.agentId}_${entry.date}`;
  const lockRef = doc(db, 'dateLocks', lockId);
  const quotaKey = `${entry.lobId}_${entry.date}`;
  const quotaRef = doc(db, 'dailyQuotas', quotaKey);
  const reqId = `req_${entry.agentId}_${entry.date.replace(/-/g, '')}_${Math.random().toString(36).slice(2, 7)}`;
  const reqRef = doc(db, 'requests', reqId);
  const isWeekend = isWeekendDate(entry.date);
  const baseCap = calculateDailyCap(lob, entry.date);
  const cleanReviewer = sanitizeText(reviewerName, VALIDATION_LIMITS.NAME_MAX);

  try {
    await runTransaction(db, async (tx) => {
      const [entrySnap, lockSnap, quotaSnap] = await Promise.all([
        tx.get(entryRef),
        tx.get(lockRef),
        tx.get(quotaRef),
      ]);

      if (!entrySnap.exists() || (entrySnap.data() as WaitlistEntry).status !== 'Waiting') {
        throw new Error('This waitlist entry is no longer waiting.');
      }
      if (lockSnap.exists()) {
        throw new Error('Agent already has an active request on this date.');
      }

      const currentUsed = quotaSnap.exists() ? (quotaSnap.data().usedSlots as number) : 0;
      const nextUsed = currentUsed + 1;
      const nextMax = Math.max(baseCap, nextUsed);

      if (quotaSnap.exists()) {
        tx.update(quotaRef, {
          usedSlots: nextUsed,
          maxSlots: nextMax,
          lastRequestId: reqId,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(quotaRef, {
          lobId: entry.lobId,
          date: entry.date,
          isWeekend,
          usedSlots: 1,
          maxSlots: nextMax,
          lastRequestId: reqId,
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(lockRef, {
        agentId: entry.agentId,
        ownerUid: entry.ownerUid,
        date: entry.date,
        requestId: reqId,
        teamLeaderUid: entry.teamLeaderUid,
        createdAt: serverTimestamp(),
      });

      tx.set(reqRef, {
        id: reqId,
        ownerUid: entry.ownerUid,
        agentId: entry.agentId,
        agentName: entry.agentName,
        lobId: entry.lobId,
        lobName: entry.lobName,
        teamLeader: entry.teamLeader,
        teamLeaderUid: entry.teamLeaderUid,
        shift: entry.shift,
        date: entry.date,
        isWeekend,
        code: entry.code,
        swapPartnerName: '',
        swapPartnerAgentId: '',
        swapPartnerUid: '',
        swapPartnerStatus: 'N/A',
        reason: entry.reason,
        status: 'WFM Approved',
        tlNote: '',
        wfmNote: 'Promoted from waitlist',
        tlReviewedBy: '',
        wfmReviewedBy: cleanReviewer,
        auditLog: [
          makeAuditEntry('Joined Waitlist', entry.agentName, 'Agent', entry.reason),
          makeAuditEntry('Promoted from Waitlist', cleanReviewer, 'WFM Admin', 'Slot assigned & WFM Approved'),
        ],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.update(entryRef, {
        status: 'Promoted',
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `waitlist/${entry.id}`);
  }
}

// ============================================================================
// WFM ADMIN: LOB QUOTA ENGINE, SETTINGS & AGENT DIRECTORY
// ============================================================================

export async function saveLobConfig(lob: Omit<LobConfig, 'updatedAt'>): Promise<void> {
  const id = slugifyId(lob.id || lob.name, VALIDATION_LIMITS.LOB_ID_MAX);
  if (!id || !VALIDATION_LIMITS.ID_PATTERN.test(id)) {
    throw new Error('LOB ID must contain only letters, numbers, hyphens, or underscores.');
  }
  const cleanName = sanitizeText(lob.name, VALIDATION_LIMITS.LOB_NAME_MAX);
  if (!cleanName) throw new Error('LOB Name is required.');

  const hc = Math.max(
    VALIDATION_LIMITS.HEADCOUNT_MIN,
    Math.min(VALIDATION_LIMITS.HEADCOUNT_MAX, Math.round(lob.activeHeadcount))
  );
  const wdPct = Math.max(0, Math.min(100, Number(lob.weekdayQuotaPct) || 0));
  const wePct = Math.max(0, Math.min(100, Number(lob.weekendQuotaPct) || 0));
  const wdOverride = Math.max(-1, Math.min(5000, Math.round(lob.weekdaySlotOverride)));
  const weOverride = Math.max(-1, Math.min(5000, Math.round(lob.weekendSlotOverride)));
  const cleanBlackouts = Array.from(
    new Set(lob.blackoutDates.filter((d) => VALIDATION_LIMITS.DATE_PATTERN.test(d)))
  )
    .sort()
    .slice(0, VALIDATION_LIMITS.BLACKOUT_DATES_MAX);

  const path = `lobs/${id}`;
  try {
    await setDoc(doc(db, 'lobs', id), {
      id,
      name: cleanName,
      activeHeadcount: hc,
      weekdayQuotaPct: wdPct,
      weekendQuotaPct: wePct,
      weekdaySlotOverride: wdOverride,
      weekendSlotOverride: weOverride,
      blackoutDates: cleanBlackouts,
      active: Boolean(lob.active),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteLobConfig(lobId: string): Promise<void> {
  const path = `lobs/${lobId}`;
  try {
    await deleteDoc(doc(db, 'lobs', lobId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveWfmSettings(
  settings: Omit<WfmSettings, 'updatedAt' | 'updatedBy'>,
  adminUid: string
): Promise<void> {
  const path = 'settings/wfmConfig';
  try {
    await setDoc(doc(db, 'settings', 'wfmConfig'), {
      cutoffDaysBeforeWeekStart: Math.max(0, Math.min(30, Math.round(settings.cutoffDaysBeforeWeekStart))),
      weekStartDay: Math.max(0, Math.min(6, Math.round(settings.weekStartDay))),
      maxReqOffPerWeek: Math.max(1, Math.min(7, Math.round(settings.maxReqOffPerWeek))),
      maxReqOffPerMonth: Math.max(1, Math.min(31, Math.round(settings.maxReqOffPerMonth))),
      weekendFairnessWindowDays: Math.max(7, Math.min(365, Math.round(settings.weekendFairnessWindowDays))),
      weekendFairnessThreshold: Math.max(1, Math.min(20, Math.round(settings.weekendFairnessThreshold))),
      announcement: sanitizeText(settings.announcement ?? '', VALIDATION_LIMITS.ANNOUNCEMENT_MAX),
      updatedBy: adminUid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function upsertAgentProfile(
  agent: Omit<AgentProfile, 'updatedAt'>
): Promise<void> {
  const cleanId = sanitizeAgentId(agent.agentId);
  if (!cleanId) throw new Error('Valid Agent ID is required.');
  const path = `agents/${cleanId}`;
  const al = Math.max(
    0,
    Math.min(
      VALIDATION_LIMITS.LEAVE_BALANCE_MAX,
      Math.round(typeof agent.alBalance === 'number' ? agent.alBalance : 12)
    )
  );
  const sl = Math.max(
    0,
    Math.min(
      VALIDATION_LIMITS.LEAVE_BALANCE_MAX,
      Math.round(typeof agent.slBalance === 'number' ? agent.slBalance : 10)
    )
  );

  try {
    await setDoc(doc(db, 'agents', cleanId), {
      agentId: cleanId,
      agentName: sanitizeText(agent.agentName, VALIDATION_LIMITS.NAME_MAX),
      lobId: agent.lobId,
      lobName: sanitizeText(agent.lobName, VALIDATION_LIMITS.LOB_NAME_MAX),
      teamLeader: sanitizeText(agent.teamLeader, VALIDATION_LIMITS.NAME_MAX),
      teamLeaderUid: agent.teamLeaderUid ?? '',
      role: agent.role,
      shift: normalizeShiftWindow(agent.shift),
      alBalance: al,
      slBalance: sl,
      claimedUid: agent.claimedUid ?? '',
      active: Boolean(agent.active),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function toggleAgentActive(agentId: string, active: boolean): Promise<void> {
  const path = `agents/${agentId}`;
  try {
    await updateDoc(doc(db, 'agents', agentId), {
      active,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function bulkImportAgents(
  rows: BulkAgentRow[],
  existingAgents: AgentProfile[]
): Promise<{ imported: number }> {
  const validRows = rows.filter((r) => !r.error);
  if (validRows.length === 0) return { imported: 0 };

  const existingById = new Map(existingAgents.map((a) => [a.agentId, a]));
  // Match known TL UIDs by TL name if a TL already claimed a profile
  const tlUidByName = new Map<string, string>();
  for (const a of existingAgents) {
    if (a.role === 'tl' && a.claimedUid) {
      tlUidByName.set(a.agentName.toLowerCase(), a.claimedUid);
    }
  }

  try {
    // Chunk into batches of 400 to safely scale past 500+ agents (Firestore limit is 500 ops/batch)
    const CHUNK_SIZE = 400;
    for (let i = 0; i < validRows.length; i += CHUNK_SIZE) {
      const chunk = validRows.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);

      for (const row of chunk) {
        const prev = existingById.get(row.agentId);
        const tlUid =
          prev?.teamLeaderUid || tlUidByName.get(row.teamLeader.toLowerCase()) || '';

        batch.set(doc(db, 'agents', row.agentId), {
          agentId: row.agentId,
          agentName: row.agentName,
          lobId: row.lobId,
          lobName: row.lobName,
          teamLeader: row.teamLeader,
          teamLeaderUid: tlUid,
          role: row.role,
          shift: normalizeShiftWindow(row.shift ?? prev?.shift),
          alBalance: row.alBalance ?? prev?.alBalance ?? 12,
          slBalance: row.slBalance ?? prev?.slBalance ?? 10,
          claimedUid: prev?.claimedUid ?? '',
          active: true,
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
    }

    return { imported: validRows.length };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'agents');
  }
}

export const collectionRefs = {
  lobs: () => collection(db, 'lobs'),
  agents: () => collection(db, 'agents'),
  requests: () => collection(db, 'requests'),
  dailyQuotas: () => collection(db, 'dailyQuotas'),
  settingsDoc: () => doc(db, 'settings', 'wfmConfig'),
};
