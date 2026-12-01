# ShiftDesk Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants

1. **Identity Integrity**: Every `ScheduleRequest` and `DateLock` created by an agent must set `ownerUid == request.auth.uid`, match an existing active `/agents/{agentId}` and `/lobs/{lobId}`, and require `request.auth.token.email_verified == true`.
2. **No Self-Assigned Privileges**: A non-admin user creating or updating `/users/{uid}` can never set `role` to `'admin'` or `'tl'` unless verified against a trusted `/admins/{uid}` grant or an admin-provisioned `/agents/{agentId}` with `role == 'tl'` claimed by that user.
3. **PII Isolation**: `/users/{uid}` contains email addresses and is strictly readable only by the owner (`request.auth.uid == uid`) or a WFM Admin.
4. **Duplicate-Date Atomicity**: Creating a `ScheduleRequest` requires an atomic sibling `/dateLocks/{agentId}_{date}` created in the same batch (`existsAfter` + `getAfter().data.requestId == requestId`). A second active request for the same `(agentId, date)` fails because `/dateLocks/{agentId}_{date}` already exists.
5. **Quota & Blackout Enforcement**: Creating a slot-consuming request (`REQ OFF`, `AL`, `SL`, `EL`) verifies the date is not in the LOB's `blackoutDates` and atomically increments `/dailyQuotas/{lobId}_{date}.usedSlots` while enforcing `usedSlots <= maxSlots` and `maxSlots <= calculatedLobCap`.
6. **Two-Stage Approval & Terminal State Locking**: Agents can only create `Pending` requests and cancel their own `Pending` requests. Team Leaders can only review requests belonging to their team (`teamLeaderUid == request.auth.uid`) from `Pending` to `TL Approved` or `Rejected`. Only WFM Admins can issue `WFM Approved` or override terminal states (`WFM Approved`, `Rejected`).
7. **Temporal Integrity & Path Hardening**: All `createdAt`/`updatedAt` timestamps must equal `request.time`. All document IDs are validated against `^[a-zA-Z0-9_\-]+$` with max length 128, and all string fields have strict `.size()` caps.

## 2. The "Dirty Dozen" Adversarial Payloads

1. **Privilege Escalation (User Self-Admin)**: Agent tries to create `/users/{uid}` with `role: "admin"`. -> `PERMISSION_DENIED`.
2. **Email Spoofing (Unverified Admin Email)**: Unverified token (`email_verified: false`) matching admin email attempts to write `/lobs/asl`. -> `PERMISSION_DENIED`.
3. **PII Snooping**: Agent A attempts `get` on `/users/{agentB_uid}`. -> `PERMISSION_DENIED`.
4. **Identity Spoofing on Request**: Agent A submits `/requests/req1` with `ownerUid: "agentB_uid"`. -> `PERMISSION_DENIED`.
5. **State Shortcutting on Create**: Agent creates `/requests/req2` with `status: "WFM Approved"`. -> `PERMISSION_DENIED`.
6. **Shadow Field Injection**: Agent creates `/requests/req3` with extra ghost field `isPriority: true`. -> `PERMISSION_DENIED`.
7. **Duplicate Date Bypass**: Agent creates `/requests/req4` without creating the matching atomic `/dateLocks/{agentId}_{date}`. -> `PERMISSION_DENIED`.
8. **Quota Overflow Attack**: Agent increments `/dailyQuotas/asl_2026-12-15` so `usedSlots > maxSlots` or inflates `maxSlots` above the LOB cap. -> `PERMISSION_DENIED`.
9. **Blackout Date Submission**: Agent submits a `REQ OFF` on a date listed in `/lobs/asl.blackoutDates`. -> `PERMISSION_DENIED`.
10. **Cross-Team TL Approval**: Team Leader A attempts to approve a request where `teamLeaderUid == "tlB_uid"`. -> `PERMISSION_DENIED`.
11. **Terminal State Tampering**: Team Leader attempts to change a `WFM Approved` request back to `Rejected`. -> `PERMISSION_DENIED`.
12. **Resource Poisoning / Backdated Timestamp**: Agent submits a 1,000-character `reason` or a backdated `createdAt` not equal to `request.time`. -> `PERMISSION_DENIED`.
