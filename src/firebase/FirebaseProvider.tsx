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
  MeetingGroup,
  MeetingMinutesData,
  MinutesApproval,
  MinutesComment,
  ParticipantInfo,
  SavedMinutesFile,
  SavedTemplateProfile,
  TemplateConfig,
} from '../types/minutes';
import { toPersianDigits } from '../utils/persianNumbers';
import { sendEmailViaGmailApi } from '../utils/gmailSender';
import {
  OperationType,
  formatFirebaseUserMessage,
  handleFirestoreError,
} from './errors';
import {
  BLUEPRINT_LIMITS,
  VALID_COMMENT_SECTIONS,
  computeApprovalQuorum,
  generateFirestoreDocId,
  isValidEmailFormat,
  isValidFirestoreId,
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
  members: GroupMember[];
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
  filesLoading: boolean;
  cloudTemplates: SavedTemplateProfile[];
  templatesLoading: boolean;
  groups: MeetingGroup[];
  groupsLoading: boolean;
  activeCollabMinutesId: string | null;
  setActiveCollabMinutesId: (minutesId: string | null) => void;
  activeComments: MinutesComment[];
  activeApprovals: MinutesApproval[];
  collabLoading: boolean;
  saveMinutesFile: (args: SaveMinutesFileArgs) => Promise<string>;
  renameMinutesFile: (fileId: string, newName: string) => Promise<void>;
  deleteMinutesFile: (fileId: string) => Promise<void>;
  closeSharedMinutes: (minutesId: string) => Promise<void>;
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
  const [cloudTemplates, setCloudTemplates] = useState<SavedTemplateProfile[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [groups, setGroups] = useState<MeetingGroup[]>([]);
  const [groupsLoading, setGroupsLoading] = useState(false);

  const [activeCollabMinutesId, setActiveCollabMinutesId] = useState<string | null>(null);
  const [activeComments, setActiveComments] = useState<MinutesComment[]>([]);
  const [activeApprovals, setActiveApprovals] = useState<MinutesApproval[]>([]);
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
        setCloudTemplates([]);
        setGroups([]);
        setActiveComments([]);
        setActiveApprovals([]);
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
            chairpersonEmail: emailLower,
            chairpersonName: toPersianDigits(minutesData.chairperson || displayName),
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

            return {
              id: docSnap.id,
              name: toPersianDigits(String(d.name || 'گروه')),
              description: toPersianDigits(String(d.description || '')),
              ownerId: String(d.ownerId || ''),
              ownerEmail: normalizeEmail(d.ownerEmail),
              ownerName: toPersianDigits(String(d.ownerName || '')),
              defaultChairpersonEmail: normalizeEmail(d.defaultChairpersonEmail),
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
              chairpersonEmail: normalizeEmail(d.chairpersonEmail),
              chairpersonName: toPersianDigits(
                String(d.chairpersonName || minutesData.chairperson || '')
              ),
              participantEmails: Array.isArray(d.participantEmails)
                ? d.participantEmails.map((em: unknown) => normalizeEmail(em))
                : [],
              participants,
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

    return () => {
      unsubPersonal();
      unsubTemplates();
      unsubGroups();
      unsubShared();
    };
  }, [authReady, user]);

  // Listen to section comments & approvals for the active shared minutes document
  useEffect(() => {
    if (
      !authReady ||
      !user ||
      !user.emailVerified ||
      !userEmail ||
      !activeCollabMinutesId ||
      !isValidFirestoreId(activeCollabMinutesId)
    ) {
      setActiveComments([]);
      setActiveApprovals([]);
      setCollabLoading(false);
      return;
    }

    const activeShared = sharedFiles.find((f) => f.id === activeCollabMinutesId);
    if (!activeShared) {
      setActiveComments([]);
      setActiveApprovals([]);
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
      where('participantEmails', 'array-contains', userEmail)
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
      where('participantEmails', 'array-contains', userEmail)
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

    return () => {
      unsubComments();
      unsubApprovals();
    };
  }, [authReady, user, userEmail, activeCollabMinutesId, sharedFiles]);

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
    { name, description, defaultChairpersonEmail, members }: SaveGroupArgs
  ): Promise<void> => {
    if (!user || !user.emailVerified || !userEmail || !isValidFirestoreId(groupId)) return;
    const existingGroup = groups.find((g) => g.id === groupId);
    if (!existingGroup) {
      throw new Error('گروه مورد نظر یافت نشد.');
    }

    const isOwner = existingGroup.ownerId === user.uid;
    const isChair =
      Boolean(existingGroup.defaultChairpersonEmail) &&
      existingGroup.defaultChairpersonEmail === userEmail;

    if (!isOwner && !isChair) {
      throw new Error('فقط سازنده یا رئیس گروه مجاز به ویرایش اعضای گروه است.');
    }

    const docPath = `groups/${groupId}`;
    let syncedMemberEmails: string[] = [];
    let syncedMembersList: GroupMember[] = [];

    try {
      if (isOwner) {
        const payload = sanitizeGroupPayload({
          name,
          description,
          ownerEmail: existingGroup.ownerEmail || userEmail,
          ownerName: existingGroup.ownerName || user.displayName || userEmail,
          defaultChairpersonEmail,
          members,
        });
        syncedMemberEmails = payload.memberEmails;
        syncedMembersList = payload.members;

        await updateDoc(doc(db, 'groups', groupId), {
          name: payload.name,
          description: payload.description,
          defaultChairpersonEmail: payload.defaultChairpersonEmail,
          memberEmails: payload.memberEmails,
          members: payload.members,
          updatedAt: serverTimestamp(),
        });
      } else {
        // Chairperson can ONLY add/remove members while keeping owner & self in the group
        const chairObj = existingGroup.members.find(
          (m) => normalizeEmail(m.email) === userEmail
        );
        const synced = sanitizeGroupMembersList(
          members,
          [
            {
              email: existingGroup.ownerEmail,
              name: existingGroup.ownerName || existingGroup.ownerEmail,
            },
            {
              email: existingGroup.defaultChairpersonEmail,
              name: chairObj?.name || existingGroup.defaultChairpersonEmail,
            },
          ],
          BLUEPRINT_LIMITS.GROUP_MEMBERS_MAX
        );
        syncedMemberEmails = synced.memberEmails;
        syncedMembersList = synced.members;

        await updateDoc(doc(db, 'groups', groupId), {
          memberEmails: synced.memberEmails,
          members: synced.members,
          updatedAt: serverTimestamp(),
        });
      }

      // Sync updated members into any open minutes belonging to this group
      const openGroupMinutes = sharedFiles.filter(
        (m) => m.groupId === groupId && m.status === 'open'
      );
      for (const m of openGroupMinutes) {
        const syncedMinutesMembers = sanitizeGroupMembersList(
          syncedMembersList,
          [
            { email: m.creatorEmail, name: m.creatorName },
            { email: m.chairpersonEmail, name: m.chairpersonName },
          ],
          BLUEPRINT_LIMITS.PARTICIPANTS_MAX
        );
        if (syncedMinutesMembers.memberEmails.length === 0 && syncedMemberEmails.length === 0) {
          continue;
        }
        try {
          await updateDoc(doc(db, 'minutes', m.id), {
            participantEmails: syncedMinutesMembers.memberEmails,
            participants: syncedMinutesMembers.members,
            updatedAt: serverTimestamp(),
          });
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
      const rawChairEmail = normalizeEmail(rawData.defaultChairpersonEmail);

      if (rawOwnerEmail === userEmail) {
        throw new Error('سازنده گروه نمی‌تواند از گروه خود خارج شود.');
      }
      if (rawChairEmail === userEmail) {
        throw new Error('رئیس گروه پیش از خروج باید توسط سازنده تغییر داده شود.');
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

      // Also remove self from any open minutes of this group where user is neither creator nor chairperson
      const openGroupMinutes = sharedFiles.filter(
        (m) =>
          m.groupId === groupId &&
          m.status === 'open' &&
          m.creatorEmail !== userEmail &&
          m.chairpersonEmail !== userEmail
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
          await updateDoc(minRef, {
            participantEmails: mParticipantEmails,
            participants: mParticipants,
            updatedAt: serverTimestamp(),
          });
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

    const candidateChairEmail = normalizeEmail(
      chairpersonEmail || existingShared?.chairpersonEmail || userEmail
    );
    const resolvedChairEmail =
      candidateChairEmail && candidateChairEmail.length >= 3 && isValidEmailFormat(candidateChairEmail)
        ? candidateChairEmail
        : userEmail;
    const resolvedChairName = toPersianDigits(
      chairpersonName ||
        cleanMinutes.chairperson ||
        existingShared?.chairpersonName ||
        (resolvedChairEmail === userEmail ? myName : resolvedChairEmail)
    ).slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);

    const creatorEmailForDoc = existingShared ? existingShared.creatorEmail : userEmail;
    const creatorNameForDoc = existingShared ? existingShared.creatorName : myName;

    const syncedMembers = sanitizeGroupMembersList(
      participants,
      [
        { email: creatorEmailForDoc, name: creatorNameForDoc },
        { email: resolvedChairEmail, name: resolvedChairName },
      ],
      BLUEPRINT_LIMITS.PARTICIPANTS_MAX
    );

    if (existingShared) {
      if (existingShared.status === 'closed') {
        throw new Error('این صورت‌جلسه توسط رئیس جلسه بسته شده و دیگر قابل ویرایش نیست.');
      }
      if (existingShared.creatorUid !== uid && existingShared.chairpersonEmail !== userEmail) {
        throw new Error('فقط دبیر (ایجادکننده) یا رئیس جلسه مجاز به ویرایش این صورت‌جلسه هستند.');
      }

      const fileId = existingShared.id;
      const docPath = `minutes/${fileId}`;
      const nextExportedAt = exported
        ? exportLabel.slice(0, BLUEPRINT_LIMITS.DATE_MAX)
        : (existingShared.lastExportedAt || '').slice(0, BLUEPRINT_LIMITS.DATE_MAX);

      const updateFields = {
        fileName: cleanFileName,
        title: cleanMinutes.title.slice(0, BLUEPRINT_LIMITS.TITLE_MAX),
        organizationName: cleanTemplate.organizationName.slice(0, BLUEPRINT_LIMITS.ORG_MAX),
        meetingDate: cleanMinutes.date.slice(0, BLUEPRINT_LIMITS.DATE_MAX),
        lastExportedAt: nextExportedAt,
        groupId: safeGroupId,
        groupName: safeGroupName,
        chairpersonEmail: resolvedChairEmail,
        chairpersonName: resolvedChairName,
        participantEmails: syncedMembers.memberEmails,
        participants: syncedMembers.members,
        minutesData: cleanMinutes,
        templateConfig: cleanTemplate,
      };

      const validationError = validateSharedMinutesPayload({
        id: fileId,
        ...updateFields,
        status: existingShared.status,
        creatorUid: existingShared.creatorUid,
        creatorEmail: creatorEmailForDoc,
        creatorName: creatorNameForDoc,
        createdAtLabel: existingShared.createdAtLabel,
      });
      if (validationError) {
        throw new Error(validationError);
      }

      try {
        // Clear prior approvals when shared minutes are updated so members must re-approve
        try {
          const approvalsSnap = await getDocs(
            query(
              collection(db, 'minutes', fileId, 'approvals'),
              where('participantEmails', 'array-contains', userEmail)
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
          console.warn('Could not clear prior approvals on update:', approvalErr);
        }

        await commitOfflineAwareWrite(
          updateDoc(doc(db, 'minutes', fileId), {
            ...updateFields,
            updatedAt: serverTimestamp(),
          }),
          OperationType.UPDATE,
          docPath
        );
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
        return fileId;
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, docPath);
      }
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
      if (shared.creatorUid !== user.uid && shared.chairpersonEmail !== userEmail) {
        throw new Error('فقط دبیر یا رئیس جلسه مجاز به تغییر نام صورت‌جلسه هستند.');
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
      if (shared.status === 'closed') {
        throw new Error('صورت‌جلسه بسته شده قابل حذف نیست.');
      }
      if (shared.creatorUid !== user.uid) {
        throw new Error('فقط ایجادکننده (دبیر) می‌تواند صورت‌جلسه باز را حذف کند.');
      }
      const docPath = `minutes/${fileId}`;
      try {
        await commitOfflineAwareWrite(
          deleteDoc(doc(db, 'minutes', fileId)),
          OperationType.DELETE,
          docPath
        );
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, docPath);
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
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, docPath);
    }
  };

  const closeSharedMinutes = async (minutesId: string): Promise<void> => {
    if (!user || !user.emailVerified || !userEmail || !isValidFirestoreId(minutesId)) {
      throw new Error('لطفاً ابتدا با حساب گوگل خود وارد شوید.');
    }
    const target = sharedFiles.find((f) => f.id === minutesId);
    if (!target) {
      throw new Error('صورت‌جلسه مورد نظر یافت نشد.');
    }
    if (target.status === 'closed') {
      throw new Error('این صورت‌جلسه قبلاً بسته شده است.');
    }
    if (target.chairpersonEmail !== userEmail) {
      throw new Error('بستن و قفل نهایی صورت‌جلسه فقط توسط رئیس جلسه امکان‌پذیر است.');
    }

    // Verify at least 2/3 of added participants have approved before allowing close
    let liveApprovalEmails: string[] = [];
    try {
      const approvalsSnap = await getDocs(
        query(
          collection(db, 'minutes', minutesId, 'approvals'),
          where('participantEmails', 'array-contains', userEmail)
        )
      );
      liveApprovalEmails = approvalsSnap.docs.map((d) => normalizeEmail(d.data().email));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, `minutes/${minutesId}/approvals`);
    }

    const quorum = computeApprovalQuorum(target.participantEmails, liveApprovalEmails);
    if (!quorum.canClose) {
      throw new Error(
        `برای بستن صورت‌جلسه، تایید حداقل دوسوم اعضا (${toPersianDigits(
          quorum.requiredApprovals
        )} از ${toPersianDigits(
          quorum.totalParticipants
        )} نفر) الزامی است. تاکنون ${toPersianDigits(
          quorum.approvedCount
        )} نفر تایید کرده‌اند (${toPersianDigits(quorum.remainingApprovals)} تایید دیگر لازم است).`
      );
    }

    const docPath = `minutes/${minutesId}`;
    const closedByName = toPersianDigits(
      user.displayName || target.chairpersonName || userEmail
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
    const target = sharedFiles.find((f) => f.id === minutesId);
    if (!target) {
      throw new Error('ابتدا صورت‌جلسه را ذخیره کنید.');
    }
    if (!target.participantEmails.includes(userEmail)) {
      throw new Error('شما در فهرست اعضای این صورت‌جلسه قرار ندارید.');
    }
    if (activeApprovals.some((a) => a.uid === user.uid || a.email === userEmail)) {
      return;
    }

    const uid = user.uid;
    const docPath = `minutes/${minutesId}/approvals/${uid}`;
    const participantMatch = target.participants.find((p) => p.email === userEmail);
    const approverName = toPersianDigits(
      participantMatch?.name || user.displayName || userEmail
    ).slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);

    try {
      await commitOfflineAwareWrite(
        setDoc(doc(db, 'minutes', minutesId, 'approvals', uid), {
          id: uid,
          minutesId,
          uid,
          email: userEmail,
          name: approverName,
          participantEmails: target.participantEmails,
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
        filesLoading,
        cloudTemplates,
        templatesLoading,
        groups,
        groupsLoading,
        activeCollabMinutesId,
        setActiveCollabMinutesId,
        activeComments,
        activeApprovals,
        collabLoading,
        saveMinutesFile,
        renameMinutesFile,
        deleteMinutesFile,
        closeSharedMinutes,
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
