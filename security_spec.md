# Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Identity Isolation**: Only verified, authenticated users (`request.auth != null && request.auth.token.email_verified == true`) may access `/users/{userId}/...`, and only when `request.auth.uid == userId`.
2. **PII Isolation**: User emails and profile metadata live strictly under `/users/{userId}/private/profile`, readable and writable only by `userId`.
3. **Owner Binding & Immutability**: Every `MinutesFile` and `TemplateProfile` must carry `ownerId == request.auth.uid == userId` and `id == {fileId|templateId}`. Neither `id`, `ownerId`, nor `createdAt` may ever change on update.
4. **Group Membership, Owner Control, Default Template & Self-Leave (`/groups/{groupId}`)**: Groups are readable/listable strictly by users whose verified lowercase email appears in `memberEmails` (`userEmail() in resource.data.memberEmails`). Group details, members, and optional default template settings (`defaultTemplateId`, `defaultTemplateName`, `defaultTemplateConfig` validated via `isValidTemplateConfig`) can be modified exclusively by `ownerId == request.auth.uid`; any non-owner invited member may update `memberEmails`/`members` solely to remove their own email (self-leave). `ownerEmail` must always stay in `memberEmails`. No chairperson role holds special group privileges.
5. **Collaborative Minutes & Secretary-Only Control (`/minutes/{minutesId}`)**:
   - Accessible (`get`/`list`) only when verified user's lowercase email is in `participantEmails` (always including `creatorEmail`).
   - Created strictly with `status == 'open'`, `creatorUid == request.auth.uid`, and `creatorEmail == userEmail()`. The creator is the sole Secretary (دبیر) with special privileges; all other participants (including any chairperson) are regular members.
   - Mutable (`update`) strictly while `existing().status == 'open'`.
   - Content/metadata edits require exclusively `request.auth.uid == existing().creatorUid` (Secretary/Creator only).
   - Closing (`status -> 'closed'`, setting `closedAt == request.time`, `closedByUid`, `closedByEmail`) is restricted exclusively to `request.auth.uid == existing().creatorUid` (Secretary/Creator only, and enforced at the application layer to require at least 2/3 present participant approvals). Once `status == 'closed'`, no updates or deletes on `/minutes/{minutesId}` are permitted by anyone.
6. **Master Gate Comments & Immutable Approvals (`/minutes/{minutesId}/comments`, `/approvals`)**:
   - Comments (`agenda`, `summary`, `resolutions`, `decisions`) can only be created when the parent `/minutes/{minutesId}` exists, has `status == 'open'`, and includes `userEmail()` in `participantEmails`.
   - Comments are append-only (`allow update: if false`), deletable only by author while parent minutes is `open`.
   - Approvals are keyed strictly by `approverUid == request.auth.uid`, can be created by verified participants in `parentData.participantEmails` while the parent minutes is `open` or `closed`, cannot be updated (`allow update: if false`), and can only be deleted by the approver or the secretary (`creatorUid`) while the parent minutes is `open` (permanently immutable once `closed`).
   - Change audit logs (`/minutes/{minutesId}/changeLogs/{logId}`) are append-only (`allow update: if false; allow delete: if false`), readable/listable by all verified participants in `resource.data.participantEmails`, and creatable only by authorized editors (`creatorUid`, or group owner on `members_synced`) with `actorUid == request.auth.uid`, `actorEmail == userEmail()`, `createdAt == request.time`, and `participantEmails == parentData.participantEmails`.
7. **Temporal & Schema Integrity**: `createdAt == request.time` on `create`; `updatedAt == request.time` on both `create` and `update`; `hasAll` + `hasOnly` key checks, `.size()` bounds, and `allow list` cost-guarded without `get()`/`exists()`.

## 2. "Dirty Dozen" Adversarial Payloads (Must All Be Denied)
1. **Unauthenticated read/write**: Request with `request.auth == null` -> `PERMISSION_DENIED`.
2. **Unverified email write**: Authenticated request with `email_verified == false` -> `PERMISSION_DENIED`.
3. **Cross-user / non-participant access**: Non-member tries to `get`, `list`, `create`, `update`, or `delete` `/groups/...` or `/minutes/...` -> `PERMISSION_DENIED`.
4. **Owner / author spoofing on create**: Creating group with `ownerId != request.auth.uid` or comment with `authorEmail != userEmail()` -> `PERMISSION_DENIED`.
5. **Post-close mutation attack**: Secretary (creator) or any participant attempts to edit, close again, comment on, or delete an approval on a `status == 'closed'` minutes -> `PERMISSION_DENIED`.
6. **Unauthorized edit/close attack**: Any participant who is NOT `creatorUid` (including someone listed as chairperson) tries to edit content, rename, delete, or set `status: 'closed'` -> `PERMISSION_DENIED`.
7. **Approval spoofing or retraction**: User writes `/approvals/{otherUid}`, attempts to `update` an existing approval, or attempts to `delete` an approval after closing -> `PERMISSION_DENIED`.
8. **Shadow / ghost field injection**: Payload adds `isAdmin: true` or unexpected keys -> `PERMISSION_DENIED`.
9. **Timestamp forgery**: Payload passes client-forged `createdAt`, `updatedAt`, `closedAt`, or `approvedAt` != `request.time` -> `PERMISSION_DENIED`.
10. **Immutable field mutation**: Update modifies `createdAt`, `createdAtLabel`, `creatorUid`, `creatorEmail`, or `id` -> `PERMISSION_DENIED`.
11. **String / Array exhaustion**: `comment.text > 2000`, `participantEmails > 60`, `summary > 50,000` -> `PERMISSION_DENIED`.
12. **Blanket list query bypass**: Querying `/groups` or `/minutes` without matching `participantEmails`/`memberEmails` `array-contains` constraint -> `PERMISSION_DENIED`.
