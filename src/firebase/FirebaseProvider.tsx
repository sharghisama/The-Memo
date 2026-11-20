import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  GoogleAuthProvider,
  type User,
  onAuthStateChanged,
  reauthenticateWithPopup,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  Timestamp,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  enableNetwork,
  getDoc,
  getDocs,
  onSnapshot,
  onSnapshotsInSync,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  waitForPendingWrites,
  where,
} from 'firebase/firestore';
import {
  auth,
  db,
  firestorePersistenceEnabled,
  googleGmailProvider,
  googleProvider,
} from '../firebase';
import type {
  CommentSectionKey,
  GroupMember,
  InviteRole,
  MeetingGroup,
  MeetingMinutesData,
  MinutesApproval,
  MinutesChangeActionType,
  MinutesChangeLog,
  MinutesComment,
  MinutesInvite,
  ParticipantInfo,
  SavedMinutesFile,
  SavedTemplateProfile,
  TemplateConfig,
} from '../types/minutes';
import { toPersianDigits } from '../utils/persianNumbers';
import { buildMinutesChangeDescriptions } from '../utils/minutesChangeLog';
import { sendEmailViaGmailApi } from '../utils/gmailSender';
import {
  OperationType,
  formatFirebaseUserMessage,
  handleFirestoreError,
} from './errors';
import { DEFAULT_TEMPLATE_CONFIG } from '../data/presets';
import {
  BLUEPRINT_LIMITS,
  DEFAULT_GROUP_TEMPLATE_ID,
  DEFAULT_GROUP_TEMPLATE_NAME,
  VALID_COMMENT_SECTIONS,
  computeApprovalQuorum,
  findLinkedAttendeeForEmail,
  generateFirestoreDocId,
  generateInviteToken,
  getAttendanceStatusChangedEmails,
  hasMinutesContentChanged,
  isAttendeePresentOrLate,
  isUserSecretaryOfFile,
  isValidFirestoreId,
  isValidInviteToken,
  normalizeEmail,
  sanitizeCommentText,
  sanitizeFileName,
  sanitizeGroupMembersList,
  sanitizeGroupPayload,
  sanitizeMinutesDataForFirestore,
  sanitizeTemplateConfigForFirestore,
  sanitizeTemplateName,
  validateSharedMinutesPayload,
} from './schemas';

export interface SaveMinutesFileArgs {
  existingFileId?: string | null;
  fileName?: string;
  minutesData: MeetingMinutesData;
  templateConfig: TemplateConfig;
  exported?: boolean;
  groupId?: string;
  groupName?: string;
  chairpersonEmail?: string;
  chairpersonName?: string;
  participants?: ParticipantInfo[];
  forceShared?: boolean;
}

export interface SaveGroupArgs {
  name: string;
  description?: string;
  defaultChairpersonEmail?: string;
  defaultTemplateId?: string;
  defaultTemplateName?: string;
  defaultTemplateConfig?: TemplateConfig;
  members: GroupMember[];
}

export interface InvitePreviewInfo {
  token: string;
  minutesId: string;
  minutesTitle: string;
  role: InviteRole;
  isAttendee: boolean;
  createdByName: string;
  alreadyMember: boolean;
  alreadySecretary: boolean;
  alreadyConfirmedAttendee: boolean;
  isClosed: boolean;
  allowLinkInvites: boolean;
}

export interface AcceptInviteResult {
  minutesId: string;
  role: InviteRole;
  isAttendee: boolean;
  joinedAsAttendee: boolean;
  minutesTitle: string;
  alreadySecretary: boolean;
  alreadyMember: boolean;
  upgradedToEditor: boolean;
  upgradedToCommenter: boolean;
}

export interface InviteMemberByEmailArgs {
  minutesId: string;
  email: string;
  name?: string;
  role: InviteRole;
  isAttendee: boolean;
}

interface FirebaseContextValue {
  user: User | null;
  userEmail: string;
  authReady: boolean;
  isSigningIn: boolean;
  authError: string | null;
  isOnline: boolean;
  hasPendingSync: boolean;
  persistenceEnabled: boolean;
  clearAuthError: () => void;
  signInWithGoogle: () => Promise<User | null>;
  logout: () => Promise<void>;
  cloudFiles: SavedMinutesFile[];
  archivedMinutesIds: string[];
  filesLoading: boolean;
  cloudTemplates: SavedTemplateProfile[];
  templatesLoading: boolean;
  groups: MeetingGroup[];
  groupsLoading: boolean;
  activeCollabMinutesId: string | null;
  setActiveCollabMinutesId: (minutesId: string | null) => void;
  activeComments: MinutesComment[];
  activeApprovals: MinutesApproval[];
  activeChangeLogs: MinutesChangeLog[];
  activeInvites: MinutesInvite[];
  collabLoading: boolean;
  saveMinutesFile: (args: SaveMinutesFileArgs) => Promise<string>;
  duplicateMinutesFile: (source: SavedMinutesFile) => Promise<string>;
  renameMinutesFile: (fileId: string, newName: string) => Promise<void>;
  deleteMinutesFile: (fileId: string) => Promise<void>;
  archiveMinutesFile: (fileId: string) => Promise<void>;
  unarchiveMinutesFile: (fileId: string) => Promise<void>;
  closeSharedMinutes: (minutesId: string) => Promise<void>;
  createMinutesInvite: (
    minutesId: string,
    role: InviteRole,
    minutesTitle?: string,
    isAttendee?: boolean
  ) => Promise<MinutesInvite>;
  previewMinutesInvite: (inviteToken: string) => Promise<InvitePreviewInfo>;
  revokeMinutesInvite: (inviteToken: string) => Promise<void>;
  removeMinutesEditor: (minutesId: string, editorEmail: string) => Promise<void>;
  setMinutesAllowLinkInvites: (minutesId: string, allowLinkInvites: boolean) => Promise<void>;
  inviteMemberByEmail: (args: InviteMemberByEmailArgs) => Promise<void>;
  updateParticipantRole: (minutesId: string, targetEmail: string, role: InviteRole) => Promise<void>;
  transferMinutesSecretary: (minutesId: string, targetEmail: string) => Promise<void>;
  acceptMinutesInvite: (
    inviteToken: string,
    options?: { acceptAsAttendee?: boolean }
  ) => Promise<AcceptInviteResult>;
  confirmMyAttendanceLink: (minutesId: string) => Promise<void>;
  updateMyAttendeeProfile: (
    minutesId: string,
    profile: { name: string; role: string }
  ) => Promise<void>;
  unlinkMyAttendance: (minutesId: string) => Promise<void>;
  addSectionComment: (
    minutesId: string,
    sectionKey: CommentSectionKey,
    text: string
  ) => Promise<void>;
  deleteSectionComment: (minutesId: string, commentId: string) => Promise<void>;
  approveSharedMinutes: (minutesId: string) => Promise<void>;
  createGroup: (args: SaveGroupArgs) => Promise<string>;
  updateGroup: (groupId: string, args: SaveGroupArgs) => Promise<void>;
  leaveGroup: (groupId: string) => Promise<void>;
  deleteGroup: (groupId: string) => Promise<void>;
  hasGmailToken: boolean;
  connectGmailAccess: () => Promise<boolean>;
  sendGmailNotification: (args: {
    toEmails: string[];
    subject: string;
    htmlBody: string;
  }) => Promise<void>;
  saveCloudTemplate: (name: string, config: TemplateConfig) => Promise<void>;
  deleteCloudTemplate: (templateId: string) => Promise<void>;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

export function formatPersianDateTime(ms: number): string {
  if (!ms) return '';
  try {
    const formatted = new Intl.DateTimeFormat('fa-IR', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
    return toPersianDigits(formatted);
  } catch {
    return '';
  }
}

function formatPersianDateOnly(ms: number): string {
  try {
    return toPersianDigits(new Intl.DateTimeFormat('fa-IR').format(new Date(ms)));
  } catch {
    return '';
  }
}

function timestampToMs(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (
    val &&
    typeof val === 'object' &&
    'toMillis' in val &&
    typeof (val as { toMillis: unknown }).toMillis === 'function'
  ) {
    return (val as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

function nullableTimestampToMs(val: unknown): number | null {
  if (!val) return null;
  if (val instanceof Timestamp) return val.toMillis();
  if (
    val &&
    typeof val === 'object' &&
    'toMillis' in val &&
    typeof (val as { toMillis: unknown }).toMillis === 'function'
  ) {
    return (val as { toMillis: () => number }).toMillis();
  }
  return null;
}

export const FirebaseProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [personalFiles, setPersonalFiles] = useState<SavedMinutesFile[]>([]);
  const [personalLoading, setPersonalLoading] = useState(false);
  const [sharedFiles, setSharedFiles] = useState<SavedMinutesFile[]>([]);
  const [sharedLoading, setSharedLoading] = useState(false);
  const [archivedMinutesIds, setArchivedMinutesIds] = useState<string[]>([]);
  const [cloudTemplates, setCloudTemplates] = useState<SavedTemplateProfile[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [groups, setGroups] = useState<MeetingGroup[]>([]);
  const [groupsLoading, setGroupsLoading] = useState(false);

  const [activeCollabMinutesId, setActiveCollabMinutesId] = useState<string | null>(null);
  const [activeComments, setActiveComments] = useState<MinutesComment[]>([]);
  const [activeApprovals, setActiveApprovals] = useState<MinutesApproval[]>([]);
  const [activeChangeLogs, setActiveChangeLogs] = useState<MinutesChangeLog[]>([]);
  const [allCreatedInvites, setAllCreatedInvites] = useState<MinutesInvite[]>([]);
  const [collabLoading, setCollabLoading] = useState(false);

  const gmailAccessTokenRef = useRef<string | null>(null);
  const [hasGmailToken, setHasGmailToken] = useState(false);
  const popupInFlightRef = useRef(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [hasPendingSync, setHasPendingSync] = useState<boolean>(false);
  const pendingWritesCountRef = useRef(0);

  const userEmail = normalizeEmail(user?.email || '');

  // Track browser online/offline state and Firestore persistent cache synchronization
  useEffect(() => {
    const syncWhenOnline = () => {
      setIsOnline(true);
      void enableNetwork(db).catch(() => undefined);
      void waitForPendingWrites(db)
        .then(() => {
          if (pendingWritesCountRef.current === 0) {
            setHasPendingSync(false);
          }
        })
        .catch(() => undefined);
    };

    const handleOffline = () => {
      setIsOnline(false);
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('online', syncWhenOnline);
      window.addEventListener('offline', handleOffline);
    }

    const unsubSync = onSnapshotsInSync(db, () => {
      if (typeof navigator === 'undefined' || navigator.onLine) {
        if (pendingWritesCountRef.current === 0) {
          setHasPendingSync(false);
        }
      }
    });

    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', syncWhenOnline);
        window.removeEventListener('offline', handleOffline);
      }
      unsubSync();
    };
  }, []);

  // Commit writes with Firestore offline persistence support (queues locally when offline & syncs on reconnect)
  const commitOfflineAwareWrite = async (
    writePromise: Promise<unknown>,
    operationType: OperationType,
    docPath: string
  ): Promise<void> => {
    const browserOffline = typeof navigator !== 'undefined' && !navigator.onLine;
    pendingWritesCountRef.current += 1;
    setHasPendingSync(true);

    const trackedPromise = writePromise.then(
      () => {
        pendingWritesCountRef.current = Math.max(0, pendingWritesCountRef.current - 1);
        if (pendingWritesCountRef.current === 0) {
          setHasPendingSync(false);
        }
      },
      (error) => {
        pendingWritesCountRef.current = Math.max(0, pendingWritesCountRef.current - 1);
        if (pendingWritesCountRef.current === 0) {
          setHasPendingSync(false);
        }
        throw error;
      }
    );

    if (browserOffline) {
      void trackedPromise.catch((error) => {
        setAuthError(formatFirebaseUserMessage(error));
        try {
          handleFirestoreError(error, operationType, docPath);
        } catch {
          // Structured error already logged for post-reconnect rejection
        }
      });
      return;
    }

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const onGoOffline = () => {
        if (settled) return;
        settled = true;
        if (typeof window !== 'undefined') {
          window.removeEventListener('offline', onGoOffline);
        }
        void trackedPromise.catch((error) => {
          setAuthError(formatFirebaseUserMessage(error));
          try {
            handleFirestoreError(error, operationType, docPath);
          } catch {
            // Structured error already logged for post-reconnect rejection
          }
        });
        resolve();
      };

      if (typeof window !== 'undefined') {
        window.addEventListener('offline', onGoOffline, { once: true });
      }

      trackedPromise.then(
        () => {
          if (settled) return;
          settled = true;
          if (typeof window !== 'undefined') {
            window.removeEventListener('offline', onGoOffline);
          }
          resolve();
        },
        (error) => {
          if (settled) return;
          settled = true;
          if (typeof window !== 'undefined') {
            window.removeEventListener('offline', onGoOffline);
          }
          reject(error);
        }
      );
    });
  };

  // Sync user's private profile document upon verified authentication
  const syncPrivateProfile = async (signedInUser: User) => {
    if (!signedInUser.emailVerified || !isValidFirestoreId(signedInUser.uid)) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    const profilePath = `users/${signedInUser.uid}/private/profile`;
    const profileRef = doc(db, 'users', signedInUser.uid, 'private', 'profile');

    const safePayload = {
      uid: signedInUser.uid,
      email: (signedInUser.email || '').slice(0, BLUEPRINT_LIMITS.EMAIL_MAX),
      displayName: toPersianDigits(signedInUser.displayName || '').slice(
        0,
        BLUEPRINT_LIMITS.DISPLAY_NAME_MAX
      ),
      photoURL: (signedInUser.photoURL || '').slice(0, BLUEPRINT_LIMITS.PHOTO_URL_MAX),
    };

    try {
      const snap = await getDoc(profileRef);
      if (!snap.exists()) {
        await setDoc(profileRef, {
          ...safePayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(profileRef, {
          email: safePayload.email,
          displayName: safePayload.displayName,
          photoURL: safePayload.photoURL,
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes('client is offline') || msg.includes('unavailable')) {
        return;
      }
      handleFirestoreError(error, OperationType.WRITE, profilePath);
    }
  };

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        gmailAccessTokenRef.current = null;
        setHasGmailToken(false);
        setPersonalFiles([]);
        setSharedFiles([]);
        setArchivedMinutesIds([]);
        setCloudTemplates([]);
        setGroups([]);
        setActiveComments([]);
        setActiveApprovals([]);
        setActiveChangeLogs([]);
        setAllCreatedInvites([]);
        setPersonalLoading(false);
        setSharedLoading(false);
        setTemplatesLoading(false);
        setGroupsLoading(false);
        setCollabLoading(false);
      } else {
        void syncPrivateProfile(nextUser).catch((err) => {
          setAuthError(formatFirebaseUserMessage(err));
        });
      }
    });
    return () => unsub();
  }, []);

  // Attach real-time Firestore listeners ONLY when auth is ready and user is authenticated
  useEffect(() => {
    if (!authReady || !user) return;

    const uid = user.uid;
    const emailLower = normalizeEmail(user.email || '');
    const displayName = toPersianDigits(user.displayName || emailLower || 'کاربر');
    const filesPath = `users/${uid}/minutesFiles`;
    const templatesPath = `users/${uid}/templates`;

    setPersonalLoading(true);
    setTemplatesLoading(true);

    // 1. Legacy personal minutes files
    const filesQuery = query(
      collection(db, 'users', uid, 'minutesFiles'),
      where('ownerId', '==', uid)
    );
    const unsubPersonal = onSnapshot(
      filesQuery,
      (snapshot) => {
        const list: SavedMinutesFile[] = snapshot.docs.map((docSnap) => {
          const d = docSnap.data();
          const createdAtMs = timestampToMs(d.createdAt);
          const updatedAtMs = timestampToMs(d.updatedAt);
          const minutesData = sanitizeMinutesDataForFirestore(
            d.minutesData as MeetingMinutesData
          );
          const templateConfig = sanitizeTemplateConfigForFirestore(
            d.templateConfig as TemplateConfig
          );

          return {
            id: docSnap.id,
            source: 'personal',
            ownerId: String(d.ownerId || uid),
            fileName: toPersianDigits(
              String(minutesData.title || d.title || d.fileName || 'صورت‌جلسه')
            ),
            title: toPersianDigits(
              String(minutesData.title || d.title || d.fileName || '')
            ),
            organizationName: toPersianDigits(
              String(d.organizationName || templateConfig.organizationName || '')
            ),
            meetingDate: toPersianDigits(String(d.meetingDate || minutesData.date || '')),
            lastExportedAt: toPersianDigits(String(d.lastExportedAt || '')),
            status: 'open',
            groupId: '',
            groupName: '',
            creatorUid: uid,
            creatorEmail: emailLower,
            creatorName: displayName,
            secretaryEmail: emailLower,
            secretaryName: displayName,
            chairpersonEmail: '',
            chairpersonName: toPersianDigits(minutesData.chairperson || ''),
            participantEmails: emailLower ? [emailLower] : [],
            participants: emailLower ? [{ email: emailLower, name: displayName }] : [],
            minutesData,
            templateConfig,
            createdAtMs,
            createdAtLabel: formatPersianDateTime(createdAtMs),
            updatedAtMs,
            updatedAtLabel: formatPersianDateTime(updatedAtMs),
            closedAtMs: null,
            closedAtLabel: '',
            closedByUid: '',
            closedByEmail: '',
            closedByName: '',
          };
        });
        if (snapshot.metadata.hasPendingWrites) {
          setHasPendingSync(true);
        }
        setPersonalFiles(list);
        setPersonalLoading(false);
      },
      (error) => {
        setPersonalLoading(false);
        setAuthError(formatFirebaseUserMessage(error));
        handleFirestoreError(error, OperationType.LIST, filesPath);
      }
    );

    // 2. Saved letterhead templates
    const templatesQuery = query(
      collection(db, 'users', uid, 'templates'),
      where('ownerId', '==', uid)
    );
    const unsubTemplates = onSnapshot(
      templatesQuery,
      (snapshot) => {
        const list = snapshot.docs
          .map((docSnap) => {
            const d = docSnap.data();
            const updatedAtMs = timestampToMs(d.updatedAt);
            const config = sanitizeTemplateConfigForFirestore(d.config as TemplateConfig);
            return {
              id: docSnap.id,
              name: toPersianDigits(String(d.name || 'قالب ذخیره شده')),
              createdAt: toPersianDigits(
                String(d.createdAtLabel || formatPersianDateOnly(updatedAtMs))
              ),
              config,
              updatedAtMs,
            };
          })
          .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
          .map(({ updatedAtMs: _u, ...rest }) => rest);

        setCloudTemplates(list);
        setTemplatesLoading(false);
      },
      (error) => {
        setTemplatesLoading(false);
        setAuthError(formatFirebaseUserMessage(error));
        handleFirestoreError(error, OperationType.LIST, templatesPath);
      }
    );

    // 2b. Per-user archived minutes markers
    const archivedPath = `users/${uid}/archivedMinutes`;
    let unsubArchived: () => void = () => undefined;
    if (user.emailVerified) {
      const archivedQuery = query(
        collection(db, 'users', uid, 'archivedMinutes'),
        where('ownerId', '==', uid)
      );
      unsubArchived = onSnapshot(
        archivedQuery,
        (snapshot) => {
          setArchivedMinutesIds(snapshot.docs.map((docSnap) => docSnap.id));
        },
        (error) => {
          setAuthError(formatFirebaseUserMessage(error));
          handleFirestoreError(error, OperationType.LIST, archivedPath);
        }
      );
    }

    // 3. Collaborative Groups & Shared Minutes (requires verified email)
    let unsubGroups = () => {};
    let unsubShared = () => {};

    if (emailLower && user.emailVerified) {
      setGroupsLoading(true);
      setSharedLoading(true);

      const groupsQuery = query(
        collection(db, 'groups'),
        where('memberEmails', 'array-contains', emailLower)
      );
      unsubGroups = onSnapshot(
        groupsQuery,
        (snapshot) => {
          const list: MeetingGroup[] = snapshot.docs.map((docSnap) => {
            const d = docSnap.data();
            const createdAtMs = timestampToMs(d.createdAt);
            const updatedAtMs = timestampToMs(d.updatedAt);
            const members: GroupMember[] = Array.isArray(d.members)
              ? d.members.map((m: { email?: string; name?: string }) => ({
                  email: normalizeEmail(m?.email),
                  name: toPersianDigits(String(m?.name || '')),
                }))
              : [];

            const defaultTemplateConfig = d.defaultTemplateConfig
              ? sanitizeTemplateConfigForFirestore(d.defaultTemplateConfig as TemplateConfig)
              : sanitizeTemplateConfigForFirestore(DEFAULT_TEMPLATE_CONFIG);
            const defaultTemplateId =
              typeof d.defaultTemplateId === 'string' && d.defaultTemplateId.trim()
                ? d.defaultTemplateId.trim().slice(0, BLUEPRINT_LIMITS.ID_MAX)
                : DEFAULT_GROUP_TEMPLATE_ID;
            const defaultTemplateName = toPersianDigits(
              typeof d.defaultTemplateName === 'string' && d.defaultTemplateName.trim()
                ? d.defaultTemplateName.trim()
                : DEFAULT_GROUP_TEMPLATE_NAME
            );

            return {
              id: docSnap.id,
              name: toPersianDigits(String(d.name || 'گروه')),
              description: toPersianDigits(String(d.description || '')),
              ownerId: String(d.ownerId || ''),
              ownerEmail: normalizeEmail(d.ownerEmail),
              ownerName: toPersianDigits(String(d.ownerName || '')),
              defaultChairpersonEmail: normalizeEmail(d.defaultChairpersonEmail),
              defaultTemplateId,
              defaultTemplateName,
              defaultTemplateConfig,
              memberEmails: Array.isArray(d.memberEmails)
                ? d.memberEmails.map((em: unknown) => normalizeEmail(em))
                : [],
              members,
              createdAtLabel: toPersianDigits(
                String(d.createdAtLabel || formatPersianDateTime(createdAtMs))
              ),
              createdAtMs,
              updatedAtMs,
              updatedAtLabel: formatPersianDateTime(updatedAtMs),
            };
          });
          list.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
          setGroups(list);
          setGroupsLoading(false);
        },
        (error) => {
          setGroupsLoading(false);
          setAuthError(formatFirebaseUserMessage(error));
          handleFirestoreError(error, OperationType.LIST, 'groups');
        }
      );

      const sharedQuery = query(
        collection(db, 'minutes'),
        where('participantEmails', 'array-contains', emailLower)
      );
      unsubShared = onSnapshot(
        sharedQuery,
        (snapshot) => {
          const list: SavedMinutesFile[] = snapshot.docs.map((docSnap) => {
            const d = docSnap.data();
            const createdAtMs = timestampToMs(d.createdAt);
            const updatedAtMs = timestampToMs(d.updatedAt);
            const closedAtMs = nullableTimestampToMs(d.closedAt);
            const minutesData = sanitizeMinutesDataForFirestore(
              d.minutesData as MeetingMinutesData
            );
            const templateConfig = sanitizeTemplateConfigForFirestore(
              d.templateConfig as TemplateConfig
            );
            const participants: ParticipantInfo[] = Array.isArray(d.participants)
              ? d.participants.map((p: { email?: string; name?: string }) => ({
                  email: normalizeEmail(p?.email),
                  name: toPersianDigits(String(p?.name || '')),
                }))
              : [];

            const hasSecretaryField = typeof d.secretaryEmail === 'string';
            const resolvedSecretaryEmail = hasSecretaryField
              ? normalizeEmail(d.secretaryEmail)
              : normalizeEmail(d.creatorEmail);
            const resolvedSecretaryName = hasSecretaryField
              ? toPersianDigits(String(d.secretaryName || ''))
              : toPersianDigits(String(d.creatorName || ''));

            return {
              id: docSnap.id,
              source: 'shared',
              ownerId: String(d.creatorUid || ''),
              fileName: toPersianDigits(
                String(minutesData.title || d.title || d.fileName || 'صورت‌جلسه')
              ),
              title: toPersianDigits(
                String(minutesData.title || d.title || d.fileName || '')
              ),
              organizationName: toPersianDigits(
                String(d.organizationName || templateConfig.organizationName || '')
              ),
              meetingDate: toPersianDigits(String(d.meetingDate || minutesData.date || '')),
              lastExportedAt: toPersianDigits(String(d.lastExportedAt || '')),
              status: d.status === 'closed' ? 'closed' : 'open',
              groupId: String(d.groupId || ''),
              groupName: toPersianDigits(String(d.groupName || '')),
              creatorUid: String(d.creatorUid || ''),
              creatorEmail: normalizeEmail(d.creatorEmail),
              creatorName: toPersianDigits(String(d.creatorName || '')),
              secretaryEmail: resolvedSecretaryEmail,
              secretaryName: resolvedSecretaryName,
              chairpersonEmail: normalizeEmail(d.chairpersonEmail),
              chairpersonName: toPersianDigits(
                String(d.chairpersonName || minutesData.chairperson || '')
              ),
              participantEmails: Array.isArray(d.participantEmails)
                ? d.participantEmails.map((em: unknown) => normalizeEmail(em))
                : [],
              participants,
              commenterEmails: Array.isArray(d.commenterEmails)
                ? d.commenterEmails.map((em: unknown) => normalizeEmail(em)).filter(Boolean)
                : [],
              hasExplicitCommenterEmails: Array.isArray(d.commenterEmails),
              editorEmails: Array.isArray(d.editorEmails)
                ? d.editorEmails.map((em: unknown) => normalizeEmail(em)).filter(Boolean)
                : [],
              allowLinkInvites: d.allowLinkInvites !== false,
              minutesData,
              templateConfig,
              createdAtMs,
              createdAtLabel: toPersianDigits(
                String(d.createdAtLabel || formatPersianDateTime(createdAtMs))
              ),
              updatedAtMs,
              updatedAtLabel: formatPersianDateTime(updatedAtMs),
              closedAtMs,
              closedAtLabel: toPersianDigits(
                String(
                  d.closedAtLabel || (closedAtMs ? formatPersianDateTime(closedAtMs) : '')
                )
              ),
              closedByUid: String(d.closedByUid || ''),
              closedByEmail: normalizeEmail(d.closedByEmail),
              closedByName: toPersianDigits(String(d.closedByName || '')),
            };
          });
          if (snapshot.metadata.hasPendingWrites) {
            setHasPendingSync(true);
          }
          setSharedFiles(list);
          setSharedLoading(false);
        },
        (error) => {
          setSharedLoading(false);
          setAuthError(formatFirebaseUserMessage(error));
          handleFirestoreError(error, OperationType.LIST, 'minutes');
        }
      );
    }

    let unsubInvites: () => void = () => undefined;
    if (user.emailVerified && emailLower) {
      const invitesQuery = query(
        collection(db, 'minutesInvites'),
        where('createdByUid', '==', uid)
      );
      unsubInvites = onSnapshot(
        invitesQuery,
        (snapshot) => {
          const list: MinutesInvite[] = snapshot.docs.map((docSnap) => {
            const d = docSnap.data();
            const createdAtMs = timestampToMs(d.createdAt);
            const resolvedRole: InviteRole =
              d.role === 'editor'
                ? 'editor'
                : d.role === 'commenter'
                  ? 'commenter'
                  : 'viewer';
            return {
              id: docSnap.id,
              minutesId: String(d.minutesId || ''),
              minutesTitle: toPersianDigits(String(d.minutesTitle || '')),
              role: resolvedRole,
              isAttendee: d.isAttendee === true,
              createdByUid: String(d.createdByUid || ''),
              createdByName: toPersianDigits(String(d.createdByName || '')),
              active: d.active !== false,
              createdAtMs,
              createdAtLabel: formatPersianDateTime(createdAtMs),
            };
          });
          list.sort((a, b) => b.createdAtMs - a.createdAtMs);
          setAllCreatedInvites(list);
        },
        (error) => {
          console.warn('Could not subscribe to minutesInvites:', error);
        }
      );
    }

    return () => {
      unsubPersonal();
      unsubTemplates();
      unsubArchived();
      unsubGroups();
      unsubShared();
      unsubInvites();
    };
  }, [authReady, user]);

  const activeInvites = useMemo(() => {
    if (!activeCollabMinutesId) return [];
    return allCreatedInvites.filter(
      (inv) => inv.minutesId === activeCollabMinutesId && inv.active
    );
  }, [allCreatedInvites, activeCollabMinutesId]);

  const hasActiveSharedMinutes = Boolean(
    activeCollabMinutesId && sharedFiles.some((f) => f.id === activeCollabMinutesId)
  );

  // Listen to section comments, approvals & change logs for the active shared minutes document
  useEffect(() => {
    setActiveComments([]);
    setActiveApprovals([]);
    setActiveChangeLogs([]);

    if (
      !authReady ||
      !user ||
      !user.emailVerified ||
      !userEmail ||
      !activeCollabMinutesId ||
      !isValidFirestoreId(activeCollabMinutesId) ||
      !hasActiveSharedMinutes
    ) {
      setCollabLoading(false);
      return;
    }

    setCollabLoading(true);
    let commentsDone = false;
    let approvalsDone = false;
    const maybeStopLoading = () => {
      if (commentsDone && approvalsDone) setCollabLoading(false);
    };

    const commentsQuery = query(
      collection(db, 'minutes', activeCollabMinutesId, 'comments'),
      where('minutesId', '==', activeCollabMinutesId)
    );
    const unsubComments = onSnapshot(
      commentsQuery,
      (snapshot) => {
        const list: MinutesComment[] = snapshot.docs.map((docSnap) => {
          const d = docSnap.data();
          const createdAtMs = timestampToMs(d.createdAt);
          return {
            id: docSnap.id,
            minutesId: String(d.minutesId || activeCollabMinutesId),
            sectionKey: VALID_COMMENT_SECTIONS.includes(d.sectionKey)
              ? (d.sectionKey as CommentSectionKey)
              : 'summary',
            authorUid: String(d.authorUid || ''),
            authorEmail: normalizeEmail(d.authorEmail),
            authorName: toPersianDigits(String(d.authorName || d.authorEmail || '')),
            text: toPersianDigits(String(d.text || '')),
            participantEmails: Array.isArray(d.participantEmails)
              ? d.participantEmails.map((em: unknown) => normalizeEmail(em))
              : [],
            createdAtLabel: toPersianDigits(
              String(d.createdAtLabel || formatPersianDateTime(createdAtMs))
            ),
            createdAtMs,
          };
        });
        list.sort((a, b) => a.createdAtMs - b.createdAtMs);
        setActiveComments(list);
        commentsDone = true;
        maybeStopLoading();
      },
      (error) => {
        commentsDone = true;
        maybeStopLoading();
        setAuthError(formatFirebaseUserMessage(error));
        handleFirestoreError(
          error,
          OperationType.LIST,
          `minutes/${activeCollabMinutesId}/comments`
        );
      }
    );

    const approvalsQuery = query(
      collection(db, 'minutes', activeCollabMinutesId, 'approvals'),
      where('minutesId', '==', activeCollabMinutesId)
    );
    const unsubApprovals = onSnapshot(
      approvalsQuery,
      (snapshot) => {
        const list: MinutesApproval[] = snapshot.docs.map((docSnap) => {
          const d = docSnap.data();
          const approvedAtMs = timestampToMs(d.approvedAt);
          return {
            id: docSnap.id,
            minutesId: String(d.minutesId || activeCollabMinutesId),
            uid: String(d.uid || docSnap.id),
            email: normalizeEmail(d.email),
            name: toPersianDigits(String(d.name || d.email || '')),
            participantEmails: Array.isArray(d.participantEmails)
              ? d.participantEmails.map((em: unknown) => normalizeEmail(em))
              : [],
            approvedAtLabel: toPersianDigits(
              String(d.approvedAtLabel || formatPersianDateTime(approvedAtMs))
            ),
            approvedAtMs,
          };
        });
        list.sort((a, b) => a.approvedAtMs - b.approvedAtMs);
        setActiveApprovals(list);
        approvalsDone = true;
        maybeStopLoading();
      },
      (error) => {
        approvalsDone = true;
        maybeStopLoading();
        setAuthError(formatFirebaseUserMessage(error));
        handleFirestoreError(
          error,
          OperationType.LIST,
          `minutes/${activeCollabMinutesId}/approvals`
        );
      }
    );

    const changeLogsQuery = query(
      collection(db, 'minutes', activeCollabMinutesId, 'changeLogs'),
      where('minutesId', '==', activeCollabMinutesId)
    );
    const unsubChangeLogs = onSnapshot(
      changeLogsQuery,
      (snapshot) => {
        const list: MinutesChangeLog[] = snapshot.docs.map((docSnap) => {
          const d = docSnap.data();
          const createdAtMs = timestampToMs(d.createdAt);
          const rawAction = String(d.actionType || 'updated');
          const actionType: MinutesChangeActionType =
            rawAction === 'created' ||
            rawAction === 'updated' ||
            rawAction === 'renamed' ||
            rawAction === 'members_synced' ||
            rawAction === 'secretary_transferred' ||
            rawAction === 'closed'
              ? rawAction
              : 'updated';
          return {
            id: docSnap.id,
            minutesId: String(d.minutesId || activeCollabMinutesId),
            actorUid: String(d.actorUid || ''),
            actorEmail: normalizeEmail(d.actorEmail),
            actorName: toPersianDigits(String(d.actorName || d.actorEmail || '')),
            actionType,
            summary: toPersianDigits(String(d.summary || '')),
            changes: Array.isArray(d.changes)
              ? d.changes.map((c: unknown) => toPersianDigits(String(c || ''))).filter(Boolean)
              : [],
            participantEmails: Array.isArray(d.participantEmails)
              ? d.participantEmails.map((em: unknown) => normalizeEmail(em))
              : [],
            createdAtLabel: toPersianDigits(
              String(d.createdAtLabel || formatPersianDateTime(createdAtMs))
            ),
            createdAtMs,
          };
        });
        list.sort((a, b) => b.createdAtMs - a.createdAtMs);
        setActiveChangeLogs(list);
      },
      (error) => {
        console.warn('Could not subscribe to minutes changeLogs:', error);
      }
    );

    return () => {
      unsubComments();
      unsubApprovals();
      unsubChangeLogs();
    };
  }, [authReady, user, userEmail, activeCollabMinutesId, hasActiveSharedMinutes]);

  const cloudFiles = useMemo(() => {
    const merged = [...sharedFiles, ...personalFiles];
    merged.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    return merged;
  }, [sharedFiles, personalFiles]);

  const filesLoading = personalLoading || sharedLoading;

  const signInWithGoogle = async (): Promise<User | null> => {
    if (popupInFlightRef.current || isSigningIn) return null;
    popupInFlightRef.current = true;
    setIsSigningIn(true);
    setAuthError(null);
    try {
      await auth.authStateReady();
      if (auth.currentUser) {
        return auth.currentUser;
      }
      const cred = await signInWithPopup(auth, googleProvider);
      return cred.user;
    } catch (error) {
      console.warn('Google sign-in popup error:', error);
      setAuthError(formatFirebaseUserMessage(error));
      return null;
    } finally {
      popupInFlightRef.current = false;
      setIsSigningIn(false);
    }
  };

  const requestGmailTokenViaPopup = async (): Promise<string | null> => {
    if (popupInFlightRef.current || isSigningIn) return null;
    popupInFlightRef.current = true;
    try {
      await auth.authStateReady();
      if (user?.email) {
        googleGmailProvider.setCustomParameters({
          prompt: 'consent select_account',
          login_hint: user.email,
        });
      }
      const cred = auth.currentUser
        ? await reauthenticateWithPopup(auth.currentUser, googleGmailProvider)
        : await signInWithPopup(auth, googleGmailProvider);
      const oauthCred = GoogleAuthProvider.credentialFromResult(cred);
      if (oauthCred?.accessToken) {
        gmailAccessTokenRef.current = oauthCred.accessToken;
        setHasGmailToken(true);
        return oauthCred.accessToken;
      }
      return null;
    } finally {
      popupInFlightRef.current = false;
    }
  };

  const connectGmailAccess = async (): Promise<boolean> => {
    setAuthError(null);
    try {
      const token = await requestGmailTokenViaPopup();
      return Boolean(token);
    } catch (error) {
      console.warn('Gmail OAuth popup error:', error);
      setAuthError(formatFirebaseUserMessage(error));
      return false;
    }
  };

  const sendGmailNotification = async (args: {
    toEmails: string[];
    subject: string;
    htmlBody: string;
  }): Promise<void> => {
    if (!user || !user.emailVerified) {
      throw new Error('برای ارسال ایمیل ابتدا با حساب گوگل خود وارد شوید.');
    }

    let token = gmailAccessTokenRef.current;
    if (!token) {
      token = await requestGmailTokenViaPopup();
    }

    if (!token) {
      throw new Error(
        'دسترسی ارسال ایمیل از طریق Gmail دریافت نشد. لطفاً مجدداً اتصال گوگل را تایید کنید.'
      );
    }

    try {
      await sendEmailViaGmailApi({
        accessToken: token,
        toEmails: args.toEmails,
        subject: args.subject,
        htmlBody: args.htmlBody,
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'GMAIL_AUTH_EXPIRED') {
        gmailAccessTokenRef.current = null;
        setHasGmailToken(false);
        throw new Error(
          'مجوز ارسال ایمیل Gmail منقضی شده است. لطفاً دکمه اتصال مجدد به Gmail و ارسال را بزنید.'
        );
      }
      throw err;
    }
  };

  const logout = async (): Promise<void> => {
    setAuthError(null);
    gmailAccessTokenRef.current = null;
    setHasGmailToken(false);
    try {
      await signOut(auth);
    } catch (error) {
      setAuthError(formatFirebaseUserMessage(error));
    }
  };

  const createGroup = async ({
    name,
    description,
    defaultChairpersonEmail,
    defaultTemplateId,
    defaultTemplateName,
    defaultTemplateConfig,
    members,
  }: SaveGroupArgs): Promise<string> => {
    if (!user || !user.emailVerified || !userEmail) {
      throw new Error('برای ایجاد گروه، ابتدا با حساب گوگل خود وارد شوید.');
    }
    const groupId = generateFirestoreDocId('grp');
    const docPath = `groups/${groupId}`;
    const payload = sanitizeGroupPayload({
      name,
      description,
      ownerEmail: userEmail,
      ownerName: user.displayName || userEmail,
      defaultChairpersonEmail,
      defaultTemplateId,
      defaultTemplateName,
      defaultTemplateConfig,
      members,
    });

    try {
      await setDoc(doc(db, 'groups', groupId), {
        id: groupId,
        name: payload.name,
        description: payload.description,
        ownerId: user.uid,
        ownerEmail: payload.ownerEmail,
        ownerName: payload.ownerName,
        defaultChairpersonEmail: payload.defaultChairpersonEmail,
        defaultTemplateId: payload.defaultTemplateId,
        defaultTemplateName: payload.defaultTemplateName,
        defaultTemplateConfig: payload.defaultTemplateConfig,
        memberEmails: payload.memberEmails,
        members: payload.members,
        createdAtLabel: formatPersianDateTime(Date.now()).slice(0, BLUEPRINT_LIMITS.DATE_MAX),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return groupId;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, docPath);
    }
  };

  const updateGroup = async (
    groupId: string,
    {
      name,
      description,
      defaultChairpersonEmail,
      defaultTemplateId,
      defaultTemplateName,
      defaultTemplateConfig,
      members,
    }: SaveGroupArgs
  ): Promise<void> => {
    if (!user || !user.emailVerified || !userEmail || !isValidFirestoreId(groupId)) return;
    const existingGroup = groups.find((g) => g.id === groupId);
    if (!existingGroup) {
      throw new Error('گروه مورد نظر یافت نشد.');
    }

    const isOwner = existingGroup.ownerId === user.uid;

    if (!isOwner) {
      throw new Error('فقط سازنده گروه مجاز به ویرایش گروه و اعضای آن است.');
    }

    const docPath = `groups/${groupId}`;

    try {
      const payload = sanitizeGroupPayload({
        name,
        description,
        ownerEmail: existingGroup.ownerEmail || userEmail,
        ownerName: existingGroup.ownerName || user.displayName || userEmail,
        defaultChairpersonEmail: '',
        defaultTemplateId: defaultTemplateId ?? existingGroup.defaultTemplateId,
        defaultTemplateName: defaultTemplateName ?? existingGroup.defaultTemplateName,
        defaultTemplateConfig: defaultTemplateConfig ?? existingGroup.defaultTemplateConfig,
        members,
      });
      const syncedMemberEmails = payload.memberEmails;
      const syncedMembersList = payload.members;

      await updateDoc(doc(db, 'groups', groupId), {
        name: payload.name,
        description: payload.description,
        defaultChairpersonEmail: '',
        defaultTemplateId: payload.defaultTemplateId,
        defaultTemplateName: payload.defaultTemplateName,
        defaultTemplateConfig: payload.defaultTemplateConfig,
        memberEmails: payload.memberEmails,
        members: payload.members,
        updatedAt: serverTimestamp(),
      });

      // Sync updated members into any open minutes belonging to this group
      const openGroupMinutes = sharedFiles.filter(
        (m) => m.groupId === groupId && m.status === 'open'
      );
      for (const m of openGroupMinutes) {
        const requiredSecEntry = m.secretaryEmail
          ? [{ email: m.secretaryEmail, name: m.secretaryName || m.secretaryEmail }]
          : [];
        const syncedMinutesMembers = sanitizeGroupMembersList(
          syncedMembersList,
          requiredSecEntry,
          BLUEPRINT_LIMITS.PARTICIPANTS_MAX
        );
        if (syncedMinutesMembers.memberEmails.length === 0 && syncedMemberEmails.length === 0) {
          continue;
        }
        const syncChanges = buildMinutesChangeDescriptions(m, {
          fileName: m.fileName,
          title: m.title,
          groupId: m.groupId,
          groupName: m.groupName,
          chairpersonEmail: m.chairpersonEmail,
          chairpersonName: m.chairpersonName,
          participants: syncedMinutesMembers.members,
          minutesData: m.minutesData,
        });
        try {
          await updateDoc(doc(db, 'minutes', m.id), {
            participantEmails: syncedMinutesMembers.memberEmails,
            participants: syncedMinutesMembers.members,
            updatedAt: serverTimestamp(),
          });
          if (syncChanges.length > 0) {
            await appendMinutesChangeLog({
              minutesId: m.id,
              actionType: 'members_synced',
              changes: syncChanges,
              participantEmails: syncedMinutesMembers.memberEmails,
            });
          }
        } catch {
          // Skip silently if a specific open doc cannot be synced
        }
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, docPath);
    }
  };

  const leaveGroup = async (groupId: string): Promise<void> => {
    if (!user || !user.emailVerified || !userEmail || !isValidFirestoreId(groupId)) return;
    const docPath = `groups/${groupId}`;

    try {
      const groupRef = doc(db, 'groups', groupId);
      const groupSnap = await getDoc(groupRef);
      if (!groupSnap.exists()) {
        throw new Error('گروه مورد نظر یافت نشد.');
      }
      const rawData = groupSnap.data();
      const rawOwnerEmail = normalizeEmail(rawData.ownerEmail);

      if (rawOwnerEmail === userEmail) {
        throw new Error('سازنده گروه نمی‌تواند از گروه خود خارج شود.');
      }

      const rawMemberEmails = Array.isArray(rawData.memberEmails)
        ? (rawData.memberEmails as string[])
        : [];
      const rawMembers = Array.isArray(rawData.members)
        ? (rawData.members as Array<{ email?: string; name?: string }>)
        : [];

      const nextMemberEmails = rawMemberEmails.filter((em) => normalizeEmail(em) !== userEmail);
      const nextMembers = rawMembers.filter((m) => normalizeEmail(m?.email) !== userEmail);

      await updateDoc(groupRef, {
        memberEmails: nextMemberEmails,
        members: nextMembers,
        updatedAt: serverTimestamp(),
      });

      // Also remove self from any open minutes of this group where user is not the active secretary
      const openGroupMinutes = sharedFiles.filter(
        (m) =>
          m.groupId === groupId &&
          m.status === 'open' &&
          !isUserSecretaryOfFile(m, user.uid, userEmail)
      );
      for (const m of openGroupMinutes) {
        try {
          const minRef = doc(db, 'minutes', m.id);
          const minSnap = await getDoc(minRef);
          if (!minSnap.exists()) continue;
          const mData = minSnap.data();
          const mParticipantEmails = Array.isArray(mData.participantEmails)
            ? (mData.participantEmails as string[]).filter((em) => normalizeEmail(em) !== userEmail)
            : [];
          const mParticipants = Array.isArray(mData.participants)
            ? (mData.participants as Array<{ email?: string; name?: string }>).filter(
                (p) => normalizeEmail(p?.email) !== userEmail
              )
            : [];
          const leavePatch: Record<string, unknown> = {
            participantEmails: mParticipantEmails,
            participants: mParticipants,
            updatedAt: serverTimestamp(),
          };
          if (Array.isArray(mData.editorEmails)) {
            leavePatch.editorEmails = (mData.editorEmails as string[]).filter(
              (em) => normalizeEmail(em) !== userEmail
            );
          }
          await updateDoc(minRef, leavePatch);
        } catch {
          // Ignore individual open minutes sync issues
        }
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, docPath);
    }
  };

  const deleteGroup = async (groupId: string): Promise<void> => {
    if (!user || !isValidFirestoreId(groupId)) return;
    const docPath = `groups/${groupId}`;
    try {
      await deleteDoc(doc(db, 'groups', groupId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, docPath);
    }
  };

  const appendMinutesChangeLog = async (args: {
    minutesId: string;
    actionType: MinutesChangeActionType;
    changes: string[];
    participantEmails: string[];
    summary?: string;
  }): Promise<void> => {
    if (!user || !user.emailVerified || !userEmail || !isValidFirestoreId(args.minutesId)) return;
    const cleanChanges = args.changes
      .map((c) => toPersianDigits(String(c || '')).trim().slice(0, 240))
      .filter(Boolean)
      .slice(0, 25);
    if (cleanChanges.length === 0) return;
    if (!args.participantEmails.includes(userEmail)) return;

    const logId = generateFirestoreDocId('log');
    const actorName = toPersianDigits(user.displayName || userEmail).slice(
      0,
      BLUEPRINT_LIMITS.DISPLAY_NAME_MAX
    );
    const createdAtLabel = formatPersianDateTime(Date.now()).slice(0, BLUEPRINT_LIMITS.DATE_MAX);
    const summaryText = toPersianDigits((args.summary || cleanChanges.join('، ')).trim()).slice(
      0,
      500
    );
    if (!summaryText) return;

    try {
      await commitOfflineAwareWrite(
        setDoc(doc(db, 'minutes', args.minutesId, 'changeLogs', logId), {
          id: logId,
          minutesId: args.minutesId,
          actorUid: user.uid,
          actorEmail: userEmail,
          actorName,
          actionType: args.actionType,
          summary: summaryText,
          changes: cleanChanges,
          participantEmails: args.participantEmails,
          createdAtLabel,
          createdAt: serverTimestamp(),
        }),
        OperationType.CREATE,
        `minutes/${args.minutesId}/changeLogs/${logId}`
      );
    } catch (logErr) {
      console.warn('Could not append minutes change log:', logErr);
    }
  };

  const saveMinutesFile = async ({
    existingFileId,
    fileName,
    minutesData,
    templateConfig,
    exported = false,
    groupId = '',
    groupName = '',
    chairpersonEmail = '',
    chairpersonName = '',
    participants = [],
    forceShared = false,
  }: SaveMinutesFileArgs): Promise<string> => {
    if (!user || !user.emailVerified || !userEmail) {
      throw new Error('برای ذخیره ابری فایل، ابتدا با حساب گوگل خود وارد شوید.');
    }

    const uid = user.uid;
    if (!isValidFirestoreId(uid)) {
      throw new Error('شناسه حساب کاربری برای ذخیره‌سازی معتبر نیست.');
    }
    const myName = toPersianDigits(user.displayName || userEmail).slice(
      0,
      BLUEPRINT_LIMITS.DISPLAY_NAME_MAX
    );
    const cleanMinutes = sanitizeMinutesDataForFirestore(minutesData);
    const cleanTemplate = sanitizeTemplateConfigForFirestore(templateConfig);
    const cleanFileName = sanitizeFileName(fileName || '', cleanMinutes.title);
    const exportLabel = exported ? formatPersianDateTime(Date.now()) : '';

    const existingPersonal = existingFileId
      ? personalFiles.find((f) => f.id === existingFileId)
      : undefined;
    const existingShared = existingFileId
      ? sharedFiles.find((f) => f.id === existingFileId)
      : undefined;

    // Update legacy personal archive item (when not converting/forcing to shared)
    if (existingPersonal && !forceShared && !groupId && participants.length === 0) {
      const fileId = existingPersonal.id;
      const docPath = `users/${uid}/minutesFiles/${fileId}`;
      const nextExportedAt = exported
        ? exportLabel.slice(0, BLUEPRINT_LIMITS.DATE_MAX)
        : (existingPersonal.lastExportedAt || '').slice(0, BLUEPRINT_LIMITS.DATE_MAX);

      try {
        await commitOfflineAwareWrite(
          updateDoc(doc(db, 'users', uid, 'minutesFiles', fileId), {
            fileName: cleanFileName,
            title: cleanMinutes.title.slice(0, BLUEPRINT_LIMITS.TITLE_MAX),
            organizationName: cleanTemplate.organizationName.slice(0, BLUEPRINT_LIMITS.ORG_MAX),
            meetingDate: cleanMinutes.date.slice(0, BLUEPRINT_LIMITS.DATE_MAX),
            lastExportedAt: nextExportedAt,
            minutesData: cleanMinutes,
            templateConfig: cleanTemplate,
            updatedAt: serverTimestamp(),
          }),
          OperationType.UPDATE,
          docPath
        );
        return fileId;
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, docPath);
      }
    }

    // Resolve chairperson & participants list for collaborative /minutes/{minutesId}
    const safeGroupId =
      groupId && isValidFirestoreId(groupId) ? groupId.slice(0, BLUEPRINT_LIMITS.ID_MAX) : '';
    const safeGroupName = toPersianDigits(groupName || '').slice(
      0,
      BLUEPRINT_LIMITS.GROUP_NAME_MAX
    );

    // Chairperson has no special RBAC role; only the Secretary (creator) has management/edit/close permissions
    const resolvedChairEmail = '';
    const resolvedChairName = '';

    const activeSecEmailForDoc = existingShared
      ? existingShared.secretaryEmail
      : userEmail;
    const activeSecNameForDoc = existingShared
      ? existingShared.secretaryName || existingShared.creatorName
      : myName;

    const syncedMembers = sanitizeGroupMembersList(
      participants,
      activeSecEmailForDoc ? [{ email: activeSecEmailForDoc, name: activeSecNameForDoc }] : [],
      BLUEPRINT_LIMITS.PARTICIPANTS_MAX
    );

    if (existingShared) {
      if (existingShared.status === 'closed') {
        throw new Error('این صورت‌جلسه توسط دبیر جلسه بسته شده و دیگر قابل ویرایش نیست.');
      }
      const isSecretary = isUserSecretaryOfFile(existingShared, uid, userEmail);
      const isInvitedEditor =
        !isSecretary && (existingShared.editorEmails || []).includes(userEmail);

      if (!isSecretary && !isInvitedEditor) {
        throw new Error('فقط دبیر جلسه یا ویرایشگران دعوت‌شده مجاز به ویرایش این صورت‌جلسه هستند.');
      }

      const fileId = existingShared.id;
      const docPath = `minutes/${fileId}`;
      const nextExportedAt = exported
        ? exportLabel.slice(0, BLUEPRINT_LIMITS.DATE_MAX)
        : (existingShared.lastExportedAt || '').slice(0, BLUEPRINT_LIMITS.DATE_MAX);

      const existingMinutesCanonical = sanitizeMinutesDataForFirestore(existingShared.minutesData);

      if (isInvitedEditor) {
        // Action 1b: Invited Editor updates ONLY content/metadata fields (never membership, roles, status, or attendance statuses)
        // Strictly preserve all attendance statuses, email links, and confirmation flags from the secretary-managed state.
        const lockedAttendees = existingMinutesCanonical.attendees.map((existingAtt) => {
          const isSelfRow = normalizeEmail(existingAtt.email || '') === userEmail;
          if (!isSelfRow) return existingAtt;
          const incomingSelf = cleanMinutes.attendees.find(
            (a) => a.id === existingAtt.id || normalizeEmail(a.email || '') === userEmail
          );
          if (!incomingSelf) return existingAtt;
          return {
            ...existingAtt,
            name: incomingSelf.name,
            role: incomingSelf.role,
          };
        });

        const editorSafeMinutes: MeetingMinutesData = {
          ...cleanMinutes,
          attendees: lockedAttendees,
        };

        const editorUpdateFields = {
          fileName: cleanFileName,
          title: editorSafeMinutes.title.slice(0, BLUEPRINT_LIMITS.TITLE_MAX),
          organizationName: cleanTemplate.organizationName.slice(0, BLUEPRINT_LIMITS.ORG_MAX),
          meetingDate: editorSafeMinutes.date.slice(0, BLUEPRINT_LIMITS.DATE_MAX),
          lastExportedAt: nextExportedAt,
          minutesData: editorSafeMinutes,
          templateConfig: cleanTemplate,
        };

        const hasContentChange = hasMinutesContentChanged(
          existingMinutesCanonical,
          editorUpdateFields.minutesData
        );

        const changeDescriptions = buildMinutesChangeDescriptions(existingShared, {
          ...editorUpdateFields,
          groupId: existingShared.groupId,
          groupName: existingShared.groupName,
          chairpersonEmail: existingShared.chairpersonEmail,
          chairpersonName: existingShared.chairpersonName,
          participants: existingShared.participants,
        });

        try {
          if (hasContentChange) {
            try {
              const approvalsSnap = await getDocs(
                query(
                  collection(db, 'minutes', fileId, 'approvals'),
                  where('minutesId', '==', fileId)
                )
              );
              for (const approvalDoc of approvalsSnap.docs) {
                await commitOfflineAwareWrite(
                  deleteDoc(approvalDoc.ref),
                  OperationType.DELETE,
                  `minutes/${fileId}/approvals/${approvalDoc.id}`
                );
              }
            } catch (approvalErr) {
              console.warn('Could not clear prior approvals on editor update:', approvalErr);
            }
          }

          await commitOfflineAwareWrite(
            updateDoc(doc(db, 'minutes', fileId), {
              ...editorUpdateFields,
              updatedAt: serverTimestamp(),
            }),
            OperationType.UPDATE,
            docPath
          );

          if (changeDescriptions.length > 0) {
            await appendMinutesChangeLog({
              minutesId: fileId,
              actionType: 'updated',
              changes: changeDescriptions,
              participantEmails: existingShared.participantEmails,
            });
          }

          return fileId;
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, docPath);
        }
      }

      // Action 1a: Secretary full edit (preserves active editors/commenters still present in participantEmails)
      const nextEditorEmails = (existingShared.editorEmails || []).filter(
        (em) => em !== activeSecEmailForDoc && syncedMembers.memberEmails.includes(em)
      );
      const nextCommenterEmails = (existingShared.commenterEmails || []).filter(
        (em) =>
          em !== activeSecEmailForDoc &&
          !nextEditorEmails.includes(em) &&
          syncedMembers.memberEmails.includes(em)
      );

      const hasContentChange = hasMinutesContentChanged(existingMinutesCanonical, cleanMinutes);
      const statusChangedEmails = getAttendanceStatusChangedEmails(
        existingMinutesCanonical.attendees,
        cleanMinutes.attendees
      );
      const statusChangedSet = new Set(statusChangedEmails);

      // When the Secretary changes a linked member's attendance status (e.g. present <-> late <-> absent),
      // require that specific member to re-confirm their new status & re-approve the minutes.
      const finalMinutesData: MeetingMinutesData =
        statusChangedSet.size > 0
          ? {
              ...cleanMinutes,
              attendees: cleanMinutes.attendees.map((att) => {
                const em = normalizeEmail(att.email || '');
                if (em && statusChangedSet.has(em)) {
                  return {
                    ...att,
                    attendanceConfirmed: false,
                  };
                }
                return att;
              }),
            }
          : cleanMinutes;

      const updateFields = {
        fileName: cleanFileName,
        title: finalMinutesData.title.slice(0, BLUEPRINT_LIMITS.TITLE_MAX),
        organizationName: cleanTemplate.organizationName.slice(0, BLUEPRINT_LIMITS.ORG_MAX),
        meetingDate: finalMinutesData.date.slice(0, BLUEPRINT_LIMITS.DATE_MAX),
        lastExportedAt: nextExportedAt,
        groupId: safeGroupId,
        groupName: safeGroupName,
        chairpersonEmail: resolvedChairEmail,
        chairpersonName: resolvedChairName,
        participantEmails: syncedMembers.memberEmails,
        participants: syncedMembers.members,
        commenterEmails: nextCommenterEmails,
        editorEmails: nextEditorEmails,
        allowLinkInvites: existingShared.allowLinkInvites !== false,
        minutesData: finalMinutesData,
        templateConfig: cleanTemplate,
      };

      const validationError = validateSharedMinutesPayload({
        id: fileId,
        ...updateFields,
        status: existingShared.status,
        creatorUid: existingShared.creatorUid,
        creatorEmail: existingShared.creatorEmail,
        creatorName: existingShared.creatorName,
        secretaryEmail: activeSecEmailForDoc,
        secretaryName: activeSecNameForDoc,
        createdAtLabel: existingShared.createdAtLabel,
      });
      if (validationError) {
        throw new Error(validationError);
      }

      const changeDescriptions = buildMinutesChangeDescriptions(existingShared, updateFields);

      try {
        // Approval invalidation rules:
        // 1. If minutes CONTENT changed -> invalidate ALL prior approvals.
        // 2. If ONLY members/attendees were added or removed (content unchanged) -> keep all valid approvals intact!
        // 3. If a specific member's attendance status changed (present <-> late <-> absent) ->
        //    invalidate ONLY that specific member's approval (they must re-confirm & re-approve).
        if (hasContentChange || statusChangedSet.size > 0) {
          try {
            const approvalsSnap = await getDocs(
              query(
                collection(db, 'minutes', fileId, 'approvals'),
                where('minutesId', '==', fileId)
              )
            );
            for (const approvalDoc of approvalsSnap.docs) {
              const appEmail = normalizeEmail(
                (approvalDoc.data() as { email?: string })?.email || ''
              );
              if (hasContentChange || (appEmail && statusChangedSet.has(appEmail))) {
                await commitOfflineAwareWrite(
                  deleteDoc(approvalDoc.ref),
                  OperationType.DELETE,
                  `minutes/${fileId}/approvals/${approvalDoc.id}`
                );
              }
            }
          } catch (approvalErr) {
            console.warn('Could not clear invalidated approvals on update:', approvalErr);
          }
        }

        await commitOfflineAwareWrite(
          updateDoc(doc(db, 'minutes', fileId), {
            ...updateFields,
            updatedAt: serverTimestamp(),
          }),
          OperationType.UPDATE,
          docPath
        );

        // Log every non-template change (content, members, attendance, names, etc.)
        if (changeDescriptions.length > 0) {
          await appendMinutesChangeLog({
            minutesId: fileId,
            actionType: 'updated',
            changes: changeDescriptions,
            participantEmails: updateFields.participantEmails,
          });
        }

        return fileId;
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, docPath);
      }
    } else {
      const fileId = generateFirestoreDocId('min');
      const docPath = `minutes/${fileId}`;
      const createdAtLabel = formatPersianDateTime(Date.now()).slice(0, BLUEPRINT_LIMITS.DATE_MAX);
      const createBasePayload = {
        id: fileId,
        fileName: cleanFileName,
        title: cleanMinutes.title.slice(0, BLUEPRINT_LIMITS.TITLE_MAX),
        organizationName: cleanTemplate.organizationName.slice(0, BLUEPRINT_LIMITS.ORG_MAX),
        meetingDate: cleanMinutes.date.slice(0, BLUEPRINT_LIMITS.DATE_MAX),
        lastExportedAt: exportLabel.slice(0, BLUEPRINT_LIMITS.DATE_MAX),
        status: 'open' as const,
        groupId: safeGroupId,
        groupName: safeGroupName,
        creatorUid: uid,
        creatorEmail: userEmail,
        creatorName: myName,
        secretaryEmail: userEmail,
        secretaryName: myName,
        chairpersonEmail: resolvedChairEmail,
        chairpersonName: resolvedChairName,
        participantEmails: syncedMembers.memberEmails,
        participants: syncedMembers.members,
        minutesData: cleanMinutes,
        templateConfig: cleanTemplate,
        createdAtLabel,
      };

      const validationError = validateSharedMinutesPayload(createBasePayload);
      if (validationError) {
        throw new Error(validationError);
      }

      try {
        await commitOfflineAwareWrite(
          setDoc(doc(db, 'minutes', fileId), {
            ...createBasePayload,
            commenterEmails: [],
            editorEmails: [],
            allowLinkInvites: true,
            lastJoinedInviteToken: '',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
            closedAt: null,
            closedAtLabel: '',
            closedByUid: '',
            closedByEmail: '',
            closedByName: '',
          }),
          OperationType.CREATE,
          docPath
        );
        await appendMinutesChangeLog({
          minutesId: fileId,
          actionType: 'created',
          summary: `ایجاد صورت‌جلسه «${(cleanMinutes.title || cleanFileName).slice(0, 120)}»`,
          changes: [`ایجاد صورت‌جلسه جدید «${(cleanMinutes.title || cleanFileName).slice(0, 120)}»`],
          participantEmails: createBasePayload.participantEmails,
        });
        return fileId;
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, docPath);
      }
    }
  };

  const duplicateMinutesFile = async (source: SavedMinutesFile): Promise<string> => {
    if (!user || !user.emailVerified || !userEmail) {
      throw new Error('برای کپی کردن صورت‌جلسه، ابتدا با حساب گوگل خود وارد شوید.');
    }

    const uid = user.uid;
    if (!isValidFirestoreId(uid)) {
      throw new Error('شناسه حساب کاربری معتبر نیست.');
    }

    const myName = toPersianDigits(user.displayName || userEmail).slice(
      0,
      BLUEPRINT_LIMITS.DISPLAY_NAME_MAX
    );

    const baseName = toPersianDigits(
      (source.fileName || source.title || source.minutesData.title || 'صورت‌جلسه').trim()
    );
    const copiedFileName = sanitizeFileName(`کپی ${baseName}`, 'کپی صورت‌جلسه');
    const copiedTitle = toPersianDigits(`کپی ${baseName}`).slice(0, BLUEPRINT_LIMITS.TITLE_MAX);

    const clonedMinutesData = sanitizeMinutesDataForFirestore({
      ...source.minutesData,
      title: copiedTitle,
      secretary: myName,
    });
    const clonedTemplateConfig = sanitizeTemplateConfigForFirestore(source.templateConfig);

    const fileId = generateFirestoreDocId('min');
    const docPath = `minutes/${fileId}`;
    const createdAtLabel = formatPersianDateTime(Date.now()).slice(0, BLUEPRINT_LIMITS.DATE_MAX);

    const createBasePayload = {
      id: fileId,
      fileName: copiedFileName,
      title: clonedMinutesData.title.slice(0, BLUEPRINT_LIMITS.TITLE_MAX),
      organizationName: clonedTemplateConfig.organizationName.slice(0, BLUEPRINT_LIMITS.ORG_MAX),
      meetingDate: clonedMinutesData.date.slice(0, BLUEPRINT_LIMITS.DATE_MAX),
      lastExportedAt: '',
      status: 'open' as const,
      groupId: '',
      groupName: '',
      creatorUid: uid,
      creatorEmail: userEmail,
      creatorName: myName,
      secretaryEmail: userEmail,
      secretaryName: myName,
      chairpersonEmail: '',
      chairpersonName: '',
      participantEmails: [userEmail],
      participants: [{ email: userEmail, name: myName }],
      minutesData: clonedMinutesData,
      templateConfig: clonedTemplateConfig,
      createdAtLabel,
    };

    const validationError = validateSharedMinutesPayload(createBasePayload);
    if (validationError) {
      throw new Error(validationError);
    }

    try {
      await commitOfflineAwareWrite(
        setDoc(doc(db, 'minutes', fileId), {
          ...createBasePayload,
          commenterEmails: [],
          editorEmails: [],
          allowLinkInvites: true,
          lastJoinedInviteToken: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          closedAt: null,
          closedAtLabel: '',
          closedByUid: '',
          closedByEmail: '',
          closedByName: '',
        }),
        OperationType.CREATE,
        docPath
      );
      await appendMinutesChangeLog({
        minutesId: fileId,
        actionType: 'created',
        summary: `ایجاد کپی از صورت‌جلسه «${baseName.slice(0, 100)}»`,
        changes: [`ایجاد نسخه کپی «${copiedTitle.slice(0, 100)}» با نقش دبیر جدید`],
        participantEmails: [userEmail],
      });
      return fileId;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, docPath);
    }
  };

  const createMinutesInvite = async (
    minutesId: string,
    role: InviteRole,
    minutesTitle?: string,
    isAttendee = false
  ): Promise<MinutesInvite> => {
    if (!user || !user.emailVerified || !userEmail || !isValidFirestoreId(minutesId)) {
      throw new Error('برای ساخت لینک اشتراک‌گذاری، ابتدا با حساب گوگل وارد شوید.');
    }

    const target = sharedFiles.find((f) => f.id === minutesId);
    if (target) {
      if (target.status === 'closed') {
        throw new Error('صورت‌جلسه بسته شده امکان ساخت لینک دعوت جدید ندارد.');
      }
      if (!isUserSecretaryOfFile(target, user.uid, userEmail)) {
        throw new Error('فقط دبیر فعال جلسه مجاز به ساخت لینک اشتراک‌گذاری است.');
      }
      if (target.allowLinkInvites === false) {
        throw new Error('دعوت از طریق لینک برای این صورت‌جلسه غیرفعال است. ابتدا حالت دعوت با لینک را فعال کنید.');
      }
    }

    const token = generateInviteToken();
    const docPath = `minutesInvites/${token}`;
    const safeTitle = toPersianDigits(
      (minutesTitle || target?.title || target?.fileName || 'صورت‌جلسه').trim()
    ).slice(0, BLUEPRINT_LIMITS.TITLE_MAX);
    const createdByName = toPersianDigits(user.displayName || userEmail).slice(
      0,
      BLUEPRINT_LIMITS.DISPLAY_NAME_MAX
    );
    const attendeeFlag = Boolean(isAttendee);

    try {
      await commitOfflineAwareWrite(
        setDoc(doc(db, 'minutesInvites', token), {
          id: token,
          minutesId,
          minutesTitle: safeTitle,
          role,
          isAttendee: attendeeFlag,
          createdByUid: user.uid,
          createdByName,
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
        OperationType.CREATE,
        docPath
      );
      const now = Date.now();
      return {
        id: token,
        minutesId,
        minutesTitle: safeTitle,
        role,
        isAttendee: attendeeFlag,
        createdByUid: user.uid,
        createdByName,
        active: true,
        createdAtMs: now,
        createdAtLabel: formatPersianDateTime(now),
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, docPath);
    }
  };

  const setMinutesAllowLinkInvites = async (
    minutesId: string,
    allowLinkInvites: boolean
  ): Promise<void> => {
    if (!user || !user.emailVerified || !userEmail || !isValidFirestoreId(minutesId)) {
      throw new Error('ابتدا با حساب گوگل خود وارد شوید.');
    }
    const target = sharedFiles.find((f) => f.id === minutesId);
    if (!target) {
      throw new Error('صورت‌جلسه مورد نظر یافت نشد.');
    }
    if (target.status === 'closed') {
      throw new Error('صورت‌جلسه بسته شده قابل تغییر نیست.');
    }
    if (!isUserSecretaryOfFile(target, user.uid, userEmail)) {
      throw new Error('فقط دبیر فعال جلسه می‌تواند روش دعوت را تغییر دهد.');
    }
    const docPath = `minutes/${minutesId}`;
    try {
      await commitOfflineAwareWrite(
        updateDoc(doc(db, 'minutes', minutesId), {
          allowLinkInvites: Boolean(allowLinkInvites),
          updatedAt: serverTimestamp(),
        }),
        OperationType.UPDATE,
        docPath
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, docPath);
    }
  };

  const inviteMemberByEmail = async ({
    minutesId,
    email,
    name,
    role,
    isAttendee,
  }: InviteMemberByEmailArgs): Promise<void> => {
    if (!user || !user.emailVerified || !userEmail || !isValidFirestoreId(minutesId)) {
      throw new Error('ابتدا با حساب گوگل خود وارد شوید.');
    }
    const normEmail = normalizeEmail(email);
    if (!normEmail || !normEmail.includes('@') || normEmail.length > BLUEPRINT_LIMITS.EMAIL_MAX) {
      throw new Error('لطفاً یک آدرس ایمیل معتبر وارد کنید.');
    }
    const target = sharedFiles.find((f) => f.id === minutesId);
    if (!target) {
      throw new Error('ابتدا صورت‌جلسه را ذخیره کنید.');
    }
    if (target.status === 'closed') {
      throw new Error('صورت‌جلسه بسته شده قابل تغییر نیست.');
    }
    if (!isUserSecretaryOfFile(target, user.uid, userEmail)) {
      throw new Error('فقط دبیر فعال جلسه می‌تواند اعضا را دعوت کند.');
    }
    const activeSecEmail = target.secretaryEmail || target.creatorEmail;
    if (normEmail === activeSecEmail) {
      throw new Error('ایمیل واردشده متعلق به دبیر فعلی جلسه است.');
    }

    const displayName = toPersianDigits((name || '').trim() || normEmail.split('@')[0]).slice(
      0,
      BLUEPRINT_LIMITS.DISPLAY_NAME_MAX
    );

    const existingParticipants = target.participants || [];
    const alreadyInList = existingParticipants.some((p) => normalizeEmail(p.email) === normEmail);
    const nextParticipantsRaw = alreadyInList
      ? existingParticipants
      : [...existingParticipants, { email: normEmail, name: displayName }];

    const synced = sanitizeGroupMembersList(
      nextParticipantsRaw,
      activeSecEmail ? [{ email: activeSecEmail, name: target.secretaryName || target.creatorName }] : [],
      BLUEPRINT_LIMITS.PARTICIPANTS_MAX
    );

    const prevEditors = (target.editorEmails || []).filter(
      (em) => em !== activeSecEmail && em !== normEmail && synced.memberEmails.includes(em)
    );
    const prevCommenters = (target.commenterEmails || []).filter(
      (em) => em !== activeSecEmail && em !== normEmail && synced.memberEmails.includes(em)
    );

    const nextEditorEmails = role === 'editor' ? [...prevEditors, normEmail] : prevEditors;
    const nextCommenterEmails = role === 'commenter' ? [...prevCommenters, normEmail] : prevCommenters;

    let nextMinutesData = target.minutesData;
    if (isAttendee) {
      const existingAttendee = findLinkedAttendeeForEmail(target.minutesData.attendees, normEmail);
      if (!existingAttendee) {
        const newAttendee = {
          id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: displayName,
          role: 'عضو جلسه',
          status: 'present' as const,
          present: true,
          isSignatory: true,
          email: normEmail,
          attendanceConfirmed: false,
        };
        nextMinutesData = sanitizeMinutesDataForFirestore({
          ...target.minutesData,
          attendees: [...target.minutesData.attendees, newAttendee],
        });
      }
    }

    const docPath = `minutes/${minutesId}`;
    try {
      await commitOfflineAwareWrite(
        updateDoc(doc(db, 'minutes', minutesId), {
          participantEmails: synced.memberEmails,
          participants: synced.members,
          editorEmails: nextEditorEmails,
          commenterEmails: nextCommenterEmails,
          minutesData: nextMinutesData,
          updatedAt: serverTimestamp(),
        }),
        OperationType.UPDATE,
        docPath
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, docPath);
    }
  };

  const updateParticipantRole = async (
    minutesId: string,
    targetEmail: string,
    role: InviteRole
  ): Promise<void> => {
    if (!user || !user.emailVerified || !userEmail || !isValidFirestoreId(minutesId)) return;
    const target = sharedFiles.find((f) => f.id === minutesId);
    if (!target) return;
    if (target.status === 'closed') {
      throw new Error('صورت‌جلسه بسته شده قابل تغییر نیست.');
    }
    if (!isUserSecretaryOfFile(target, user.uid, userEmail)) {
      throw new Error('فقط دبیر فعال جلسه می‌تواند سطح دسترسی اعضا را تغییر دهد.');
    }
    const normTarget = normalizeEmail(targetEmail);
    const activeSecEmail = target.secretaryEmail || target.creatorEmail;
    if (!normTarget || normTarget === activeSecEmail) return;

    const baseEditors = (target.editorEmails || []).filter(
      (em) => em !== normTarget && em !== activeSecEmail && target.participantEmails.includes(em)
    );
    const baseCommenters = (target.commenterEmails || []).filter(
      (em) => em !== normTarget && em !== activeSecEmail && target.participantEmails.includes(em)
    );

    const nextEditors = role === 'editor' ? [...baseEditors, normTarget] : baseEditors;
    const nextCommenters = role === 'commenter' ? [...baseCommenters, normTarget] : baseCommenters;

    const docPath = `minutes/${minutesId}`;
    try {
      await commitOfflineAwareWrite(
        updateDoc(doc(db, 'minutes', minutesId), {
          editorEmails: nextEditors,
          commenterEmails: nextCommenters,
          updatedAt: serverTimestamp(),
        }),
        OperationType.UPDATE,
        docPath
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, docPath);
    }
  };

  const revokeMinutesInvite = async (inviteToken: string): Promise<void> => {
    if (!user || !user.emailVerified || !isValidInviteToken(inviteToken)) return;
    const docPath = `minutesInvites/${inviteToken}`;
    try {
      await commitOfflineAwareWrite(
        deleteDoc(doc(db, 'minutesInvites', inviteToken)),
        OperationType.DELETE,
        docPath
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, docPath);
    }
  };

  const removeMinutesEditor = async (minutesId: string, editorEmail: string): Promise<void> => {
    if (!user || !user.emailVerified || !isValidFirestoreId(minutesId)) return;
    const target = sharedFiles.find((f) => f.id === minutesId);
    if (!target) return;
    if (target.status === 'closed') {
      throw new Error('صورت‌جلسه بسته شده قابل تغییر نیست.');
    }
    if (!isUserSecretaryOfFile(target, user.uid, userEmail)) {
      throw new Error('فقط دبیر فعال جلسه می‌تواند دسترسی ویرایشگر را لغو کند.');
    }
    const normTarget = normalizeEmail(editorEmail);
    const nextEditors = (target.editorEmails || []).filter((em) => em !== normTarget);
    const docPath = `minutes/${minutesId}`;
    try {
      await commitOfflineAwareWrite(
        updateDoc(doc(db, 'minutes', minutesId), {
          editorEmails: nextEditors,
          updatedAt: serverTimestamp(),
        }),
        OperationType.UPDATE,
        docPath
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, docPath);
    }
  };

  const transferMinutesSecretary = async (
    minutesId: string,
    targetEmail: string
  ): Promise<void> => {
    if (!user || !user.emailVerified || !userEmail || !isValidFirestoreId(minutesId)) {
      throw new Error('برای انتقال نقش دبیر، ابتدا با حساب گوگل خود وارد شوید.');
    }
    const normTarget = normalizeEmail(targetEmail);
    if (!normTarget || normTarget === userEmail) {
      throw new Error('لطفاً یکی دیگر از اعضای عضو‌شده در صورت‌جلسه را انتخاب کنید.');
    }

    const docPath = `minutes/${minutesId}`;
    const minRef = doc(db, 'minutes', minutesId);
    const snap = await getDoc(minRef);
    if (!snap.exists()) {
      throw new Error('صورت‌جلسه مورد نظر یافت نشد.');
    }

    const raw = snap.data();
    if (raw.status === 'closed') {
      throw new Error('صورت‌جلسه بسته شده است و امکان انتقال نقش دبیر وجود ندارد.');
    }

    const currentSecEmail =
      typeof raw.secretaryEmail === 'string'
        ? normalizeEmail(raw.secretaryEmail)
        : normalizeEmail(raw.creatorEmail);
    if (currentSecEmail !== userEmail) {
      throw new Error('فقط دبیر فعلی جلسه می‌تواند نقش دبیر را به عضو دیگری منتقل کند.');
    }

    const rawParticipantEmails = Array.isArray(raw.participantEmails)
      ? (raw.participantEmails as unknown[]).map((em) => normalizeEmail(em)).filter(Boolean)
      : [];
    if (!rawParticipantEmails.includes(normTarget)) {
      throw new Error('کاربر انتخاب‌شده هنوز در فهرست اعضای این صورت‌جلسه نیست.');
    }

    const rawParticipants = Array.isArray(raw.participants)
      ? (raw.participants as Array<{ email?: string; name?: string }>)
      : [];
    const targetParticipant = rawParticipants.find((p) => normalizeEmail(p?.email) === normTarget);
    const targetName = toPersianDigits(
      String(targetParticipant?.name || normTarget)
    ).slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);

    const prevEditorEmails = Array.isArray(raw.editorEmails)
      ? (raw.editorEmails as unknown[]).map((em) => normalizeEmail(em)).filter(Boolean)
      : [];
    const nextEditorEmails = prevEditorEmails.filter((em) => em !== normTarget);

    const prevCommenterEmails = Array.isArray(raw.commenterEmails)
      ? (raw.commenterEmails as unknown[]).map((em) => normalizeEmail(em)).filter(Boolean)
      : [];
    const nextCommenterEmails = prevCommenterEmails.filter((em) => em !== normTarget);

    const currentSecName = toPersianDigits(
      String(raw.secretaryName || raw.creatorName || user.displayName || userEmail)
    ).slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);

    try {
      // Log transfer while caller is still the active secretary
      await appendMinutesChangeLog({
        minutesId,
        actionType: 'secretary_transferred',
        summary: `انتقال نقش دبیر جلسه از «${currentSecName}» به «${targetName}»`,
        changes: [`انتقال نقش دبیر جلسه از «${currentSecName}» به «${targetName}»`],
        participantEmails: rawParticipantEmails,
      });

      const updatePatch: Record<string, unknown> = {
        secretaryEmail: normTarget,
        secretaryName: targetName,
        updatedAt: serverTimestamp(),
      };
      if (Array.isArray(raw.editorEmails)) {
        updatePatch.editorEmails = nextEditorEmails;
      }
      if (Array.isArray(raw.commenterEmails)) {
        updatePatch.commenterEmails = nextCommenterEmails;
      }

      await commitOfflineAwareWrite(
        updateDoc(minRef, updatePatch),
        OperationType.UPDATE,
        docPath
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, docPath);
    }
  };

  const previewMinutesInvite = async (inviteToken: string): Promise<InvitePreviewInfo> => {
    if (!user || !user.emailVerified || !userEmail) {
      throw new Error('برای بررسی لینک دعوت، ابتدا با حساب گوگل خود وارد شوید.');
    }
    const cleanToken = inviteToken.trim();
    if (!isValidInviteToken(cleanToken)) {
      throw new Error('لینک دعوت نامعتبر است.');
    }

    const inviteRef = doc(db, 'minutesInvites', cleanToken);
    let inviteSnap;
    try {
      inviteSnap = await getDoc(inviteRef);
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `minutesInvites/${cleanToken}`);
    }

    if (!inviteSnap || !inviteSnap.exists()) {
      throw new Error('این لینک دعوت یافت نشد یا توسط دبیر جلسه لغو شده است.');
    }

    const invData = inviteSnap.data();
    if (invData.active === false) {
      throw new Error('این لینک دعوت توسط دبیر جلسه غیرفعال شده است.');
    }

    const minutesId = String(invData.minutesId || '');
    const role: InviteRole =
      invData.role === 'editor'
        ? 'editor'
        : invData.role === 'commenter'
          ? 'commenter'
          : 'viewer';
    const isAttendee = invData.isAttendee === true;
    const minutesTitle = toPersianDigits(String(invData.minutesTitle || 'صورت‌جلسه'));
    const createdByName = toPersianDigits(String(invData.createdByName || 'دبیر جلسه'));
    if (!isValidFirestoreId(minutesId)) {
      throw new Error('شناسه صورت‌جلسه در لینک دعوت معتبر نیست.');
    }

    let alreadyMember = false;
    let alreadySecretary = false;
    let alreadyConfirmedAttendee = false;
    let isClosed = false;
    let allowLinkInvites = true;

    try {
      const existingSnap = await getDoc(doc(db, 'minutes', minutesId));
      if (existingSnap.exists()) {
        const d = existingSnap.data();
        alreadyMember = true;
        isClosed = d.status === 'closed';
        allowLinkInvites = d.allowLinkInvites !== false;
        const activeSecEmail =
          typeof d.secretaryEmail === 'string'
            ? normalizeEmail(d.secretaryEmail)
            : normalizeEmail(d.creatorEmail);
        alreadySecretary = Boolean(activeSecEmail && activeSecEmail === userEmail);
        const liveMinutes = sanitizeMinutesDataForFirestore(d.minutesData as MeetingMinutesData);
        const linked = findLinkedAttendeeForEmail(liveMinutes.attendees, userEmail);
        alreadyConfirmedAttendee = Boolean(linked && linked.attendanceConfirmed !== false);
      }
    } catch {
      // Expected for first-time joiners who are not yet participants
    }

    return {
      token: cleanToken,
      minutesId,
      minutesTitle,
      role,
      isAttendee,
      createdByName,
      alreadyMember,
      alreadySecretary,
      alreadyConfirmedAttendee,
      isClosed,
      allowLinkInvites,
    };
  };

  const acceptMinutesInvite = async (
    inviteToken: string,
    options?: { acceptAsAttendee?: boolean }
  ): Promise<AcceptInviteResult> => {
    if (!user || !user.emailVerified || !userEmail) {
      throw new Error('برای پیوستن به صورت‌جلسه، ابتدا با حساب گوگل خود وارد شوید.');
    }
    const cleanToken = inviteToken.trim();
    if (!isValidInviteToken(cleanToken)) {
      throw new Error('لینک دعوت نامعتبر است.');
    }

    const inviteRef = doc(db, 'minutesInvites', cleanToken);
    let inviteSnap;
    try {
      inviteSnap = await getDoc(inviteRef);
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `minutesInvites/${cleanToken}`);
    }

    if (!inviteSnap || !inviteSnap.exists()) {
      throw new Error('این لینک دعوت یافت نشد یا توسط دبیر جلسه لغو شده است.');
    }

    const invData = inviteSnap.data();
    if (invData.active === false) {
      throw new Error('این لینک دعوت توسط دبیر جلسه غیرفعال شده است.');
    }

    const minutesId = String(invData.minutesId || '');
    const role: InviteRole =
      invData.role === 'editor'
        ? 'editor'
        : invData.role === 'commenter'
          ? 'commenter'
          : 'viewer';
    const inviteHasAttendee = invData.isAttendee === true;
    const wantAttendee = inviteHasAttendee && options?.acceptAsAttendee === true;
    const minutesTitle = toPersianDigits(String(invData.minutesTitle || 'صورت‌جلسه'));
    if (!isValidFirestoreId(minutesId)) {
      throw new Error('شناسه صورت‌جلسه در لینک دعوت معتبر نیست.');
    }

    const minutesRef = doc(db, 'minutes', minutesId);
    const myName = toPersianDigits(user.displayName || userEmail).slice(
      0,
      BLUEPRINT_LIMITS.DISPLAY_NAME_MAX
    );

    const buildSelfAttendeeEntry = () => ({
      id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: myName,
      role: 'عضو جلسه',
      status: 'present' as const,
      present: true,
      isSignatory: true,
      email: userEmail,
      attendanceConfirmed: true,
    });

    // First check if the signed-in user already has read access to this minutes
    let alreadyReadableDoc: Record<string, unknown> | null = null;
    try {
      const existingSnap = await getDoc(minutesRef);
      if (existingSnap.exists()) {
        alreadyReadableDoc = existingSnap.data();
      }
    } catch {
      // Permission denied expected when user is not yet a participant
      alreadyReadableDoc = null;
    }

    if (alreadyReadableDoc) {
      const activeSecEmail =
        typeof alreadyReadableDoc.secretaryEmail === 'string'
          ? normalizeEmail(alreadyReadableDoc.secretaryEmail)
          : normalizeEmail(alreadyReadableDoc.creatorEmail);
      const isSec = Boolean(activeSecEmail && activeSecEmail === userEmail);
      if (isSec) {
        return {
          minutesId,
          role,
          isAttendee: inviteHasAttendee,
          joinedAsAttendee: false,
          minutesTitle,
          alreadySecretary: true,
          alreadyMember: true,
          upgradedToEditor: false,
          upgradedToCommenter: false,
        };
      }

      if (alreadyReadableDoc.status === 'closed') {
        return {
          minutesId,
          role,
          isAttendee: inviteHasAttendee,
          joinedAsAttendee: false,
          minutesTitle,
          alreadySecretary: false,
          alreadyMember: true,
          upgradedToEditor: false,
          upgradedToCommenter: false,
        };
      }

      const existingEditors = Array.isArray(alreadyReadableDoc.editorEmails)
        ? (alreadyReadableDoc.editorEmails as unknown[]).map((em) => normalizeEmail(em))
        : [];
      const existingCommenters = Array.isArray(alreadyReadableDoc.commenterEmails)
        ? (alreadyReadableDoc.commenterEmails as unknown[]).map((em) => normalizeEmail(em))
        : [];
      const isAlreadyEditor = existingEditors.includes(userEmail);
      const isAlreadyCommenter = existingCommenters.includes(userEmail);

      const liveMinutes = sanitizeMinutesDataForFirestore(
        alreadyReadableDoc.minutesData as MeetingMinutesData
      );
      const existingLinkedAtt = findLinkedAttendeeForEmail(liveMinutes.attendees, userEmail);

      const needsEditorUpgrade = role === 'editor' && !isAlreadyEditor;
      const needsCommenterUpgrade = role === 'commenter' && !isAlreadyEditor && !isAlreadyCommenter;
      const needsAppendAttendee = wantAttendee && !existingLinkedAtt;
      const needsConfirmExistingAttendee =
        wantAttendee && Boolean(existingLinkedAtt && existingLinkedAtt.attendanceConfirmed === false);

      let joinedAsAttendee = Boolean(existingLinkedAtt && existingLinkedAtt.attendanceConfirmed !== false);

      if (needsEditorUpgrade || needsCommenterUpgrade || needsAppendAttendee) {
        const upgradePayload: Record<string, unknown> = {
          lastJoinedInviteToken: cleanToken,
          updatedAt: serverTimestamp(),
        };
        if (role === 'editor' && !isAlreadyEditor) {
          upgradePayload.editorEmails = arrayUnion(userEmail);
        } else if (role === 'commenter' && !isAlreadyCommenter) {
          upgradePayload.commenterEmails = arrayUnion(userEmail);
        }
        if (needsAppendAttendee) {
          upgradePayload['minutesData.attendees'] = arrayUnion(buildSelfAttendeeEntry());
        }
        try {
          await commitOfflineAwareWrite(
            updateDoc(minutesRef, upgradePayload),
            OperationType.UPDATE,
            `minutes/${minutesId}`
          );
          if (needsAppendAttendee) {
            joinedAsAttendee = true;
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : '';
          if (msg.includes('permission-denied') || msg.includes('Missing or insufficient')) {
            throw new Error(
              'امکان به‌روزرسانی دسترسی از طریق این لینک وجود ندارد؛ ممکن است لینک غیرفعال شده یا صورت‌جلسه بسته باشد.'
            );
          }
          handleFirestoreError(err, OperationType.UPDATE, `minutes/${minutesId}`);
        }
      }

      if (needsConfirmExistingAttendee && existingLinkedAtt) {
        const confirmedAttendees = liveMinutes.attendees.map((att) =>
          att.id === existingLinkedAtt.id || normalizeEmail(att.email || '') === userEmail
            ? { ...att, attendanceConfirmed: true }
            : att
        );
        await commitOfflineAwareWrite(
          updateDoc(minutesRef, {
            'minutesData.attendees': confirmedAttendees,
            updatedAt: serverTimestamp(),
          }),
          OperationType.UPDATE,
          `minutes/${minutesId}`
        );
        joinedAsAttendee = true;
      }

      return {
        minutesId,
        role,
        isAttendee: inviteHasAttendee,
        joinedAsAttendee,
        minutesTitle,
        alreadySecretary: false,
        alreadyMember: true,
        upgradedToEditor: needsEditorUpgrade,
        upgradedToCommenter: needsCommenterUpgrade,
      };
    }

    // First-time join via invite token (Action 5 in firestore.rules)
    const joinPayload: Record<string, unknown> = {
      participantEmails: arrayUnion(userEmail),
      participants: arrayUnion({ email: userEmail, name: myName }),
      lastJoinedInviteToken: cleanToken,
      updatedAt: serverTimestamp(),
    };
    if (role === 'editor') {
      joinPayload.editorEmails = arrayUnion(userEmail);
    } else if (role === 'commenter') {
      joinPayload.commenterEmails = arrayUnion(userEmail);
    }
    if (wantAttendee) {
      joinPayload['minutesData.attendees'] = arrayUnion(buildSelfAttendeeEntry());
    }

    try {
      await commitOfflineAwareWrite(
        updateDoc(minutesRef, joinPayload),
        OperationType.UPDATE,
        `minutes/${minutesId}`
      );
      return {
        minutesId,
        role,
        isAttendee: inviteHasAttendee,
        joinedAsAttendee: wantAttendee,
        minutesTitle,
        alreadySecretary: false,
        alreadyMember: false,
        upgradedToEditor: false,
        upgradedToCommenter: false,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('permission-denied') || msg.includes('Missing or insufficient')) {
        throw new Error(
          'امکان پیوستن به این صورت‌جلسه وجود ندارد. ممکن است دعوت با لینک غیرفعال شده، صورت‌جلسه بسته باشد یا ظرفیت اعضا تکمیل باشد.'
        );
      }
      handleFirestoreError(err, OperationType.UPDATE, `minutes/${minutesId}`);
    }
  };

  const confirmMyAttendanceLink = async (minutesId: string): Promise<void> => {
    if (!user || !user.emailVerified || !userEmail || !isValidFirestoreId(minutesId)) {
      throw new Error('ابتدا با حساب گوگل خود وارد شوید.');
    }
    const minRef = doc(db, 'minutes', minutesId);
    const snap = await getDoc(minRef);
    if (!snap.exists()) {
      throw new Error('صورت‌جلسه مورد نظر یافت نشد.');
    }
    const raw = snap.data();
    if (raw.status === 'closed') {
      throw new Error('این صورت‌جلسه بسته شده و قابل تغییر نیست.');
    }
    const liveMinutes = sanitizeMinutesDataForFirestore(raw.minutesData as MeetingMinutesData);
    const linked = findLinkedAttendeeForEmail(liveMinutes.attendees, userEmail);
    if (!linked) {
      throw new Error('ایمیل شما به هیچ ردیفی در فهرست حضار این صورت‌جلسه متصل نیست.');
    }
    const nextAttendees = liveMinutes.attendees.map((att) =>
      normalizeEmail(att.email || '') === userEmail
        ? { ...att, attendanceConfirmed: true }
        : att
    );
    const docPath = `minutes/${minutesId}`;
    try {
      await commitOfflineAwareWrite(
        updateDoc(minRef, {
          'minutesData.attendees': nextAttendees,
          updatedAt: serverTimestamp(),
        }),
        OperationType.UPDATE,
        docPath
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, docPath);
    }
  };

  const updateMyAttendeeProfile = async (
    minutesId: string,
    profile: { name: string; role: string }
  ): Promise<void> => {
    if (!user || !user.emailVerified || !userEmail || !isValidFirestoreId(minutesId)) {
      throw new Error('ابتدا با حساب گوگل خود وارد شوید.');
    }
    const cleanName = toPersianDigits(profile.name.trim()).slice(0, 120);
    const cleanRole = toPersianDigits(profile.role.trim()).slice(0, 120);
    if (!cleanName) {
      throw new Error('لطفاً نام خود را وارد کنید.');
    }

    const minRef = doc(db, 'minutes', minutesId);
    const snap = await getDoc(minRef);
    if (!snap.exists()) {
      throw new Error('صورت‌جلسه مورد نظر یافت نشد.');
    }
    const raw = snap.data();
    if (raw.status === 'closed') {
      throw new Error('این صورت‌جلسه بسته شده و مشخصات حضار دیگر قابل ویرایش نیست.');
    }
    const liveMinutes = sanitizeMinutesDataForFirestore(raw.minutesData as MeetingMinutesData);
    const linked = findLinkedAttendeeForEmail(liveMinutes.attendees, userEmail);
    if (!linked) {
      throw new Error('ایمیل شما به فهرست حضار این جلسه متصل نیست.');
    }

    // Strictly update ONLY own name and role — NEVER mutate attendance status (present/late/absent)
    const nextAttendees = liveMinutes.attendees.map((att) =>
      normalizeEmail(att.email || '') === userEmail
        ? { ...att, name: cleanName, role: cleanRole }
        : att
    );
    const nextSignatories = (liveMinutes.signatories || []).map((sig) =>
      normalizeEmail(sig.email || '') === userEmail
        ? { ...sig, name: cleanName, role: cleanRole }
        : sig
    );

    const docPath = `minutes/${minutesId}`;
    try {
      await commitOfflineAwareWrite(
        updateDoc(minRef, {
          'minutesData.attendees': nextAttendees,
          'minutesData.signatories': nextSignatories,
          updatedAt: serverTimestamp(),
        }),
        OperationType.UPDATE,
        docPath
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, docPath);
    }
  };

  const unlinkMyAttendance = async (minutesId: string): Promise<void> => {
    if (!user || !user.emailVerified || !userEmail || !isValidFirestoreId(minutesId)) {
      throw new Error('ابتدا با حساب گوگل خود وارد شوید.');
    }
    const minRef = doc(db, 'minutes', minutesId);
    const snap = await getDoc(minRef);
    if (!snap.exists()) {
      throw new Error('صورت‌جلسه مورد نظر یافت نشد.');
    }
    const raw = snap.data();
    if (raw.status === 'closed') {
      throw new Error(
        'صورت‌جلسه بسته شده است؛ امکان خروج از نقش حضار یا حذف تاییدیه ثبت‌شده وجود ندارد.'
      );
    }

    const liveMinutes = sanitizeMinutesDataForFirestore(raw.minutesData as MeetingMinutesData);
    const hasLinkedAttendee = Boolean(findLinkedAttendeeForEmail(liveMinutes.attendees, userEmail));
    const hasLinkedSignatory = (liveMinutes.signatories || []).some(
      (sig) => normalizeEmail(sig.email || '') === userEmail
    );

    const docPath = `minutes/${minutesId}`;
    if (hasLinkedAttendee || hasLinkedSignatory) {
      // Disconnect email & confirmation from the attendee/signatory row; any written name remains completely unlinked
      const nextAttendees = liveMinutes.attendees.map((att) =>
        normalizeEmail(att.email || '') === userEmail
          ? { ...att, email: '', attendanceConfirmed: false }
          : att
      );
      const nextSignatories = (liveMinutes.signatories || []).map((sig) =>
        normalizeEmail(sig.email || '') === userEmail ? { ...sig, email: '' } : sig
      );
      try {
        await commitOfflineAwareWrite(
          updateDoc(minRef, {
            'minutesData.attendees': nextAttendees,
            'minutesData.signatories': nextSignatories,
            updatedAt: serverTimestamp(),
          }),
          OperationType.UPDATE,
          docPath
        );
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, docPath);
      }
    }

    // Remove the user's own approval document while minutes is open
    try {
      const approvalRef = doc(db, 'minutes', minutesId, 'approvals', user.uid);
      const approvalSnap = await getDoc(approvalRef);
      if (approvalSnap.exists()) {
        await commitOfflineAwareWrite(
          deleteDoc(approvalRef),
          OperationType.DELETE,
          `minutes/${minutesId}/approvals/${user.uid}`
        );
      }
    } catch (err) {
      console.warn('Could not delete own approval during attendance unlink:', err);
    }
  };

  const renameMinutesFile = async (fileId: string, newName: string): Promise<void> => {
    if (!user || !isValidFirestoreId(fileId)) return;
    const cleanName = sanitizeFileName(newName, 'صورت‌جلسه');
    const cleanTitle = cleanName.slice(0, BLUEPRINT_LIMITS.TITLE_MAX);
    const shared = sharedFiles.find((f) => f.id === fileId);

    if (shared) {
      if (shared.status === 'closed') {
        throw new Error('صورت‌جلسه بسته شده قابل تغییر نام نیست.');
      }
      const canRename =
        isUserSecretaryOfFile(shared, user.uid, userEmail) ||
        (shared.editorEmails || []).includes(userEmail);
      if (!canRename) {
        throw new Error('فقط دبیر یا ویرایشگران مجاز می‌توانند نام این صورت‌جلسه را تغییر دهند.');
      }
      const docPath = `minutes/${fileId}`;
      const updatedMinutesData = sanitizeMinutesDataForFirestore({
        ...shared.minutesData,
        title: cleanTitle,
      });
      try {
        await commitOfflineAwareWrite(
          updateDoc(doc(db, 'minutes', fileId), {
            fileName: cleanName,
            title: cleanTitle,
            minutesData: updatedMinutesData,
            updatedAt: serverTimestamp(),
          }),
          OperationType.UPDATE,
          docPath
        );
        if (shared.fileName !== cleanName || shared.title !== cleanTitle) {
          await appendMinutesChangeLog({
            minutesId: fileId,
            actionType: 'renamed',
            changes: [
              `تغییر عنوان صورت‌جلسه از «${(shared.title || shared.fileName).slice(0, 80)}» به «${cleanTitle.slice(0, 80)}»`,
            ],
            participantEmails: shared.participantEmails,
          });
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, docPath);
      }
      return;
    }

    const personal = personalFiles.find((f) => f.id === fileId);
    const docPath = `users/${user.uid}/minutesFiles/${fileId}`;
    const personalUpdatePayload: Record<string, unknown> = {
      fileName: cleanName,
      title: cleanTitle,
      updatedAt: serverTimestamp(),
    };
    if (personal) {
      personalUpdatePayload.minutesData = sanitizeMinutesDataForFirestore({
        ...personal.minutesData,
        title: cleanTitle,
      });
    }
    try {
      await commitOfflineAwareWrite(
        updateDoc(doc(db, 'users', user.uid, 'minutesFiles', fileId), personalUpdatePayload),
        OperationType.UPDATE,
        docPath
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, docPath);
    }
  };

  const deleteMinutesFile = async (fileId: string): Promise<void> => {
    if (!user || !isValidFirestoreId(fileId)) return;
    const shared = sharedFiles.find((f) => f.id === fileId);

    if (shared) {
      if (!user.emailVerified || !userEmail) {
        throw new Error('برای حذف دسترسی از صورت‌جلسه، ابتدا با حساب گوگل تاییدشده وارد شوید.');
      }

      const docPath = `minutes/${fileId}`;
      const minRef = doc(db, 'minutes', fileId);

      try {
        const snap = await getDoc(minRef);
        if (!snap.exists()) return;
        const raw = snap.data();

        const prevParticipantEmails = Array.isArray(raw.participantEmails)
          ? (raw.participantEmails as unknown[]).map((em) => normalizeEmail(em)).filter(Boolean)
          : [];
        if (!prevParticipantEmails.includes(userEmail)) {
          return;
        }

        const prevParticipants = Array.isArray(raw.participants)
          ? (raw.participants as Array<{ email?: string; name?: string }>)
          : [];
        const prevEditorEmails = Array.isArray(raw.editorEmails)
          ? (raw.editorEmails as unknown[]).map((em) => normalizeEmail(em)).filter(Boolean)
          : [];
        const prevCommenterEmails = Array.isArray(raw.commenterEmails)
          ? (raw.commenterEmails as unknown[]).map((em) => normalizeEmail(em)).filter(Boolean)
          : [];

        const nextParticipantEmails = prevParticipantEmails.filter((em) => em !== userEmail);
        const nextParticipants = prevParticipants.filter(
          (p) => normalizeEmail(p?.email) !== userEmail
        );

        const activeSecEmail =
          typeof raw.secretaryEmail === 'string'
            ? normalizeEmail(raw.secretaryEmail)
            : normalizeEmail(raw.creatorEmail);
        const isCurrentSecretary = Boolean(activeSecEmail && activeSecEmail === userEmail);

        if (isCurrentSecretary) {
          // Secretary leaves: document, comments, approvals & edits remain fully intact.
          // Transfer Secretary role automatically to the FIRST person with edit access (editorEmails[0]),
          // or fall back to the first remaining joined member if there are no editors.
          const remainingEditors = prevEditorEmails.filter(
            (em) => em !== userEmail && nextParticipantEmails.includes(em)
          );
          let nextSecEmail = '';
          let nextSecName = '';
          let nextEditorEmails: string[] = [];

          if (remainingEditors.length > 0) {
            nextSecEmail = remainingEditors[0];
            nextEditorEmails = remainingEditors.slice(1);
          } else if (nextParticipantEmails.length > 0) {
            nextSecEmail = nextParticipantEmails[0];
            nextEditorEmails = [];
          }

          if (nextSecEmail) {
            const nextSecParticipant = nextParticipants.find(
              (p) => normalizeEmail(p?.email) === nextSecEmail
            );
            nextSecName = toPersianDigits(
              String(nextSecParticipant?.name || nextSecEmail)
            ).slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);

            if (raw.status !== 'closed') {
              const reasonLabel =
                remainingEditors.length > 0
                  ? `انتقال خودکار نقش دبیر جلسه به اولین ویرایشگر («${nextSecName}») پس از خروج دبیر قبلی`
                  : `انتقال خودکار نقش دبیر جلسه به «${nextSecName}» پس از خروج دبیر قبلی`;
              await appendMinutesChangeLog({
                minutesId: fileId,
                actionType: 'secretary_transferred',
                summary: reasonLabel,
                changes: [reasonLabel],
                participantEmails: prevParticipantEmails,
              });
            }
          }

          const handoffPatch: Record<string, unknown> = {
            participantEmails: nextParticipantEmails,
            participants: nextParticipants,
            editorEmails: nextEditorEmails,
            secretaryEmail: nextSecEmail,
            secretaryName: nextSecName,
            updatedAt: serverTimestamp(),
          };
          if (Array.isArray(raw.commenterEmails)) {
            handoffPatch.commenterEmails = nextSecEmail
              ? prevCommenterEmails.filter((em) => em !== nextSecEmail)
              : [];
          }

          await commitOfflineAwareWrite(
            updateDoc(minRef, handoffPatch),
            OperationType.UPDATE,
            docPath
          );
        } else {
          // Viewer, Commenter, or Editor leaves: remove ONLY self from access list; all comments, approvals & edits remain intact.
          const leavePatch: Record<string, unknown> = {
            participantEmails: nextParticipantEmails,
            participants: nextParticipants,
            updatedAt: serverTimestamp(),
          };
          if (Array.isArray(raw.editorEmails)) {
            leavePatch.editorEmails = prevEditorEmails.filter((em) => em !== userEmail);
          }
          if (Array.isArray(raw.commenterEmails)) {
            leavePatch.commenterEmails = prevCommenterEmails.filter((em) => em !== userEmail);
          }
          await commitOfflineAwareWrite(
            updateDoc(minRef, leavePatch),
            OperationType.UPDATE,
            docPath
          );
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, docPath);
      }
      if (archivedMinutesIds.includes(fileId)) {
        void deleteDoc(doc(db, 'users', user.uid, 'archivedMinutes', fileId)).catch(() => undefined);
      }
      return;
    }

    const docPath = `users/${user.uid}/minutesFiles/${fileId}`;
    try {
      await commitOfflineAwareWrite(
        deleteDoc(doc(db, 'users', user.uid, 'minutesFiles', fileId)),
        OperationType.DELETE,
        docPath
      );
      if (archivedMinutesIds.includes(fileId)) {
        void deleteDoc(doc(db, 'users', user.uid, 'archivedMinutes', fileId)).catch(() => undefined);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, docPath);
    }
  };

  const archiveMinutesFile = async (fileId: string): Promise<void> => {
    if (!user || !user.emailVerified || !isValidFirestoreId(fileId)) {
      throw new Error('برای بایگانی صورت‌جلسه، ابتدا با حساب گوگل خود وارد شوید.');
    }
    const docPath = `users/${user.uid}/archivedMinutes/${fileId}`;
    try {
      await commitOfflineAwareWrite(
        setDoc(doc(db, 'users', user.uid, 'archivedMinutes', fileId), {
          id: fileId,
          ownerId: user.uid,
          archivedAt: serverTimestamp(),
        }),
        OperationType.CREATE,
        docPath
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, docPath);
    }
  };

  const unarchiveMinutesFile = async (fileId: string): Promise<void> => {
    if (!user || !user.emailVerified || !isValidFirestoreId(fileId)) {
      throw new Error('برای خروج از بایگانی، ابتدا با حساب گوگل خود وارد شوید.');
    }
    const docPath = `users/${user.uid}/archivedMinutes/${fileId}`;
    try {
      await commitOfflineAwareWrite(
        deleteDoc(doc(db, 'users', user.uid, 'archivedMinutes', fileId)),
        OperationType.DELETE,
        docPath
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, docPath);
    }
  };

  const closeSharedMinutes = async (minutesId: string): Promise<void> => {
    if (!user || !user.emailVerified || !userEmail || !isValidFirestoreId(minutesId)) {
      throw new Error('لطفاً ابتدا با حساب گوگل خود وارد شوید.');
    }
    const localTarget = sharedFiles.find((f) => f.id === minutesId);
    let liveStatus = localTarget?.status;
    let liveSecretaryEmail = localTarget?.secretaryEmail || '';
    let liveSecretaryName = localTarget?.secretaryName || localTarget?.creatorName || '';
    let liveParticipants = localTarget?.participants || [];
    let liveParticipantEmails = localTarget?.participantEmails || [];
    let liveAttendees = localTarget?.minutesData?.attendees || [];
    let liveSignatories = localTarget?.minutesData?.signatories || [];

    try {
      const liveDocSnap = await getDoc(doc(db, 'minutes', minutesId));
      if (!liveDocSnap.exists()) {
        throw new Error('صورت‌جلسه مورد نظر یافت نشد.');
      }
      const d = liveDocSnap.data();
      liveStatus = d.status === 'closed' ? 'closed' : 'open';
      liveSecretaryEmail =
        typeof d.secretaryEmail === 'string'
          ? normalizeEmail(d.secretaryEmail)
          : normalizeEmail(d.creatorEmail);
      liveSecretaryName =
        typeof d.secretaryEmail === 'string'
          ? String(d.secretaryName || '')
          : String(d.creatorName || '');
      liveParticipants = Array.isArray(d.participants)
        ? d.participants.map((p: { email?: string; name?: string }) => ({
            email: normalizeEmail(p?.email),
            name: toPersianDigits(String(p?.name || '')),
          }))
        : [];
      liveParticipantEmails = Array.isArray(d.participantEmails)
        ? d.participantEmails.map((em: unknown) => normalizeEmail(em)).filter(Boolean)
        : [];
      const liveMinutes = sanitizeMinutesDataForFirestore(d.minutesData as MeetingMinutesData);
      liveAttendees = liveMinutes.attendees || [];
      liveSignatories = liveMinutes.signatories || [];
    } catch (err) {
      if (!localTarget) {
        handleFirestoreError(err, OperationType.GET, `minutes/${minutesId}`);
      }
    }

    if (liveStatus === 'closed') {
      throw new Error('این صورت‌جلسه قبلاً بسته شده است.');
    }
    if (!liveSecretaryEmail || liveSecretaryEmail !== userEmail) {
      throw new Error('بستن و قفل نهایی صورت‌جلسه فقط توسط دبیر فعال جلسه امکان‌پذیر است.');
    }

    // Verify at least 2/3 of present attendees (حاضرین و با تأخیر) have approved before allowing close
    let liveApprovals: Array<{ email: string; name?: string; approvedAtLabel?: string }> = [];
    try {
      const approvalsSnap = await getDocs(
        query(
          collection(db, 'minutes', minutesId, 'approvals'),
          where('minutesId', '==', minutesId)
        )
      );
      liveApprovals = approvalsSnap.docs.map((d) => {
        const data = d.data();
        return {
          email: normalizeEmail(data.email),
          name: String(data.name || ''),
          approvedAtLabel: String(data.approvedAtLabel || ''),
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, `minutes/${minutesId}/approvals`);
    }

    const quorum = computeApprovalQuorum(
      liveAttendees,
      liveApprovals,
      liveParticipants,
      liveSignatories
    );
    if (!quorum.canClose) {
      if (quorum.totalPresent === 0) {
        throw new Error(
          'هیچ عضو حاضری در فهرست حضار جلسه ثبت نشده است؛ برای بستن صورت‌جلسه ابتدا وضعیت حضور اعضا را در تب «اعضای جلسه» مشخص و ذخیره کنید.'
        );
      }
      throw new Error(
        `برای بستن صورت‌جلسه، تایید حداقل دوسوم حضار جلسه (${toPersianDigits(
          quorum.requiredApprovals
        )} از ${toPersianDigits(
          quorum.totalPresent
        )} نفر حاضر) الزامی است. تاکنون ${toPersianDigits(
          quorum.approvedCount
        )} نفر از حاضرین تایید کرده‌اند (${toPersianDigits(quorum.remainingApprovals)} تایید دیگر لازم است).`
      );
    }

    const docPath = `minutes/${minutesId}`;
    const closedByName = toPersianDigits(
      user.displayName || liveSecretaryName || userEmail
    ).slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
    const closedAtLabel = formatPersianDateTime(Date.now()).slice(
      0,
      BLUEPRINT_LIMITS.DATE_MAX
    );

    try {
      await commitOfflineAwareWrite(
        updateDoc(doc(db, 'minutes', minutesId), {
          status: 'closed',
          closedAt: serverTimestamp(),
          closedAtLabel,
          closedByUid: user.uid,
          closedByEmail: userEmail,
          closedByName,
          updatedAt: serverTimestamp(),
        }),
        OperationType.UPDATE,
        docPath
      );
      await appendMinutesChangeLog({
        minutesId,
        actionType: 'closed',
        summary: 'تایید نهایی و بستن صورت‌جلسه توسط دبیر جلسه',
        changes: ['تایید نهایی و بستن صورت‌جلسه توسط دبیر جلسه'],
        participantEmails: liveParticipantEmails,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, docPath);
    }
  };

  const addSectionComment = async (
    minutesId: string,
    sectionKey: CommentSectionKey,
    text: string
  ): Promise<void> => {
    if (!user || !user.emailVerified || !userEmail || !isValidFirestoreId(minutesId)) {
      throw new Error('برای ثبت نظر، ابتدا با حساب گوگل خود وارد شوید.');
    }
    const target = sharedFiles.find((f) => f.id === minutesId);
    if (!target) {
      throw new Error('برای ثبت نظر، ابتدا صورت‌جلسه را در حساب ابری ذخیره کنید.');
    }
    if (target.status === 'closed') {
      throw new Error('این صورت‌جلسه بسته شده و امکان ثبت نظر جدید وجود ندارد.');
    }
    const isSec = isUserSecretaryOfFile(target, user.uid, userEmail);
    const isEd = (target.editorEmails || []).includes(userEmail);
    const isCmt = (target.commenterEmails || []).includes(userEmail);
    const canComment = isSec || isEd || isCmt || !target.hasExplicitCommenterEmails;
    if (!canComment) {
      throw new Error('دسترسی شما در این صورت‌جلسه فقط مشاهده‌گر است و امکان ثبت نظر ندارید.');
    }

    const cleanText = sanitizeCommentText(text);
    if (!cleanText) {
      throw new Error('لطفاً متن نظر خود را وارد کنید.');
    }

    const commentId = generateFirestoreDocId('cmt');
    const docPath = `minutes/${minutesId}/comments/${commentId}`;
    const authorName = toPersianDigits(user.displayName || userEmail).slice(
      0,
      BLUEPRINT_LIMITS.DISPLAY_NAME_MAX
    );

    try {
      await commitOfflineAwareWrite(
        setDoc(doc(db, 'minutes', minutesId, 'comments', commentId), {
          id: commentId,
          minutesId,
          sectionKey,
          authorUid: user.uid,
          authorEmail: userEmail,
          authorName,
          text: cleanText,
          participantEmails: target.participantEmails,
          createdAtLabel: formatPersianDateTime(Date.now()).slice(0, BLUEPRINT_LIMITS.DATE_MAX),
          createdAt: serverTimestamp(),
        }),
        OperationType.CREATE,
        docPath
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, docPath);
    }
  };

  const deleteSectionComment = async (minutesId: string, commentId: string): Promise<void> => {
    if (!user || !isValidFirestoreId(minutesId) || !isValidFirestoreId(commentId)) return;
    const docPath = `minutes/${minutesId}/comments/${commentId}`;
    try {
      await commitOfflineAwareWrite(
        deleteDoc(doc(db, 'minutes', minutesId, 'comments', commentId)),
        OperationType.DELETE,
        docPath
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, docPath);
    }
  };

  const approveSharedMinutes = async (minutesId: string): Promise<void> => {
    if (!user || !user.emailVerified || !userEmail || !isValidFirestoreId(minutesId)) {
      throw new Error('برای تایید صورت‌جلسه، ابتدا با حساب گوگل خود وارد شوید.');
    }
    const localTarget = sharedFiles.find((f) => f.id === minutesId);
    let liveParticipantEmails = localTarget?.participantEmails || [];
    let liveParticipants = localTarget?.participants || [];
    let liveMinutes: MeetingMinutesData | null = localTarget?.minutesData
      ? sanitizeMinutesDataForFirestore(localTarget.minutesData)
      : null;
    let liveAttendees = liveMinutes?.attendees || [];
    let liveStatus: 'open' | 'closed' = localTarget?.status || 'open';

    try {
      const liveDocSnap = await getDoc(doc(db, 'minutes', minutesId));
      if (!liveDocSnap.exists()) {
        throw new Error('ابتدا صورت‌جلسه را ذخیره کنید.');
      }
      const d = liveDocSnap.data();
      liveStatus = d.status === 'closed' ? 'closed' : 'open';
      liveParticipantEmails = Array.isArray(d.participantEmails)
        ? d.participantEmails.map((em: unknown) => normalizeEmail(em)).filter(Boolean)
        : [];
      liveParticipants = Array.isArray(d.participants)
        ? d.participants.map((p: { email?: string; name?: string }) => ({
            email: normalizeEmail(p?.email),
            name: toPersianDigits(String(p?.name || '')),
          }))
        : [];
      liveMinutes = sanitizeMinutesDataForFirestore(d.minutesData as MeetingMinutesData);
      liveAttendees = liveMinutes.attendees || [];
    } catch (err) {
      if (!localTarget) {
        handleFirestoreError(err, OperationType.GET, `minutes/${minutesId}`);
      }
    }

    if (!liveParticipantEmails.includes(userEmail)) {
      throw new Error('شما در فهرست اعضای این صورت‌جلسه قرار ندارید.');
    }

    const linkedAtt = findLinkedAttendeeForEmail(liveAttendees, userEmail);
    if (!linkedAtt || !isAttendeePresentOrLate(linkedAtt)) {
      throw new Error(
        'فقط حضار جلسه (حاضر یا با تأخیر) که ایمیل آن‌ها به فهرست حضار متصل شده است می‌توانند صورت‌جلسه را تایید کنند.'
      );
    }

    // Approving the minutes simultaneously confirms the user's attendance if not yet confirmed (while open)
    if (linkedAtt.attendanceConfirmed === false && liveStatus === 'open' && liveMinutes) {
      const confirmedAttendees = liveMinutes.attendees.map((att) =>
        normalizeEmail(att.email || '') === userEmail
          ? { ...att, attendanceConfirmed: true }
          : att
      );
      try {
        await commitOfflineAwareWrite(
          updateDoc(doc(db, 'minutes', minutesId), {
            minutesData: {
              ...liveMinutes,
              attendees: confirmedAttendees,
            },
            updatedAt: serverTimestamp(),
          }),
          OperationType.UPDATE,
          `minutes/${minutesId}`
        );
      } catch (confirmErr) {
        handleFirestoreError(confirmErr, OperationType.UPDATE, `minutes/${minutesId}`);
      }
    }

    const uid = user.uid;
    const docPath = `minutes/${minutesId}/approvals/${uid}`;
    try {
      const existingApprovalSnap = await getDoc(doc(db, 'minutes', minutesId, 'approvals', uid));
      if (existingApprovalSnap.exists()) {
        return;
      }
    } catch {
      if (activeApprovals.some((a) => a.uid === uid || a.email === userEmail)) {
        return;
      }
    }

    const participantMatch = liveParticipants.find((p) => normalizeEmail(p.email) === userEmail);
    const approverName = toPersianDigits(
      linkedAtt.name || participantMatch?.name || user.displayName || userEmail
    ).slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);

    try {
      await commitOfflineAwareWrite(
        setDoc(doc(db, 'minutes', minutesId, 'approvals', uid), {
          id: uid,
          minutesId,
          uid,
          email: userEmail,
          name: approverName,
          participantEmails: liveParticipantEmails,
          approvedAtLabel: formatPersianDateTime(Date.now()).slice(0, BLUEPRINT_LIMITS.DATE_MAX),
          approvedAt: serverTimestamp(),
        }),
        OperationType.CREATE,
        docPath
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, docPath);
    }
  };

  const saveCloudTemplate = async (name: string, config: TemplateConfig): Promise<void> => {
    if (!user || !user.emailVerified) {
      throw new Error('برای ذخیره ابری قالب، ابتدا با حساب گوگل خود وارد شوید.');
    }
    const templateId = generateFirestoreDocId('tpl');
    const docPath = `users/${user.uid}/templates/${templateId}`;
    const cleanConfig = sanitizeTemplateConfigForFirestore(config);
    try {
      await commitOfflineAwareWrite(
        setDoc(doc(db, 'users', user.uid, 'templates', templateId), {
          id: templateId,
          ownerId: user.uid,
          name: sanitizeTemplateName(name),
          createdAtLabel: formatPersianDateOnly(Date.now()).slice(0, BLUEPRINT_LIMITS.DATE_MAX),
          config: cleanConfig,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
        OperationType.CREATE,
        docPath
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, docPath);
    }
  };

  const deleteCloudTemplate = async (templateId: string): Promise<void> => {
    if (!user || !isValidFirestoreId(templateId)) return;
    const docPath = `users/${user.uid}/templates/${templateId}`;
    try {
      await commitOfflineAwareWrite(
        deleteDoc(doc(db, 'users', user.uid, 'templates', templateId)),
        OperationType.DELETE,
        docPath
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, docPath);
    }
  };

  return (
    <FirebaseContext.Provider
      value={{
        user,
        userEmail,
        authReady,
        isSigningIn,
        authError,
        isOnline,
        hasPendingSync,
        persistenceEnabled: firestorePersistenceEnabled,
        clearAuthError: () => setAuthError(null),
        signInWithGoogle,
        logout,
        cloudFiles,
        archivedMinutesIds,
        filesLoading,
        cloudTemplates,
        templatesLoading,
        groups,
        groupsLoading,
        activeCollabMinutesId,
        setActiveCollabMinutesId,
        activeComments,
        activeApprovals,
        activeChangeLogs,
        activeInvites,
        collabLoading,
        saveMinutesFile,
        duplicateMinutesFile,
        renameMinutesFile,
        deleteMinutesFile,
        archiveMinutesFile,
        unarchiveMinutesFile,
        closeSharedMinutes,
        createMinutesInvite,
        previewMinutesInvite,
        revokeMinutesInvite,
        removeMinutesEditor,
        setMinutesAllowLinkInvites,
        inviteMemberByEmail,
        updateParticipantRole,
        transferMinutesSecretary,
        acceptMinutesInvite,
        confirmMyAttendanceLink,
        updateMyAttendeeProfile,
        unlinkMyAttendance,
        addSectionComment,
        deleteSectionComment,
        approveSharedMinutes,
        createGroup,
        updateGroup,
        leaveGroup,
        deleteGroup,
        hasGmailToken,
        connectGmailAccess,
        sendGmailNotification,
        saveCloudTemplate,
        deleteCloudTemplate,
      }}
    >
      {children}
    </FirebaseContext.Provider>
  );
};

export function useFirebase(): FirebaseContextValue {
  const ctx = useContext(FirebaseContext);
  if (!ctx) {
    throw new Error('useFirebase must be used inside FirebaseProvider');
  }
  return ctx;
}
