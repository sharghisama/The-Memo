import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkCheck,
  Check,
  ChevronDown,
  FilePlus2,
  FileText,
  FolderKanban,
  LayoutTemplate,
  Link2,
  Loader2,
  Lock,
  LockOpen,
  LogIn,
  LogOut,
  Mail,
  Save,
  Share2,
  UserCheck,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { AnalysisWorkspace } from './components/AnalysisWorkspace';
import { ContentEditorPanel } from './components/ContentEditorPanel';
import {
  DocumentPreview,
  type DocumentCollaborationContext,
  type EditableSectionKey,
} from './components/DocumentPreview';
import { ExportPrintMenu } from './components/ExportPrintMenu';
import { GroupManagementPanel } from './components/GroupManagementPanel';
import { InviteAttendeeConfirmModal } from './components/InviteAttendeeConfirmModal';
import { LoadingSpinner } from './components/LoadingSpinner';
import {
  MeetingMembersPanel,
  type MinutesCollabSettings,
} from './components/MeetingMembersPanel';
import { SavedFilesPanel } from './components/SavedFilesPanel';
import { SavedTemplatesPanel } from './components/SavedTemplatesPanel';
import { ShareMinutesModal } from './components/ShareMinutesModal';
import { UnsavedChangesModal } from './components/UnsavedChangesModal';
import {
  DEFAULT_TEMPLATE_CONFIG,
  SAMPLE_MINUTES_DATA,
} from './data/presets';
import { type InvitePreviewInfo, useFirebase } from './firebase/FirebaseProvider';
import { formatFirebaseUserMessage } from './firebase/errors';
import {
  findLinkedAttendeeForEmail,
  getAttendanceStatusChangedEmails,
  isUserSecretaryOfFile,
  isValidFirestoreId,
  isValidInviteToken,
  normalizeEmail,
  sanitizeMinutesDataForFirestore,
  sanitizeTemplateConfigForFirestore,
} from './firebase/schemas';
import type {
  InviteRole,
  MeetingGroup,
  MeetingMinutesData,
  MinutesInvite,
  SavedMinutesFile,
  SavedTemplateProfile,
  TemplateConfig,
} from './types/minutes';
import { exportMinutesToDocx } from './utils/docxExporter';
import { exportMinutesToPdf } from './utils/pdfExporter';
import {
  buildAttendeeConfirmationEmailContent,
  buildClosedMinutesEmailContent,
  buildDirectInviteEmailContent,
  buildOpenedMinutesEmailContent,
} from './utils/gmailSender';
import {
  normalizeMeetingMinutesDigits,
  normalizeTemplateDigits,
  toPersianDigits,
} from './utils/persianNumbers';
import { buildDirectMinutesShareUrl } from './utils/shareUrl';

type WorkspaceTab = 'content' | 'members' | 'design' | 'files' | 'groups' | 'analysis' | 'saved';
type AuthStatus = 'checking' | 'signing-in' | 'authenticated' | 'unauthenticated';

interface PendingEmailNotice {
  type: 'opened' | 'closed' | 'attendee_confirm';
  title: string;
  recipients: string[];
  subject: string;
  htmlBody: string;
}

interface PendingNavigationAction {
  sectionLabel: string;
  customMessage?: string;
  forcePromptIfDirty?: boolean;
  action: () => void;
}

interface SavedDocumentState {
  minutes: MeetingMinutesData;
  template: TemplateConfig;
  collab: MinutesCollabSettings;
}

function cloneDocumentState(state: SavedDocumentState): SavedDocumentState {
  return JSON.parse(JSON.stringify(state)) as SavedDocumentState;
}

const STORAGE_KEYS = {
  data: 'sooratjalase_minutes_v3',
  config: 'sooratjalase_config_v3',
  profiles: 'sooratjalase_profiles_v1',
  activeFileId: 'sooratjalase_active_file_id_v1',
};

const EMPTY_MINUTES_DATA: MeetingMinutesData = {
  title: '',
  documentNumber: '',
  date: '',
  startTime: '',
  endTime: '',
  location: '',
  attachment: '',
  chairperson: '',
  secretary: '',
  attendees: [],
  agendaItems: [],
  summary: '',
  resolutions: [],
  decisions: [],
  nextMeeting: '',
  signatories: [],
};

const EMPTY_COLLAB: MinutesCollabSettings = {
  groupId: '',
  groupName: '',
  chairpersonEmail: '',
  chairpersonName: '',
  participants: [],
};

function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function normalizeConfig(cfg: TemplateConfig): TemplateConfig {
  const hasResolutions = cfg.sections.some((s) => s.id === 'resolutions');
  if (hasResolutions) return normalizeTemplateDigits(cfg);
  const nextSections = [...cfg.sections];
  const decisionsIdx = nextSections.findIndex((s) => s.id === 'decisions');
  const updatedDecisions = nextSections.map((s) =>
    s.id === 'decisions' ? { ...s, label: 'پیگیری اقدامات' } : s
  );
  if (decisionsIdx >= 0) {
    updatedDecisions.splice(decisionsIdx, 0, {
      id: 'resolutions',
      label: 'مصوبات',
      visible: true,
    });
  } else {
    updatedDecisions.push({ id: 'resolutions', label: 'مصوبات', visible: true });
  }
  return normalizeTemplateDigits({ ...cfg, sections: updatedDecisions });
}

function serializeDocumentSnapshot(
  data: MeetingMinutesData,
  config: TemplateConfig,
  collab: MinutesCollabSettings
): string {
  const cleanMinutes = sanitizeMinutesDataForFirestore(data);
  const cleanTemplate = sanitizeTemplateConfigForFirestore(normalizeConfig(config));
  const normalizedParticipants = Array.isArray(collab.participants)
    ? collab.participants
        .map((p) => ({
          email: normalizeEmail(p.email || ''),
          name: toPersianDigits((p.name || '').trim()),
        }))
        .filter((p) => p.email)
        .sort((a, b) => a.email.localeCompare(b.email))
    : [];

  return JSON.stringify({
    minutes: cleanMinutes,
    template: cleanTemplate,
    collab: {
      groupId: (collab.groupId || '').trim(),
      groupName: toPersianDigits((collab.groupName || '').trim()),
      chairpersonEmail: normalizeEmail(collab.chairpersonEmail || ''),
      chairpersonName: toPersianDigits((collab.chairpersonName || '').trim()),
      participants: normalizedParticipants,
    },
  });
}

export default function App() {
  const {
    user,
    userEmail,
    authReady,
    isSigningIn,
    authError,
    isOnline,
    hasPendingSync,
    clearAuthError,
    signInWithGoogle,
    logout,
    cloudFiles,
    archivedMinutesIds,
    filesLoading,
    cloudTemplates,
    groups,
    groupsLoading,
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
    setMinutesAllowLinkInvites,
    inviteMemberByEmail,
    updateParticipantRole,
    transferMinutesSecretary,
    acceptMinutesInvite,
    fetchSharedMinutesById,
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
    sendGmailNotification,
    saveCloudTemplate,
    deleteCloudTemplate,
  } = useFirebase();

  const [activeTab, setActiveTab] = useState<WorkspaceTab>(() => {
    if (typeof window === 'undefined') return 'content';
    try {
      const params = new URLSearchParams(window.location.search);
      const urlInvite = params.get('invite')?.trim() || '';
      const urlMinutes = params.get('minutes')?.trim() || '';
      const storedInvite = sessionStorage.getItem('sooratjalase_pending_invite')?.trim() || '';
      const storedMinutes = sessionStorage.getItem('sooratjalase_pending_minutes')?.trim() || '';
      if (
        (urlInvite && isValidInviteToken(urlInvite)) ||
        (urlMinutes && isValidFirestoreId(urlMinutes)) ||
        (storedInvite && isValidInviteToken(storedInvite)) ||
        (storedMinutes && isValidFirestoreId(storedMinutes))
      ) {
        return 'files';
      }
    } catch {
      // Ignore storage/URL issues
    }
    return 'content';
  });
  const [minutesData, setMinutesData] = useState<MeetingMinutesData>(() => {
    const stored = readStored(STORAGE_KEYS.data, SAMPLE_MINUTES_DATA);
    return normalizeMeetingMinutesDigits({
      ...SAMPLE_MINUTES_DATA,
      ...stored,
      resolutions: Array.isArray(stored.resolutions) ? stored.resolutions : [],
    });
  });
  const [templateConfig, setTemplateConfig] = useState<TemplateConfig>(() =>
    normalizeConfig(readStored(STORAGE_KEYS.config, DEFAULT_TEMPLATE_CONFIG))
  );
  const [localProfiles, setLocalProfiles] = useState<SavedTemplateProfile[]>(() => {
    const stored = readStored<SavedTemplateProfile[]>(STORAGE_KEYS.profiles, []);
    return Array.isArray(stored)
      ? stored.map((p) => ({
          ...p,
          name: toPersianDigits(p.name),
          createdAt: toPersianDigits(p.createdAt),
          config: normalizeConfig(p.config),
        }))
      : [];
  });
  const [activeFileId, setActiveFileId] = useState<string | null>(() =>
    readStored<string | null>(STORAGE_KEYS.activeFileId, null)
  );
  const [draftCollab, setDraftCollab] = useState<MinutesCollabSettings>(EMPTY_COLLAB);
  const [savedSnapshot, setSavedSnapshot] = useState<string>(() =>
    serializeDocumentSnapshot(minutesData, templateConfig, EMPTY_COLLAB)
  );
  const lastSavedDocumentRef = useRef<SavedDocumentState>(
    cloneDocumentState({
      minutes: minutesData,
      template: templateConfig,
      collab: EMPTY_COLLAB,
    })
  );
  const [dismissedPromptSnapshot, setDismissedPromptSnapshot] = useState<string | null>(null);
  const [pendingNavigation, setPendingNavigation] = useState<PendingNavigationAction | null>(null);
  const syncedActiveFileIdRef = useRef<string | null>(null);
  const latestMinutesRef = useRef<MeetingMinutesData>(minutesData);
  const latestTemplateRef = useRef<TemplateConfig>(templateConfig);
  const latestCollabRef = useRef<MinutesCollabSettings>(draftCollab);
  const latestSavedSnapshotRef = useRef<string>(savedSnapshot);
  latestMinutesRef.current = minutesData;
  latestTemplateRef.current = templateConfig;
  latestCollabRef.current = draftCollab;
  latestSavedSnapshotRef.current = savedSnapshot;
  const [zoom, setZoom] = useState<number>(0.88);
  const [panelWidth, setPanelWidth] = useState<number>(480);
  const [lockTooltipOpen, setLockTooltipOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [managementMenuOpen, setManagementMenuOpen] = useState(false);
  const lockTooltipRef = useRef<HTMLDivElement>(null);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const managementMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!lockTooltipOpen && !profileMenuOpen && !managementMenuOpen) return;
    const handleOutside = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (
        lockTooltipOpen &&
        lockTooltipRef.current &&
        target &&
        !lockTooltipRef.current.contains(target)
      ) {
        setLockTooltipOpen(false);
      }
      if (
        profileMenuOpen &&
        profileMenuRef.current &&
        target &&
        !profileMenuRef.current.contains(target)
      ) {
        setProfileMenuOpen(false);
      }
      if (
        managementMenuOpen &&
        managementMenuRef.current &&
        target &&
        !managementMenuRef.current.contains(target)
      ) {
        setManagementMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setLockTooltipOpen(false);
        setProfileMenuOpen(false);
        setManagementMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [lockTooltipOpen, profileMenuOpen, managementMenuOpen]);
  const [externalJumpRequest, setExternalJumpRequest] = useState<{
    section: EditableSectionKey;
    nonce: number;
  } | null>(null);
  const [analysisScopeRequest, setAnalysisScopeRequest] = useState<{
    groupId: string;
    nonce: number;
  } | null>(null);
  const [preferredGroupId, setPreferredGroupId] = useState<string | null>(null);
  const [filesTabNonce, setFilesTabNonce] = useState<number>(0);
  const [filesDefaultStatusFilter, setFilesDefaultStatusFilter] = useState<'all' | 'open' | 'closed'>('open');
  const [filesDefaultArchiveMode, setFilesDefaultArchiveMode] = useState<boolean>(false);
  const [isDesktopLayout, setIsDesktopLayout] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true
  );
  const livePreviewCanvasRef = useRef<HTMLElement | null>(null);
  const livePreviewScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const mql = window.matchMedia('(min-width: 1024px)');
    const handleChange = (e: MediaQueryListEvent) => {
      setIsDesktopLayout(e.matches);
    };
    setIsDesktopLayout(mql.matches);
    mql.addEventListener('change', handleChange);
    return () => mql.removeEventListener('change', handleChange);
  }, []);

  const handleMouseDownResizer = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = panelWidth;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMouseMove = (moveEvent: MouseEvent) => {
      const delta = startX - moveEvent.clientX;
      const maxWidth = Math.max(360, Math.min(820, window.innerWidth - 360));
      const newWidth = Math.max(300, Math.min(maxWidth, startWidth + delta));
      setPanelWidth(newWidth);
    };

    const onMouseUp = () => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('blur', onMouseUp);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('blur', onMouseUp);
  };
  const [isExporting, setIsExporting] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [isSavingCloud, setIsSavingCloud] = useState(false);
  const [justSavedCloud, setJustSavedCloud] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [pendingEmailNotice, setPendingEmailNotice] = useState<PendingEmailNotice | null>(null);
  const [emailSendStatus, setEmailSendStatus] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [emailSendError, setEmailSendError] = useState<string | null>(null);
  const [lastSentCount, setLastSentCount] = useState<number>(0);
  const [authStatus, setAuthStatus] = useState<AuthStatus>(() =>
    authReady ? (user ? 'authenticated' : 'unauthenticated') : 'checking'
  );
  const [authCheckSlow, setAuthCheckSlow] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [infoBanner, setInfoBanner] = useState<string | null>(null);
  const [pendingOpenFileId, setPendingOpenFileId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const params = new URLSearchParams(window.location.search);
      const urlMinutesId = params.get('minutes')?.trim() || '';
      if (urlMinutesId && isValidFirestoreId(urlMinutesId)) {
        sessionStorage.setItem('sooratjalase_pending_minutes', urlMinutesId);
        if (params.get('confirmAttendee') === '1') {
          sessionStorage.setItem('sooratjalase_pending_confirm_attendee', '1');
        }
        return urlMinutesId;
      }
      const storedId = sessionStorage.getItem('sooratjalase_pending_minutes')?.trim() || '';
      if (storedId && isValidFirestoreId(storedId)) {
        return storedId;
      }
    } catch {
      // Ignore storage access issues
    }
    return null;
  });
  const [pendingOpenTarget, setPendingOpenTarget] = useState<'invite-preview' | 'editor'>(
    'invite-preview'
  );
  const [joiningInvite, setJoiningInvite] = useState(false);
  const [pendingAttendeeInvitePreview, setPendingAttendeeInvitePreview] =
    useState<InvitePreviewInfo | null>(null);
  const [confirmingAttendeeInvite, setConfirmingAttendeeInvite] = useState(false);
  const [pendingInviteToken, setPendingInviteToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const urlToken = new URLSearchParams(window.location.search).get('invite')?.trim() || '';
      if (urlToken && isValidInviteToken(urlToken)) {
        sessionStorage.setItem('sooratjalase_pending_invite', urlToken);
        return urlToken;
      }
      const storedToken = sessionStorage.getItem('sooratjalase_pending_invite')?.trim() || '';
      if (storedToken && isValidInviteToken(storedToken)) {
        return storedToken;
      }
    } catch {
      // Ignore storage access issues
    }
    return null;
  });
  const processingInviteRef = useRef<string | null>(null);

  useEffect(() => {
    if (!authReady) {
      setAuthStatus('checking');
      return;
    }
    if (isSigningIn) {
      setAuthStatus('signing-in');
      return;
    }
    setAuthStatus(user ? 'authenticated' : 'unauthenticated');
  }, [authReady, isSigningIn, user]);

  useEffect(() => {
    if (authStatus !== 'checking') {
      setAuthCheckSlow(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setAuthCheckSlow(true);
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [authStatus]);

  const handleSignIn = async () => {
    if (authStatus !== 'unauthenticated') return;
    await signInWithGoogle();
  };

  const activeFile = useMemo(
    () => (activeFileId ? cloudFiles.find((f) => f.id === activeFileId) || null : null),
    [cloudFiles, activeFileId]
  );

  const activeIsShared = activeFile?.source === 'shared';
  const activeIsClosed = activeFile?.status === 'closed';
  const activeIsCreator = Boolean(
    !activeFile ||
      activeFile.source === 'personal' ||
      isUserSecretaryOfFile(activeFile, user?.uid || '', userEmail)
  );
  const activeIsEditor = Boolean(
    activeFile &&
      activeFile.source === 'shared' &&
      !activeIsCreator &&
      userEmail &&
      (activeFile.editorEmails || []).includes(userEmail)
  );
  const activeIsCommenter = Boolean(
    activeFile &&
      activeFile.source === 'shared' &&
      !activeIsCreator &&
      !activeIsEditor &&
      userEmail &&
      (activeFile.commenterEmails || []).includes(userEmail)
  );
  const activeCanComment = Boolean(
    activeIsCreator ||
      activeIsEditor ||
      activeIsCommenter ||
      !activeFile?.hasExplicitCommenterEmails
  );
  const activeCanEdit = !activeIsClosed && (!activeFile || activeIsCreator || activeIsEditor);
  const canSaveCurrentDocument = Boolean(user && (!activeFile || activeCanEdit));

  const currentSnapshot = useMemo(
    () => serializeDocumentSnapshot(minutesData, templateConfig, draftCollab),
    [minutesData, templateConfig, draftCollab]
  );
  const hasUnsavedChanges = canSaveCurrentDocument && currentSnapshot !== savedSnapshot;

  const markSnapshotClean = (
    data: MeetingMinutesData,
    config: TemplateConfig,
    collab: MinutesCollabSettings
  ) => {
    lastSavedDocumentRef.current = cloneDocumentState({
      minutes: data,
      template: config,
      collab,
    });
    setSavedSnapshot(serializeDocumentSnapshot(data, config, collab));
    setDismissedPromptSnapshot(null);
  };

  const revertToLastSavedState = () => {
    if (activeFile) {
      const savedMinutes = normalizeMeetingMinutesDigits(activeFile.minutesData);
      const savedTemplate = normalizeConfig(activeFile.templateConfig);
      const savedCollab: MinutesCollabSettings =
        activeFile.source === 'shared'
          ? {
              groupId: activeFile.groupId,
              groupName: activeFile.groupName,
              chairpersonEmail: activeFile.chairpersonEmail,
              chairpersonName: activeFile.chairpersonName,
              participants: activeFile.participants,
            }
          : {
              groupId: '',
              groupName: '',
              chairpersonEmail: '',
              chairpersonName: '',
              participants: userEmail
                ? [{ email: userEmail, name: toPersianDigits(user?.displayName || userEmail) }]
                : [],
            };
      latestMinutesRef.current = savedMinutes;
      latestTemplateRef.current = savedTemplate;
      latestCollabRef.current = savedCollab;
      setMinutesData(savedMinutes);
      setTemplateConfig(savedTemplate);
      setDraftCollab(savedCollab);
      markSnapshotClean(savedMinutes, savedTemplate, savedCollab);
      return;
    }

    const restored = cloneDocumentState(lastSavedDocumentRef.current);
    latestMinutesRef.current = restored.minutes;
    latestTemplateRef.current = restored.template;
    latestCollabRef.current = restored.collab;
    setMinutesData(restored.minutes);
    setTemplateConfig(restored.template);
    setDraftCollab(restored.collab);
    if (savedSnapshot === '') {
      setDismissedPromptSnapshot(
        serializeDocumentSnapshot(restored.minutes, restored.template, restored.collab)
      );
    } else {
      markSnapshotClean(restored.minutes, restored.template, restored.collab);
    }
  };

  const guardLeaveEditor = (
    action: () => void,
    options?: { forcePromptIfDirty?: boolean; customMessage?: string }
  ) => {
    const isProtectedSection =
      activeTab === 'content' || activeTab === 'members' || activeTab === 'saved';
    const shouldPrompt =
      hasUnsavedChanges &&
      (options?.forcePromptIfDirty
        ? true
        : isProtectedSection && currentSnapshot !== dismissedPromptSnapshot);

    if (!shouldPrompt) {
      action();
      return;
    }

    const sectionLabel =
      activeTab === 'members'
        ? 'اعضای جلسه'
        : activeTab === 'saved'
          ? 'قالب صورت‌جلسه'
          : 'محتوای صورت‌جلسه';
    setPendingNavigation({
      sectionLabel,
      customMessage: options?.customMessage,
      forcePromptIfDirty: options?.forcePromptIfDirty,
      action,
    });
  };

  const clearInviteFromUrlAndStorage = () => {
    try {
      sessionStorage.removeItem('sooratjalase_pending_invite');
    } catch {
      // Ignore
    }
    try {
      const cleanUrl = new URL(window.location.href);
      if (cleanUrl.searchParams.has('invite')) {
        cleanUrl.searchParams.delete('invite');
        window.history.replaceState({}, '', cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
      }
    } catch {
      // Ignore
    }
  };

  const finalizeAcceptInviteResult = (result: Awaited<ReturnType<typeof acceptMinutesInvite>>) => {
    clearInviteFromUrlAndStorage();
    setBannerError(null);
    clearAuthError();
    setPendingInviteToken(null);
    setPendingAttendeeInvitePreview(null);
    setPendingOpenTarget('invite-preview');
    setPendingOpenFileId(result.minutesId);

    const titleDisplay = toPersianDigits(result.minutesTitle || 'صورت‌جلسه');
    const roleLabel =
      result.role === 'editor'
        ? 'امکان ویرایش'
        : result.role === 'commenter'
          ? 'امکان ثبت نظر'
          : 'مشاهده‌گر';

    if (result.alreadySecretary) {
      setInfoBanner(`صورت‌جلسه «${titleDisplay}» باز شد (شما دبیر این صورت‌جلسه هستید).`);
    } else if (result.upgradedToEditor) {
      setInfoBanner(
        `دسترسی شما به «امکان ویرایش» برای صورت‌جلسه «${titleDisplay}» ارتقا یافت${
          result.joinedAsAttendee ? ' و حضور شما در فهرست حضار ثبت شد.' : '.'
        }`
      );
    } else if (result.upgradedToCommenter) {
      setInfoBanner(
        `دسترسی شما به «امکان ثبت نظر» برای صورت‌جلسه «${titleDisplay}» ارتقا یافت${
          result.joinedAsAttendee ? ' و حضور شما در فهرست حضار ثبت شد.' : '.'
        }`
      );
    } else if (result.alreadyMember) {
      setInfoBanner(
        result.joinedAsAttendee
          ? `صورت‌جلسه «${titleDisplay}» باز شد و حضور شما در فهرست حضار ثبت و تایید گردید.`
          : `صورت‌جلسه «${titleDisplay}» برای شما باز شد.`
      );
    } else if (result.joinedAsAttendee) {
      setInfoBanner(
        `با دسترسی «${roleLabel}» و نقش «حضار جلسه» به صورت‌جلسه «${titleDisplay}» پیوستید. می‌توانید نام و سمت خود را ویرایش کرده و صورت‌جلسه را تایید و امضا کنید.`
      );
    } else {
      setInfoBanner(
        `با دسترسی «${roleLabel}» به صورت‌جلسه «${titleDisplay}» پیوستید (بدون نقش حضار).`
      );
    }
  };

  const previewInviteRef = useRef(previewMinutesInvite);
  const acceptInviteRef = useRef(acceptMinutesInvite);
  previewInviteRef.current = previewMinutesInvite;
  acceptInviteRef.current = acceptMinutesInvite;

  // Process shareable invite link (?invite=<token>) once user is authenticated
  useEffect(() => {
    if (!authReady || !user || !pendingInviteToken) return;
    if (!user.emailVerified) {
      setBannerError(
        'برای پیوستن به صورت‌جلسه با لینک دعوت، ایمیل حساب گوگل شما باید تایید شده باشد.'
      );
      return;
    }
    if (pendingAttendeeInvitePreview?.token === pendingInviteToken) return;
    if (processingInviteRef.current === pendingInviteToken) return;

    const tokenToProcess = pendingInviteToken;
    processingInviteRef.current = tokenToProcess;
    setJoiningInvite(true);
    setBannerError(null);

    void (async () => {
      try {
        const preview = await previewInviteRef.current(tokenToProcess);
        if (preview.allowLinkInvites === false && !preview.alreadyMember) {
          clearInviteFromUrlAndStorage();
          setPendingInviteToken(null);
          setBannerError(
            'دعوت از طریق لینک برای این صورت‌جلسه توسط دبیر غیرفعال شده است. لطفاً درخواست دعوت مستقیم با ایمیل بدهید.'
          );
          return;
        }
        if (
          preview.isAttendee &&
          !preview.alreadySecretary &&
          !preview.alreadyConfirmedAttendee &&
          !preview.isClosed
        ) {
          setPendingAttendeeInvitePreview(preview);
          return;
        }
        const result = await acceptInviteRef.current(tokenToProcess, { acceptAsAttendee: false });
        finalizeAcceptInviteResult(result);
      } catch (err) {
        clearInviteFromUrlAndStorage();
        setPendingInviteToken(null);
        setBannerError(formatFirebaseUserMessage(err));
      } finally {
        setJoiningInvite(false);
        processingInviteRef.current = null;
      }
    })();
  }, [authReady, user, pendingInviteToken, pendingAttendeeInvitePreview]);

  const handleConfirmAttendeeInviteDecision = async (acceptAsAttendee: boolean) => {
    if (!pendingAttendeeInvitePreview) return;
    setConfirmingAttendeeInvite(true);
    setBannerError(null);
    try {
      const result = await acceptMinutesInvite(pendingAttendeeInvitePreview.token, {
        acceptAsAttendee,
      });
      finalizeAcceptInviteResult(result);
    } catch (err) {
      clearInviteFromUrlAndStorage();
      setPendingInviteToken(null);
      setPendingAttendeeInvitePreview(null);
      setBannerError(formatFirebaseUserMessage(err));
    } finally {
      setConfirmingAttendeeInvite(false);
    }
  };

  const handleCancelAttendeeInvite = () => {
    clearInviteFromUrlAndStorage();
    setPendingInviteToken(null);
    setPendingAttendeeInvitePreview(null);
  };

  // Auto-open a newly joined, duplicated, or deep-linked (?minutes=<id>) cloud minutes
  useEffect(() => {
    if (!pendingOpenFileId) return;
    const found = cloudFiles.find((f) => f.id === pendingOpenFileId);
    if (!found) return;

    const nextMinutes = normalizeMeetingMinutesDigits(found.minutesData);
    const nextTemplate = normalizeConfig(found.templateConfig);
    const nextCollab: MinutesCollabSettings = {
      groupId: found.groupId,
      groupName: found.groupName,
      chairpersonEmail: found.chairpersonEmail,
      chairpersonName: found.chairpersonName,
      participants: found.participants,
    };
    setMinutesData(nextMinutes);
    setTemplateConfig(nextTemplate);
    setActiveFileId(found.id);
    setDraftCollab(nextCollab);
    syncedActiveFileIdRef.current = found.id;
    markSnapshotClean(nextMinutes, nextTemplate, nextCollab);

    let wantsConfirm = false;
    try {
      sessionStorage.removeItem('sooratjalase_pending_minutes');
      if (sessionStorage.getItem('sooratjalase_pending_confirm_attendee') === '1') {
        wantsConfirm = true;
      }
      sessionStorage.removeItem('sooratjalase_pending_confirm_attendee');
      const cleanUrl = new URL(window.location.href);
      if (cleanUrl.searchParams.get('confirmAttendee') === '1') {
        wantsConfirm = true;
      }
      if (cleanUrl.searchParams.has('minutes') || cleanUrl.searchParams.has('confirmAttendee')) {
        cleanUrl.searchParams.delete('minutes');
        cleanUrl.searchParams.delete('confirmAttendee');
        window.history.replaceState({}, '', cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
      }
    } catch {
      // Ignore storage/URL errors
    }

    if (user?.uid) {
      try {
        localStorage.setItem(`sooratjalase_first_invite_routed_${user.uid}`, '1');
      } catch {
        // Ignore storage errors
      }
    }

    if (pendingOpenTarget === 'editor') {
      setActiveTab('content');
    } else {
      const isArchived = archivedMinutesIds.includes(found.id);
      const isClosed = found.status === 'closed';
      setFilesDefaultArchiveMode(isArchived);
      setFilesDefaultStatusFilter(isClosed ? 'all' : 'open');
      setFilesTabNonce((n) => n + 1);
      setActiveTab('files');

      const titleDisplay = toPersianDigits(found.title || found.fileName || 'صورت‌جلسه');
      if (wantsConfirm) {
        setInfoBanner(
          `صورت‌جلسه «${titleDisplay}» در نمایش زنده باز شد. لطفاً در کادر تایید حضور پایین نمایش زنده، حضور خود را تایید کنید.`
        );
      } else {
        setInfoBanner((prev) =>
          prev || `صورت‌جلسه «${titleDisplay}» در مدیریت صورت‌جلسات و نمایش زنده برای شما باز شد.`
        );
      }

      window.setTimeout(() => {
        if (!window.matchMedia('(min-width: 1024px)').matches) {
          scrollToLivePreviewFast();
        } else {
          livePreviewScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
        }
      }, 90);
    }

    setPendingOpenFileId(null);
  }, [pendingOpenFileId, pendingOpenTarget, cloudFiles, archivedMinutesIds, user?.uid]);

  const fetchSharedMinutesRef = useRef(fetchSharedMinutesById);
  fetchSharedMinutesRef.current = fetchSharedMinutesById;

  // Directly fetch a pending shared minutes (?minutes=<id> or freshly joined invite) if not yet in cloudFiles
  useEffect(() => {
    if (
      !authReady ||
      !user ||
      !user.emailVerified ||
      pendingInviteToken ||
      !pendingOpenFileId
    ) {
      return;
    }
    if (cloudFiles.some((f) => f.id === pendingOpenFileId)) return;

    let cancelled = false;
    const clearPendingMinutesState = () => {
      try {
        sessionStorage.removeItem('sooratjalase_pending_minutes');
        sessionStorage.removeItem('sooratjalase_pending_confirm_attendee');
        const cleanUrl = new URL(window.location.href);
        if (cleanUrl.searchParams.has('minutes') || cleanUrl.searchParams.has('confirmAttendee')) {
          cleanUrl.searchParams.delete('minutes');
          cleanUrl.searchParams.delete('confirmAttendee');
          window.history.replaceState({}, '', cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
        }
      } catch {
        // Ignore storage/URL errors
      }
      setPendingOpenFileId(null);
    };

    void (async () => {
      try {
        const fetched = await fetchSharedMinutesRef.current(pendingOpenFileId);
        if (cancelled) return;
        if (!fetched) {
          clearPendingMinutesState();
          setBannerError('صورت‌جلسه مورد نظر یافت نشد یا ممکن است حذف شده باشد.');
        }
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('permission-denied') || msg.includes('Missing or insufficient')) {
          clearPendingMinutesState();
          const signedInEmailNote = userEmail ? ` (حساب فعلی شما: ${userEmail})` : '';
          setBannerError(
            `شما با این حساب گوگل به این صورت‌جلسه دسترسی ندارید${signedInEmailNote}. در صورت دعوت مستقیم، با ایمیل دعوت‌شده وارد شوید یا از لینک دعوت دارای کد اختصاصی استفاده کنید.`
          );
        } else {
          // Transient network error: let real-time listener retry until fallback timeout
          console.warn('Direct fetch of pending minutes failed transiently:', err);
        }
      }
    })();

    const timer = window.setTimeout(() => {
      if (cancelled) return;
      clearPendingMinutesState();
      setBannerError(
        'بارگذاری صورت‌جلسه بیش از حد معمول طول کشید یا به آن دسترسی ندارید. لطفاً صفحه را بازنشانی کنید یا دوباره روی لینک دعوت بزنید.'
      );
    }, 10000);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [authReady, user, userEmail, pendingInviteToken, pendingOpenFileId, cloudFiles]);

  // First-entry auto-routing for users invited via email who open the app URL directly
  useEffect(() => {
    if (
      !authReady ||
      !user ||
      !user.emailVerified ||
      filesLoading ||
      pendingInviteToken ||
      pendingOpenFileId
    ) {
      return;
    }
    if (cloudFiles.length === 0) return;

    const routedKey = `sooratjalase_first_invite_routed_${user.uid}`;
    let alreadyRouted = false;
    try {
      alreadyRouted = localStorage.getItem(routedKey) === '1';
    } catch {
      alreadyRouted = true;
    }
    if (alreadyRouted) return;

    try {
      localStorage.setItem(routedKey, '1');
    } catch {
      // Ignore storage errors
    }

    const hasValidActiveFile = Boolean(
      activeFileId && cloudFiles.some((f) => f.id === activeFileId)
    );
    if (hasValidActiveFile) return;

    const invitedSharedFiles = cloudFiles.filter(
      (f) =>
        f.source === 'shared' &&
        !archivedMinutesIds.includes(f.id) &&
        !isUserSecretaryOfFile(f, user.uid, userEmail)
    );
    if (invitedSharedFiles.length === 0) return;

    const hasOwnCreatedFiles = cloudFiles.some(
      (f) => f.source === 'personal' || isUserSecretaryOfFile(f, user.uid, userEmail)
    );
    const newestFileIsInvited = invitedSharedFiles[0].id === cloudFiles[0].id;
    if (hasOwnCreatedFiles && !newestFileIsInvited) return;

    const targetFile = invitedSharedFiles[0];
    setPendingOpenTarget('invite-preview');
    setPendingOpenFileId(targetFile.id);
  }, [
    authReady,
    user,
    userEmail,
    filesLoading,
    pendingInviteToken,
    pendingOpenFileId,
    cloudFiles,
    activeFileId,
    archivedMinutesIds,
  ]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.data, JSON.stringify(minutesData));
    } catch {
      // Ignore storage quota errors
    }
  }, [minutesData]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.config, JSON.stringify(templateConfig));
    } catch {
      // Ignore storage quota errors
    }
  }, [templateConfig]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.profiles, JSON.stringify(localProfiles));
    } catch {
      // Ignore storage quota errors
    }
  }, [localProfiles]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.activeFileId, JSON.stringify(activeFileId));
    } catch {
      // Ignore storage quota errors
    }
  }, [activeFileId]);

  useEffect(() => {
    if (user && activeFileId && !filesLoading && !pendingOpenFileId) {
      const match = cloudFiles.find((f) => f.id === activeFileId);
      if (!match && cloudFiles.length > 0) {
        setActiveFileId(null);
      }
    }
  }, [user, cloudFiles, activeFileId, filesLoading, pendingOpenFileId]);

  // Keep real-time collaboration listeners synced with active shared minutes
  useEffect(() => {
    if (activeFile && activeFile.source === 'shared') {
      setActiveCollabMinutesId(activeFile.id);
      const nextCollab: MinutesCollabSettings = {
        groupId: activeFile.groupId,
        groupName: activeFile.groupName,
        chairpersonEmail: activeFile.chairpersonEmail,
        chairpersonName: activeFile.chairpersonName,
        participants: activeFile.participants,
      };

      const fileMinutes = normalizeMeetingMinutesDigits(activeFile.minutesData);
      const fileTemplate = normalizeConfig(activeFile.templateConfig);
      const isInitialHydration = syncedActiveFileIdRef.current !== activeFile.id;

      if (isInitialHydration) {
        syncedActiveFileIdRef.current = activeFile.id;
        setDraftCollab(nextCollab);
        markSnapshotClean(fileMinutes, fileTemplate, nextCollab);
      } else {
        const localMinutesKey = JSON.stringify(
          sanitizeMinutesDataForFirestore(latestMinutesRef.current)
        );
        const cloudMinutesKey = JSON.stringify(sanitizeMinutesDataForFirestore(fileMinutes));
        const localTemplateKey = JSON.stringify(
          sanitizeTemplateConfigForFirestore(normalizeConfig(latestTemplateRef.current))
        );
        const cloudTemplateKey = JSON.stringify(
          sanitizeTemplateConfigForFirestore(fileTemplate)
        );
        const currentLocalSnapshot = serializeDocumentSnapshot(
          latestMinutesRef.current,
          latestTemplateRef.current,
          latestCollabRef.current
        );
        const isLocallyClean = currentLocalSnapshot === latestSavedSnapshotRef.current;

        const localCollabKey = JSON.stringify({
          groupId: latestCollabRef.current.groupId || '',
          groupName: latestCollabRef.current.groupName || '',
          participants: latestCollabRef.current.participants || [],
        });
        const cloudCollabKey = JSON.stringify({
          groupId: nextCollab.groupId || '',
          groupName: nextCollab.groupName || '',
          participants: nextCollab.participants || [],
        });

        if (!canSaveCurrentDocument || isLocallyClean) {
          // Sync live Firestore updates (e.g. attendee confirmation, self-edit name/role, unlink, or direct email invite)
          setDraftCollab(nextCollab);
          setMinutesData(fileMinutes);
          setTemplateConfig(fileTemplate);
          markSnapshotClean(fileMinutes, fileTemplate, nextCollab);
        } else if (
          localMinutesKey === cloudMinutesKey &&
          localTemplateKey === cloudTemplateKey &&
          localCollabKey === cloudCollabKey
        ) {
          setDraftCollab(nextCollab);
          markSnapshotClean(latestMinutesRef.current, latestTemplateRef.current, nextCollab);
        }
      }
    } else if (activeFile && activeFile.source === 'personal') {
      setActiveCollabMinutesId(null);
      if (syncedActiveFileIdRef.current !== activeFile.id) {
        syncedActiveFileIdRef.current = activeFile.id;
        const fileMinutes = normalizeMeetingMinutesDigits(activeFile.minutesData);
        const fileTemplate = normalizeConfig(activeFile.templateConfig);
        const personalCollab: MinutesCollabSettings = {
          groupId: '',
          groupName: '',
          chairpersonEmail: '',
          chairpersonName: '',
          participants: userEmail
            ? [{ email: userEmail, name: toPersianDigits(user?.displayName || userEmail) }]
            : [],
        };
        setDraftCollab(personalCollab);
        markSnapshotClean(fileMinutes, fileTemplate, personalCollab);
      }
    } else {
      setActiveCollabMinutesId(null);
      syncedActiveFileIdRef.current = null;
    }
  }, [activeFile, setActiveCollabMinutesId]);

  const triggerDownloadBlob = (
    blob: Blob,
    titleText: string,
    extension: 'docx' | 'pdf' = 'docx'
  ) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeTitle = toPersianDigits(titleText || 'صورت-جلسه')
      .replace(/[\\/:*?"<>|]/g, '')
      .trim()
      .slice(0, 60);
    a.href = url;
    a.download = `${safeTitle || 'صورت-جلسه'}.${extension}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleExportWord = async () => {
    setIsExporting(true);
    setBannerError(null);
    try {
      const approvalsForDoc = activeIsShared ? activeApprovals : undefined;
      const blob = await exportMinutesToDocx(minutesData, templateConfig, approvalsForDoc);
      triggerDownloadBlob(blob, minutesData.title, 'docx');

      if (authReady && !isSigningIn && user && user.emailVerified && (!activeFile || activeCanEdit)) {
        try {
          const savedId = await saveMinutesFile({
            existingFileId: activeFileId,
            fileName: minutesData.title.trim() || activeFile?.fileName || 'صورت‌جلسه',
            minutesData,
            templateConfig,
            exported: true,
            groupId: draftCollab.groupId,
            groupName: draftCollab.groupName,
            chairpersonEmail: draftCollab.chairpersonEmail,
            chairpersonName: draftCollab.chairpersonName,
            participants: draftCollab.participants,
          });
          setActiveFileId(savedId);
          syncedActiveFileIdRef.current = savedId;
          markSnapshotClean(minutesData, templateConfig, draftCollab);
        } catch (cloudErr) {
          setBannerError(formatFirebaseUserMessage(cloudErr));
        }
      }
    } catch (err: unknown) {
      setBannerError(
        err instanceof Error ? err.message : 'خطا در تولید فایل Word. لطفاً دوباره تلاش کنید.'
      );
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportPdf = async () => {
    setIsExportingPdf(true);
    setBannerError(null);
    try {
      const approvalsForDoc = activeIsShared ? activeApprovals : undefined;
      const fileTitle = minutesData.title.trim() || activeFile?.fileName || 'صورت‌جلسه';
      const blob = await exportMinutesToPdf(
        minutesData,
        templateConfig,
        approvalsForDoc,
        fileTitle
      );
      triggerDownloadBlob(blob, fileTitle, 'pdf');

      if (authReady && !isSigningIn && user && user.emailVerified && (!activeFile || activeCanEdit)) {
        try {
          const savedId = await saveMinutesFile({
            existingFileId: activeFileId,
            fileName: fileTitle,
            minutesData,
            templateConfig,
            exported: true,
            groupId: draftCollab.groupId,
            groupName: draftCollab.groupName,
            chairpersonEmail: draftCollab.chairpersonEmail,
            chairpersonName: draftCollab.chairpersonName,
            participants: draftCollab.participants,
          });
          setActiveFileId(savedId);
          syncedActiveFileIdRef.current = savedId;
          markSnapshotClean(minutesData, templateConfig, draftCollab);
        } catch (cloudErr) {
          setBannerError(formatFirebaseUserMessage(cloudErr));
        }
      }
    } catch (err: unknown) {
      setBannerError(
        err instanceof Error ? err.message : 'خطا در تولید فایل PDF در سرور. لطفاً دوباره تلاش کنید.'
      );
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleSaveCurrentToCloud = async (
    customFileName?: string,
    forceNew = false,
    rethrow = false
  ): Promise<boolean> => {
    if (!authReady || isSigningIn) {
      const waitMsg = 'لطفاً تا تکمیل بررسی وضعیت احراز هویت صبر کنید.';
      setBannerError(waitMsg);
      if (rethrow) throw new Error(waitMsg);
      return false;
    }
    if (!user) {
      await handleSignIn();
      return false;
    }
    if (!forceNew && activeFile && !activeCanEdit) {
      const errMsg = activeIsClosed
        ? 'این صورت‌جلسه بسته شده و قابل ذخیره تغییرات نیست.'
        : 'فقط دبیر و ویرایشگران جلسه مجاز به ذخیره تغییرات هستند.';
      setBannerError(errMsg);
      if (rethrow) throw new Error(errMsg);
      return false;
    }

    setIsSavingCloud(true);
    setBannerError(null);
    try {
      const targetId = forceNew ? null : activeFileId;
      const existingMatch = targetId ? cloudFiles.find((f) => f.id === targetId) : null;
      const resolvedFileName =
        customFileName?.trim() ||
        minutesData.title.trim() ||
        existingMatch?.fileName ||
        'صورت‌جلسه جدید';

      const prevGroupId = (existingMatch?.groupId || '').trim();
      const nextGroupId = (draftCollab.groupId || '').trim();

      const savedId = await saveMinutesFile({
        existingFileId: targetId,
        fileName: resolvedFileName,
        minutesData,
        templateConfig,
        exported: false,
        groupId: draftCollab.groupId,
        groupName: draftCollab.groupName,
        chairpersonEmail: draftCollab.chairpersonEmail,
        chairpersonName: draftCollab.chairpersonName,
        participants: draftCollab.participants,
        forceShared: forceNew,
      });
      setActiveFileId(savedId);
      syncedActiveFileIdRef.current = savedId;
      markSnapshotClean(minutesData, templateConfig, draftCollab);
      setJustSavedCloud(true);
      setTimeout(() => setJustSavedCloud(false), 1800);

      if (nextGroupId && nextGroupId !== prevGroupId) {
        setInfoBanner(
          `گروه «${toPersianDigits(draftCollab.groupName || 'انتخاب‌شده')}» با موفقیت به این صورت‌جلسه اطلاق و ذخیره شد.`
        );
      } else if (!nextGroupId && prevGroupId) {
        setInfoBanner('اطلاق گروه از این صورت‌جلسه حذف و تغییرات ذخیره شد.');
      }

      // Offer explicit Gmail notification when opening/sharing minutes with new participants
      const otherParticipants = Array.from(
        new Set(
          draftCollab.participants
            .map((p) => normalizeEmail(p.email))
            .filter((em) => em && em !== userEmail)
        )
      );
      const existingOtherSet = new Set(
        (existingMatch?.source === 'shared' ? existingMatch.participantEmails : [])
          .map((em) => normalizeEmail(em))
          .filter(Boolean)
      );
      const isNewSharedDoc = !existingMatch || existingMatch.source !== 'shared' || forceNew;
      const recipientsToNotify = isNewSharedDoc
        ? otherParticipants
        : otherParticipants.filter((em) => !existingOtherSet.has(em));

      if (recipientsToNotify.length > 0) {
        const openUrl = buildDirectMinutesShareUrl(savedId);
        const { subject, htmlBody } = buildOpenedMinutesEmailContent({
          title: minutesData.title,
          fileName: resolvedFileName,
          meetingDate: minutesData.date,
          groupName: draftCollab.groupName,
          chairpersonName: minutesData.chairperson,
          creatorName: toPersianDigits(user.displayName || userEmail || 'دبیر جلسه'),
          agendaItems: minutesData.agendaItems || [],
          summary: minutesData.summary || '',
          openUrl,
        });
        setEmailSendStatus('idle');
        setEmailSendError(null);
        setPendingEmailNotice({
          type: 'opened',
          title: toPersianDigits(minutesData.title || resolvedFileName),
          recipients: recipientsToNotify,
          subject,
          htmlBody,
        });
      } else if (existingMatch?.source === 'shared') {
        // Detect members who were newly linked to an attendee row OR whose attendance status was changed by the Secretary
        const prevLinkedEmails = new Set(
          (existingMatch.minutesData.attendees || [])
            .map((a) => normalizeEmail(a.email || ''))
            .filter(Boolean)
        );
        const statusChangedEmailSet = new Set(
          getAttendanceStatusChangedEmails(
            existingMatch.minutesData.attendees,
            minutesData.attendees
          )
        );
        const newlyLinkedAttendees = (minutesData.attendees || []).filter((att) => {
          const em = normalizeEmail(att.email || '');
          return (
            Boolean(em) &&
            em !== userEmail &&
            ((att.attendanceConfirmed === false && !prevLinkedEmails.has(em)) ||
              statusChangedEmailSet.has(em))
          );
        });
        if (newlyLinkedAttendees.length > 0) {
          const firstAtt = newlyLinkedAttendees[0];
          const confirmUrl = buildDirectMinutesShareUrl(savedId, true);
          const statusLabel =
            firstAtt.status === 'absent' || (!firstAtt.status && firstAtt.present === false)
              ? 'غایب'
              : firstAtt.status === 'late'
                ? 'با تأخیر'
                : 'حاضر';
          const { subject, htmlBody } = buildAttendeeConfirmationEmailContent({
            title: minutesData.title,
            fileName: resolvedFileName,
            meetingDate: minutesData.date,
            secretaryName: toPersianDigits(user.displayName || userEmail || 'دبیر جلسه'),
            attendeeName:
              newlyLinkedAttendees.length === 1
                ? firstAtt.name || normalizeEmail(firstAtt.email || '')
                : 'عضو فهرست حضار جلسه',
            attendeeRole: newlyLinkedAttendees.length === 1 ? firstAtt.role || '' : '',
            attendanceStatusLabel: statusLabel,
            confirmUrl,
          });
          setEmailSendStatus('idle');
          setEmailSendError(null);
          setPendingEmailNotice({
            type: 'attendee_confirm',
            title: toPersianDigits(minutesData.title || resolvedFileName),
            recipients: newlyLinkedAttendees
              .map((a) => normalizeEmail(a.email || ''))
              .filter(Boolean),
            subject,
            htmlBody,
          });
        }
      }
      return true;
    } catch (err) {
      setBannerError(formatFirebaseUserMessage(err));
      if (rethrow) {
        throw err;
      }
      return false;
    } finally {
      setIsSavingCloud(false);
    }
  };

  const handlePrintDocument = () => {
    let nativePrintTriggered = false;
    const handleBeforePrint = () => {
      nativePrintTriggered = true;
    };
    window.addEventListener('beforeprint', handleBeforePrint, { once: true });
    try {
      window.focus();
      window.print();
    } catch {
      // Blocked by iframe sandbox
    }
    window.removeEventListener('beforeprint', handleBeforePrint);

    if (nativePrintTriggered) {
      return;
    }

    // Fallback when running inside a sandboxed preview iframe without allow-modals:
    // Open a centered popup window (not a tab) which escapes the sandbox and immediately invokes the native browser Print Dialog.
    const printEl = document.querySelector('.print-sheet');
    if (!printEl) return;

    const w = 920;
    const h = 740;
    const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - w) / 2));
    const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - h) / 2));

    const printWin = window.open(
      '',
      'sooratjalase_native_print',
      `popup=yes,width=${w},height=${h},left=${left},top=${top},menubar=no,toolbar=no,location=no,status=no,resizable=yes,scrollbars=yes`
    );
    if (!printWin) return;

    const headStyles = Array.from(
      document.querySelectorAll('head style, head link[rel="stylesheet"]')
    )
      .map((el) => el.outerHTML)
      .join('\n');

    const marginMap = { narrow: 14, normal: 18, wide: 24 } as const;
    const baseMargin = marginMap[templateConfig.margins] ?? 18;
    const hasBorder =
      templateConfig.pageBorder === 'single' || templateConfig.pageBorder === 'double';
    const outerMargin = hasBorder ? Math.max(10, baseMargin - 4) : baseMargin;
    const bottomMargin = hasBorder
      ? Math.max(18, outerMargin + 5)
      : Math.max(20, baseMargin + 4);
    const safeAccent = /^#[0-9a-fA-F]{3,8}$/.test(templateConfig.accentColor.trim())
      ? templateConfig.accentColor.trim()
      : '#1E3A8A';
    const pageBorderCss =
      templateConfig.pageBorder === 'double'
        ? `border: 4px double ${safeAccent};`
        : templateConfig.pageBorder === 'single'
          ? `border: 1.5px solid ${safeAccent};`
          : '';
    const footerEscaped = toPersianDigits(templateConfig.footerText.trim())
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/\r?\n/g, ' ');
    const footerPrefix = footerEscaped ? `${footerEscaped}   |   ` : '';
    const docTitle = toPersianDigits(minutesData.title || 'صورت‌جلسه');

    printWin.document.open();
    printWin.document.write(`<!doctype html>
<html lang="fa" dir="rtl">
  <head>
    <meta charset="UTF-8" />
    <title>${docTitle}</title>
    ${headStyles}
    <style>
      @page {
        size: ${templateConfig.pageSize};
        margin: ${outerMargin}mm ${outerMargin}mm ${bottomMargin}mm ${outerMargin}mm;
        ${hasBorder ? pageBorderCss : ''}
        @bottom-center {
          content: "${footerPrefix}صفحه " counter(page, persian) " از " counter(pages, persian);
          direction: rtl;
          font-family: "Vazirmatn", "Noto Sans Arabic", sans-serif;
          font-size: 9pt;
          color: #475569;
        }
      }
      html, body {
        margin: 0 !important;
        padding: 0 !important;
        background: #ffffff !important;
        color: #0f172a !important;
        direction: rtl;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }
      body {
        padding: 16px !important;
        display: flex;
        justify-content: center;
      }
      .no-print {
        display: none !important;
      }
      .print-only {
        display: block !important;
      }
      .print-sig-card {
        border-color: #e2e8f0 !important;
        background-color: #ffffff !important;
      }
      .print-page-frame {
        width: 100%;
        border-collapse: collapse;
        border-spacing: 0;
        table-layout: fixed;
      }
      .print-page-frame > thead {
        display: table-header-group;
      }
      .print-page-frame > tfoot {
        display: table-footer-group;
      }
      .print-page-frame > thead > tr > td.print-frame-top {
        height: 7mm;
        padding: 0;
        border: 0;
      }
      .print-page-frame > tfoot > tr > td.print-frame-bottom {
        height: 9mm;
        padding: 0;
        border: 0;
      }
      .print-page-frame > tbody > tr > td.print-frame-body {
        padding: 0 7mm;
        border: 0;
        vertical-align: top;
      }
      @media print {
        body {
          padding: 0 !important;
          display: block !important;
        }
        .print-sheet {
          width: 100% !important;
          min-height: 0 !important;
          padding: 0 !important;
          border: none !important;
          box-shadow: none !important;
          margin: 0 !important;
          transform: none !important;
          display: block !important;
        }
        .print-sheet-inner {
          border: none !important;
          padding: 0 !important;
          display: block !important;
        }
      }
    </style>
  </head>
  <body>
    ${
      hasBorder
        ? `<table class="print-page-frame">
      <thead><tr><td class="print-frame-top"></td></tr></thead>
      <tfoot><tr><td class="print-frame-bottom"></td></tr></tfoot>
      <tbody><tr><td class="print-frame-body">${printEl.outerHTML}</td></tr></tbody>
    </table>`
        : printEl.outerHTML
    }
    <script>
      (function() {
        var printed = false;
        function runPrint() {
          if (printed) return;
          printed = true;
          window.onafterprint = function() {
            window.close();
          };
          window.focus();
          window.print();
        }
        if (document.fonts && document.fonts.ready) {
          Promise.race([
            document.fonts.ready,
            new Promise(function(r) { setTimeout(r, 350); })
          ]).then(function() {
            setTimeout(runPrint, 60);
          });
        } else {
          window.onload = function() { setTimeout(runPrint, 100); };
          setTimeout(runPrint, 350);
        }
      })();
    </script>
  </body>
</html>`);
    printWin.document.close();
  };

  const scrollToLivePreviewFast = () => {
    if (typeof window === 'undefined') return;
    const targetEl = livePreviewCanvasRef.current;
    if (!targetEl) return;

    const prefersReducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const startY = window.scrollY;
    const targetY = Math.max(0, startY + targetEl.getBoundingClientRect().top - 8);
    const delta = targetY - startY;

    if (prefersReducedMotion || Math.abs(delta) < 12) {
      window.scrollTo({ top: targetY, behavior: 'auto' });
      return;
    }

    const durationMs = 200;
    const startTime = performance.now();
    const step = (now: number) => {
      const progress = Math.min(1, (now - startTime) / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      window.scrollTo(0, startY + delta * eased);
      if (progress < 1) {
        window.requestAnimationFrame(step);
      }
    };
    window.requestAnimationFrame(step);
  };

  const handlePreviewCloudFile = (file: SavedMinutesFile) => {
    const nextMinutes = normalizeMeetingMinutesDigits(file.minutesData);
    const nextTemplate = normalizeConfig(file.templateConfig);
    const nextCollab: MinutesCollabSettings = {
      groupId: file.groupId,
      groupName: file.groupName,
      chairpersonEmail: file.chairpersonEmail,
      chairpersonName: file.chairpersonName,
      participants: file.participants,
    };
    setMinutesData(nextMinutes);
    setTemplateConfig(nextTemplate);
    setActiveFileId(file.id);
    setDraftCollab(nextCollab);
    syncedActiveFileIdRef.current = file.id;
    markSnapshotClean(nextMinutes, nextTemplate, nextCollab);

    if (!isDesktopLayout) {
      window.requestAnimationFrame(() => {
        scrollToLivePreviewFast();
      });
    }
  };

  const handleOpenCloudFile = (file: SavedMinutesFile) => {
    const nextMinutes = normalizeMeetingMinutesDigits(file.minutesData);
    const nextTemplate = normalizeConfig(file.templateConfig);
    const nextCollab: MinutesCollabSettings = {
      groupId: file.groupId,
      groupName: file.groupName,
      chairpersonEmail: file.chairpersonEmail,
      chairpersonName: file.chairpersonName,
      participants: file.participants,
    };
    setMinutesData(nextMinutes);
    setTemplateConfig(nextTemplate);
    setActiveFileId(file.id);
    setDraftCollab(nextCollab);
    syncedActiveFileIdRef.current = file.id;
    markSnapshotClean(nextMinutes, nextTemplate, nextCollab);
    setActiveTab('content');
  };

  const handleDuplicateSavedFile = async (source: SavedMinutesFile) => {
    setBannerError(null);
    const newId = await duplicateMinutesFile(source);
    setPendingOpenTarget('editor');
    setPendingOpenFileId(newId);
    const baseName = toPersianDigits(source.fileName || source.title || 'صورت‌جلسه');
    setInfoBanner(
      `نسخه کپی «کپی ${baseName}» ایجاد شد و شما دبیر این صورت‌جلسه هستید.`
    );
  };

  const ensureActiveSharedMinutesId = async (): Promise<{
    minutesId: string;
    resolvedTitle: string;
  }> => {
    if (!user || !user.emailVerified) {
      throw new Error('برای اشتراک‌گذاری صورت‌جلسه، ابتدا با حساب گوگل وارد شوید.');
    }
    let targetMinutesId = activeFile?.source === 'shared' ? activeFile.id : null;
    const resolvedTitle =
      minutesData.title.trim() || activeFile?.fileName || activeFile?.title || 'صورت‌جلسه جدید';

    if (!targetMinutesId) {
      targetMinutesId = await saveMinutesFile({
        existingFileId: null,
        fileName: resolvedTitle,
        minutesData,
        templateConfig,
        exported: false,
        groupId: draftCollab.groupId,
        groupName: draftCollab.groupName,
        chairpersonEmail: draftCollab.chairpersonEmail,
        chairpersonName: draftCollab.chairpersonName,
        participants: draftCollab.participants,
        forceShared: true,
      });
      setActiveFileId(targetMinutesId);
      syncedActiveFileIdRef.current = targetMinutesId;
      markSnapshotClean(minutesData, templateConfig, draftCollab);
    }

    return { minutesId: targetMinutesId, resolvedTitle };
  };

  const handleCreateShareInvite = async (
    role: InviteRole,
    isAttendee: boolean
  ): Promise<MinutesInvite> => {
    const { minutesId, resolvedTitle } = await ensureActiveSharedMinutesId();
    return await createMinutesInvite(minutesId, role, resolvedTitle, isAttendee);
  };

  const handleToggleAllowLinkInvites = async (allow: boolean): Promise<void> => {
    const { minutesId } = await ensureActiveSharedMinutesId();
    await setMinutesAllowLinkInvites(minutesId, allow);
  };

  const handleInviteMemberByEmail = async (args: {
    email: string;
    name?: string;
    role: InviteRole;
    isAttendee: boolean;
    sendEmail: boolean;
  }): Promise<{ emailSent: boolean; emailNotice?: string }> => {
    const { minutesId, resolvedTitle } = await ensureActiveSharedMinutesId();
    await inviteMemberByEmail({
      minutesId,
      email: args.email,
      name: args.name,
      role: args.role,
      isAttendee: args.isAttendee,
    });

    if (!args.sendEmail) {
      return { emailSent: false };
    }

    const openUrl = buildDirectMinutesShareUrl(minutesId, args.isAttendee);

    const { subject, htmlBody } = buildDirectInviteEmailContent({
      title: minutesData.title,
      fileName: resolvedTitle,
      meetingDate: minutesData.date,
      groupName: draftCollab.groupName,
      secretaryName: toPersianDigits(user?.displayName || userEmail || 'دبیر جلسه'),
      role: args.role,
      isAttendee: args.isAttendee,
      attendeeAssignedName: args.name,
      openUrl,
    });

    try {
      await sendGmailNotification({
        toEmails: [normalizeEmail(args.email)],
        subject,
        htmlBody,
      });
      return { emailSent: true };
    } catch (mailErr) {
      return {
        emailSent: false,
        emailNotice: `عضو با ایمیل ${normalizeEmail(args.email)} به صورت‌جلسه اضافه شد اما ارسال خودکار ایمیل انجام نشد (${
          mailErr instanceof Error ? mailErr.message : 'خطای جیمیل'
        }). می‌توانید آدرس ورود زیر را مستقیماً برای ایشان ارسال کنید.`,
      };
    }
  };

  const handleSendAttendeeConfirmEmail = async (targetEmail: string, attendeeName: string) => {
    if (!activeFile || activeFile.source !== 'shared') {
      throw new Error('ابتدا صورت‌جلسه را ذخیره کنید.');
    }
    const normEmail = normalizeEmail(targetEmail);
    const attRow = (activeFile.minutesData.attendees || []).find(
      (a) => normalizeEmail(a.email || '') === normEmail
    );
    const statusLabel =
      attRow?.status === 'absent' || (attRow && !attRow.status && attRow.present === false)
        ? 'غایب'
        : attRow?.status === 'late'
          ? 'با تأخیر'
          : 'حاضر';
    const confirmUrl = buildDirectMinutesShareUrl(activeFile.id, true);
    const { subject, htmlBody } = buildAttendeeConfirmationEmailContent({
      title: activeFile.minutesData.title || activeFile.title,
      fileName: activeFile.fileName,
      meetingDate: activeFile.minutesData.date || activeFile.meetingDate,
      secretaryName: toPersianDigits(
        user?.displayName || activeFile.secretaryName || userEmail || 'دبیر جلسه'
      ),
      attendeeName: attendeeName || attRow?.name || normEmail,
      attendeeRole: attRow?.role || '',
      attendanceStatusLabel: statusLabel,
      confirmUrl,
    });
    await sendGmailNotification({
      toEmails: [normEmail],
      subject,
      htmlBody,
    });
  };

  const handleConfirmMyAttendance = async () => {
    if (!activeFile || activeFile.source !== 'shared') return;
    await confirmMyAttendanceLink(activeFile.id);
    setMinutesData((prev) => {
      const next = {
        ...prev,
        attendees: prev.attendees.map((att) =>
          normalizeEmail(att.email || '') === userEmail
            ? { ...att, attendanceConfirmed: true }
            : att
        ),
      };
      markSnapshotClean(next, templateConfig, draftCollab);
      return next;
    });
    setInfoBanner('حضور شما با موفقیت تایید شد و ارتباط ایمیل شما با فهرست حضار برقرار گردید.');
  };

  const handleUpdateMyAttendeeProfile = async (profile: { name: string; role: string }) => {
    if (!activeFile || activeFile.source !== 'shared') return;
    await updateMyAttendeeProfile(activeFile.id, profile);
    const cleanName = toPersianDigits(profile.name.trim());
    const cleanRole = toPersianDigits(profile.role.trim());
    setMinutesData((prev) => {
      const next = {
        ...prev,
        attendees: prev.attendees.map((att) =>
          normalizeEmail(att.email || '') === userEmail
            ? { ...att, name: cleanName, role: cleanRole }
            : att
        ),
        signatories: prev.signatories.map((sig) =>
          normalizeEmail(sig.email || '') === userEmail
            ? { ...sig, name: cleanName, role: cleanRole }
            : sig
        ),
      };
      markSnapshotClean(next, templateConfig, draftCollab);
      return next;
    });
    setInfoBanner('نام و سمت شما در فهرست حضار به‌روزرسانی شد.');
  };

  const handleUnlinkMyAttendance = async () => {
    if (!activeFile || activeFile.source !== 'shared') return;
    await unlinkMyAttendance(activeFile.id);
    setMinutesData((prev) => {
      const next = {
        ...prev,
        attendees: prev.attendees.map((att) =>
          normalizeEmail(att.email || '') === userEmail
            ? { ...att, email: '', attendanceConfirmed: false }
            : att
        ),
        signatories: prev.signatories.map((sig) =>
          normalizeEmail(sig.email || '') === userEmail ? { ...sig, email: '' } : sig
        ),
      };
      markSnapshotClean(next, templateConfig, draftCollab);
      return next;
    });
    setInfoBanner(
      'ارتباط ایمیل شما از فهرست حضار قطع شد و تاییدیه شما از این صورت‌جلسه حذف گردید.'
    );
  };

  // Clear stale "unlinked" top banner if the user's email becomes linked to an attendee row again
  const isCurrentUserLinkedInDraft = useMemo(
    () => Boolean(userEmail && findLinkedAttendeeForEmail(minutesData.attendees, userEmail)),
    [minutesData.attendees, userEmail]
  );
  useEffect(() => {
    if (isCurrentUserLinkedInDraft) {
      setInfoBanner((prev) => (prev && prev.includes('قطع شد') ? null : prev));
    }
  }, [isCurrentUserLinkedInDraft]);

  const handleTransferSecretary = async (targetEmail: string) => {
    if (!activeFile || activeFile.source !== 'shared') {
      throw new Error('ابتدا صورت‌جلسه را در حساب ذخیره کنید.');
    }
    const normalizedTarget = normalizeEmail(targetEmail);
    const targetInfo = (activeFile.participants || []).find(
      (p) => normalizeEmail(p.email) === normalizedTarget
    );
    const targetDisplay = toPersianDigits(targetInfo?.name || normalizedTarget);
    await transferMinutesSecretary(activeFile.id, normalizedTarget);
    setShareModalOpen(false);
    setInfoBanner(
      `نقش دبیر جلسه با موفقیت به «${targetDisplay}» منتقل شد. از این پس بستن صورت‌جلسه و مدیریت دسترسی‌ها در اختیار ایشان خواهد بود.`
    );
  };

  const executeStartNewDocument = () => {
    const nextCollab: MinutesCollabSettings = {
      groupId: '',
      groupName: '',
      chairpersonEmail: '',
      chairpersonName: '',
      participants: userEmail
        ? [{ email: userEmail, name: toPersianDigits(user?.displayName || userEmail) }]
        : [],
    };
    const nextTemplate = latestTemplateRef.current;
    setActiveFileId(null);
    syncedActiveFileIdRef.current = null;
    setMinutesData(EMPTY_MINUTES_DATA);
    setDraftCollab(nextCollab);
    markSnapshotClean(EMPTY_MINUTES_DATA, nextTemplate, nextCollab);
    setActiveTab('content');
  };

  const handleStartNewDocument = () => {
    guardLeaveEditor(executeStartNewDocument, {
      forcePromptIfDirty: true,
      customMessage:
        'تغییرات صورت‌جلسه فعلی هنوز ذخیره نشده‌اند. آیا می‌خواهید پیش از ایجاد صورت‌جلسه جدید، تغییرات را ذخیره کنید؟',
    });
  };

  const handleStartMinutesForGroup = (group: MeetingGroup) => {
    const myName = toPersianDigits(user?.displayName || userEmail || 'دبیر جلسه');
    const todayPersian = toPersianDigits(new Intl.DateTimeFormat('fa-IR').format(new Date()));

    const nextCollab: MinutesCollabSettings = {
      groupId: group.id,
      groupName: group.name,
      chairpersonEmail: '',
      chairpersonName: '',
      participants: group.members.map((m) => ({
        email: normalizeEmail(m.email),
        name: toPersianDigits(m.name || ''),
      })),
    };
    const nextTemplate = normalizeConfig(group.defaultTemplateConfig || DEFAULT_TEMPLATE_CONFIG);
    const nextMinutes = normalizeMeetingMinutesDigits({
      ...EMPTY_MINUTES_DATA,
      title: `صورت‌جلسه ${group.name}`,
      date: todayPersian,
      chairperson: '',
      secretary: myName,
      attendees: group.members.map((m, idx) => ({
        id: `att-${Date.now()}-${idx}`,
        name: toPersianDigits(m.name || m.email),
        role: normalizeEmail(m.email) === userEmail ? 'دبیر جلسه' : 'عضو گروه',
        email: normalizeEmail(m.email),
        status: 'present' as const,
        present: true,
      })),
      signatories: group.members.map((m, idx) => ({
        id: `sig-${Date.now()}-${idx}`,
        name: toPersianDigits(m.name || m.email),
        role: normalizeEmail(m.email) === userEmail ? 'دبیر جلسه' : 'عضو',
        email: normalizeEmail(m.email),
      })),
    });

    setActiveFileId(null);
    syncedActiveFileIdRef.current = null;
    setDraftCollab(nextCollab);
    setTemplateConfig(nextTemplate);
    setMinutesData(nextMinutes);
    lastSavedDocumentRef.current = cloneDocumentState({
      minutes: nextMinutes,
      template: nextTemplate,
      collab: nextCollab,
    });
    setSavedSnapshot('');
    setDismissedPromptSnapshot(null);
    setActiveTab('content');
  };

  const handleSaveProfile = async (name: string) => {
    if (user && user.emailVerified) {
      try {
        await saveCloudTemplate(name, templateConfig);
      } catch (err) {
        setBannerError(formatFirebaseUserMessage(err));
      }
      return;
    }
    const newProfile: SavedTemplateProfile = {
      id: `tpl-${Date.now()}`,
      name: toPersianDigits(name),
      createdAt: toPersianDigits(new Intl.DateTimeFormat('fa-IR').format(new Date())),
      config: normalizeTemplateDigits(templateConfig),
    };
    setLocalProfiles((prev) => [newProfile, ...prev]);
  };

  const handleDeleteProfile = async (id: string) => {
    if (user && user.emailVerified) {
      try {
        await deleteCloudTemplate(id);
      } catch (err) {
        setBannerError(formatFirebaseUserMessage(err));
      }
      return;
    }
    setLocalProfiles((prev) => prev.filter((p) => p.id !== id));
  };

  const collaborationContext: DocumentCollaborationContext | undefined =
    activeFile && activeFile.source === 'shared' && user
      ? {
          minutesId: activeFile.id,
          isSharedMinutes: true,
          status: activeFile.status,
          currentUserUid: user.uid,
          currentUserEmail: userEmail,
          currentUserName: toPersianDigits(user.displayName || userEmail || ''),
          isSecretary: activeIsCreator,
          isEditor: activeIsEditor,
          canComment: activeCanComment,
          secretaryEmail: activeFile.secretaryEmail,
          secretaryName: activeFile.secretaryName || activeFile.creatorName,
          creatorEmail: activeFile.creatorEmail,
          creatorName: activeFile.creatorName,
          createdAtLabel: activeFile.createdAtLabel,
          closedAtLabel: activeFile.closedAtLabel,
          closedByName: activeFile.closedByName,
          participants: activeFile.participants,
          participantEmails: activeFile.participantEmails,
          savedAttendees: activeFile.minutesData.attendees,
          savedSignatories: activeFile.minutesData.signatories,
          hasUnsavedAttendanceChanges:
            JSON.stringify(minutesData.attendees || []) !==
            JSON.stringify(activeFile.minutesData.attendees || []),
          comments: activeComments,
          approvals: activeApprovals,
          changeLogs: activeChangeLogs,
          isLoadingApprovals: collabLoading,
          onAddComment: (sectionKey, text) =>
            addSectionComment(activeFile.id, sectionKey, text),
          onDeleteComment: (commentId) => deleteSectionComment(activeFile.id, commentId),
          onApproveMinutes: async () => {
            await approveSharedMinutes(activeFile.id);
            setMinutesData((prev) => {
              const next = {
                ...prev,
                attendees: prev.attendees.map((att) =>
                  normalizeEmail(att.email || '') === userEmail
                    ? { ...att, attendanceConfirmed: true }
                    : att
                ),
              };
              markSnapshotClean(next, templateConfig, draftCollab);
              return next;
            });
            setInfoBanner('محتوای صورت‌جلسه و حضور شما در جلسه با موفقیت تایید و ثبت شد.');
          },
          onConfirmMyAttendance: handleConfirmMyAttendance,
          onUpdateMyAttendeeProfile: handleUpdateMyAttendeeProfile,
          onUnlinkMyAttendance: handleUnlinkMyAttendance,
          onCloseMinutes: async () => {
            await closeSharedMinutes(activeFile.id);
            const otherParticipants = Array.from(
              new Set(
                activeFile.participantEmails
                  .map((em) => normalizeEmail(em))
                  .filter((em) => em && em !== userEmail)
              )
            );
            const recipientsToNotify =
              otherParticipants.length > 0
                ? otherParticipants
                : activeFile.participantEmails.map((em) => normalizeEmail(em)).filter(Boolean);

            if (recipientsToNotify.length > 0) {
              const closedAtDisplay = toPersianDigits(
                new Intl.DateTimeFormat('fa-IR', {
                  year: 'numeric',
                  month: '2-digit',
                  day: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit',
                }).format(new Date())
              );
              const { subject, htmlBody } = buildClosedMinutesEmailContent({
                title: activeFile.minutesData.title || activeFile.title,
                fileName: activeFile.fileName,
                meetingDate: activeFile.minutesData.date || activeFile.meetingDate,
                closedAtLabel: closedAtDisplay,
                groupName: activeFile.groupName,
                closedByName: toPersianDigits(
                  user.displayName ||
                    activeFile.secretaryName ||
                    activeFile.creatorName ||
                    userEmail ||
                    'دبیر جلسه'
                ),
                resolutions: activeFile.minutesData.resolutions || [],
                decisions: activeFile.minutesData.decisions || [],
              });
              setEmailSendStatus('idle');
              setEmailSendError(null);
              setPendingEmailNotice({
                type: 'closed',
                title: toPersianDigits(activeFile.fileName || activeFile.title || 'صورت‌جلسه'),
                recipients: recipientsToNotify,
                subject,
                htmlBody,
              });
            }
          },
        }
      : undefined;

  const handleConfirmSendPendingEmail = async () => {
    if (!pendingEmailNotice) return;
    setEmailSendStatus('sending');
    setEmailSendError(null);
    try {
      await sendGmailNotification({
        toEmails: pendingEmailNotice.recipients,
        subject: pendingEmailNotice.subject,
        htmlBody: pendingEmailNotice.htmlBody,
      });
      setLastSentCount(pendingEmailNotice.recipients.length);
      setPendingEmailNotice(null);
      setEmailSendStatus('sent');
    } catch (err) {
      setEmailSendStatus('idle');
      setEmailSendError(err instanceof Error ? err.message : 'خطا در ارسال ایمیل از طریق Gmail');
    }
  };

  const activeProfiles = user ? cloudTemplates : localProfiles;
  const combinedError = bannerError || authError;
  const openFilesCount = cloudFiles.filter((f) => f.status !== 'closed').length;
  const isFullWorkspaceTab = activeTab === 'groups' || activeTab === 'analysis';

  const handlePreviewEditSection = (section: EditableSectionKey) => {
    const targetTab: WorkspaceTab =
      section === 'attendees' || section === 'signatories' ? 'members' : 'content';
    const navigateToSection = () => {
      setActiveTab(targetTab);
      setExternalJumpRequest({ section, nonce: Date.now() });
    };
    if (targetTab !== activeTab) {
      guardLeaveEditor(navigateToSection);
    } else {
      navigateToSection();
    }
  };

  const renderSaveToolbarButton = () => {
    if (!canSaveCurrentDocument) return null;
    const isDisabled = isSavingCloud || justSavedCloud || !hasUnsavedChanges;
    return (
      <button
        type="button"
        disabled={isDisabled}
        title={
          isSavingCloud
            ? 'در حال ذخیره...'
            : justSavedCloud
              ? 'ذخیره شد'
              : hasUnsavedChanges
                ? 'ذخیره تغییرات صورت‌جلسه'
                : 'تغییری برای ذخیره وجود ندارد'
        }
        onClick={() => void handleSaveCurrentToCloud()}
        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
          justSavedCloud
            ? 'bg-emerald-700 text-white ring-2 ring-emerald-300/80 cursor-default'
            : isSavingCloud
              ? 'bg-emerald-600/80 text-white cursor-wait'
              : hasUnsavedChanges
                ? 'bg-emerald-600 text-white hover:bg-emerald-700 shadow-xs cursor-pointer'
                : 'border border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
        }`}
      >
        {isSavingCloud ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : justSavedCloud ? (
          <Check className="w-3.5 h-3.5" />
        ) : (
          <Save className="w-3.5 h-3.5" />
        )}
        {justSavedCloud ? 'ذخیره شد' : 'ذخیره'}
      </button>
    );
  };

  const railTabs: {
    key: WorkspaceTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    { key: 'content', label: 'محتوای صورت‌جلسه', icon: FileText },
    { key: 'members', label: 'اعضای جلسه', icon: UserCheck },
    { key: 'saved', label: 'قالب‌های من', icon: BookmarkCheck },
  ];

  const isManagementTabActive = activeTab === 'files' || activeTab === 'groups';

  const handleSelectManagementTab = (target: 'files' | 'groups') => {
    setManagementMenuOpen(false);
    if (target === activeTab) return;
    guardLeaveEditor(() => {
      setAnalysisScopeRequest(null);
      setExternalJumpRequest(null);
      if (target === 'files') {
        setFilesDefaultStatusFilter('open');
        setFilesDefaultArchiveMode(false);
        setFilesTabNonce((n) => n + 1);
      }
      setActiveTab(target);
    });
  };

  if (authStatus === 'checking') {
    return (
      <div
        dir="rtl"
        className="min-h-screen bg-slate-100 text-slate-900 flex items-center justify-center p-6 font-vazirmatn"
      >
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-8 shadow-sm space-y-5 text-center">
          <div className="space-y-1">
            <h1 className="text-lg font-extrabold tracking-tight text-slate-900">صورت‌جلسه‌ساز</h1>
            <p className="text-xs text-slate-500">سامانه تدوین، مدیریت و تحلیل صورت‌جلسات</p>
          </div>

          <LoadingSpinner
            size="lg"
            label="در حال بررسی وضعیت احراز هویت..."
            description="لطفاً چند لحظه صبر کنید تا نشست حساب گوگل شما بررسی و بارگذاری شود."
            className="py-2"
          />

          {authCheckSlow && (
            <div className="pt-3 border-t border-slate-200 space-y-2">
              <p className="text-[11px] text-amber-700 leading-relaxed">
                بررسی وضعیت ورود بیش از حد معمول زمان برد. در صورت کندی اینترنت می‌توانید صفحه را مجدداً بارگذاری کنید.
              </p>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
              >
                بارگذاری مجدد صفحه
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div dir="rtl" className="min-h-screen lg:h-screen lg:overflow-hidden flex flex-col bg-slate-100 text-slate-900">
      {/* Three-Zone Top Bar */}
      <header className="no-print relative z-30 h-16 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-4 shrink-0">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            if (activeTab !== 'content') {
              guardLeaveEditor(() => setActiveTab('content'));
            }
          }}
          className="text-base lg:text-lg font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          صورت‌جلسه‌ساز
        </a>

        {/* Quiet Active Document Status */}
        <div className="hidden md:flex items-center gap-2 text-xs text-slate-600 min-w-0 tabular-nums">
          {activeFile ? (
            <>
              <span className="font-bold text-slate-800 truncate max-w-[240px]">
                {toPersianDigits(minutesData.title.trim() || activeFile.fileName)}
              </span>
              <div
                ref={lockTooltipRef}
                className="relative inline-flex items-center shrink-0"
                onMouseEnter={() => setLockTooltipOpen(true)}
                onMouseLeave={() => setLockTooltipOpen(false)}
              >
                <button
                  type="button"
                  onClick={() => setLockTooltipOpen((prev) => !prev)}
                  aria-label={
                    activeIsClosed
                      ? 'بسته (غیر قابل ویرایش)'
                      : 'باز (قابل ویرایش)'
                  }
                  className={`inline-flex items-center justify-center rounded-md p-1 transition-colors ${
                    activeIsClosed
                      ? 'text-slate-600 hover:bg-slate-100'
                      : 'text-emerald-600 hover:bg-emerald-50'
                  }`}
                >
                  {activeIsClosed ? (
                    <Lock className="w-3.5 h-3.5" />
                  ) : (
                    <LockOpen className="w-3.5 h-3.5" />
                  )}
                </button>
                {lockTooltipOpen && (
                  <div
                    role="tooltip"
                    className="absolute top-full right-1/2 translate-x-1/2 mt-1.5 z-50 whitespace-nowrap rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white shadow-lg pointer-events-none"
                  >
                    {activeIsClosed
                      ? 'بسته (غیر قابل ویرایش)'
                      : 'باز (قابل ویرایش)'}
                  </div>
                )}
              </div>
            </>
          ) : (
            <span className="text-slate-500 whitespace-nowrap">
              {user && openFilesCount > 0
                ? `${toPersianDigits(openFilesCount)} صورت‌جلسه باز در حساب شما`
                : 'پیش‌نویس صورت‌جلسه جدید'}
            </span>
          )}
          {!isOnline ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-amber-700 font-semibold whitespace-nowrap">
                آفلاین (ذخیره موقت تا اتصال مجدد)
              </span>
            </>
          ) : hasPendingSync ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-blue-700 font-semibold whitespace-nowrap">
                در حال همگام‌سازی...
              </span>
            </>
          ) : null}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleStartNewDocument}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <FilePlus2 className="w-3.5 h-3.5" />
            جدید
          </button>

          <button
            type="button"
            onClick={() => setShareModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50/80 px-3 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100 transition-colors whitespace-nowrap shrink-0"
          >
            <Share2 className="w-3.5 h-3.5" />
            اشتراک‌گذاری
          </button>

          {authStatus === 'authenticated' && user ? (
            <div
              ref={profileMenuRef}
              className="relative flex items-center border-r border-slate-200 pr-2.5 mr-0.5 shrink-0"
            >
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={profileMenuOpen}
                onClick={() => setProfileMenuOpen((prev) => !prev)}
                className="inline-flex items-center gap-2 rounded-full p-0.5 pl-1.5 hover:bg-slate-100 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
              >
                {user.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={toPersianDigits(user.displayName || 'کاربر')}
                    referrerPolicy="no-referrer"
                    className="h-7 w-7 rounded-full border border-slate-200 object-cover shrink-0"
                  />
                ) : (
                  <div className="h-7 w-7 rounded-full bg-blue-700 text-white text-xs font-bold flex items-center justify-center shrink-0">
                    {(user.displayName || user.email || 'ک').slice(0, 1)}
                  </div>
                )}
                <span className="hidden xl:inline text-xs font-medium text-slate-700 max-w-[110px] truncate whitespace-nowrap">
                  {toPersianDigits(user.displayName || user.email || 'حساب من')}
                </span>
              </button>

              {profileMenuOpen && (
                <div
                  role="menu"
                  className="absolute top-full left-0 mt-2 w-56 rounded-xl border border-slate-200 bg-white p-2 shadow-lg z-50"
                >
                  <div className="px-2.5 py-2 border-b border-slate-100 space-y-0.5">
                    {user.displayName && (
                      <div className="text-xs font-bold text-slate-900 truncate">
                        {toPersianDigits(user.displayName)}
                      </div>
                    )}
                    {user.email && (
                      <div
                        dir="ltr"
                        className="text-[11px] text-slate-500 truncate text-right"
                      >
                        {user.email}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      void logout();
                    }}
                    className="mt-1.5 w-full inline-flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 transition-colors"
                  >
                    <LogOut className="w-3.5 h-3.5 shrink-0" />
                    خروج از حساب کاربری
                  </button>
                </div>
              )}
            </div>
          ) : authStatus === 'signing-in' ? (
            <button
              type="button"
              disabled
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs font-semibold text-blue-800 opacity-80 cursor-wait whitespace-nowrap shrink-0"
            >
              <LoadingSpinner size="sm" inline label="در حال ورود..." />
            </button>
          ) : (
            <button
              type="button"
              disabled={authStatus !== 'unauthenticated'}
              onClick={() => void handleSignIn()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100/80 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
            >
              <LogIn className="w-3.5 h-3.5" />
              ورود با گوگل
            </button>
          )}
        </div>
      </header>

      {pendingInviteToken && !user && (
        <div className="no-print bg-blue-50 border-b border-blue-200 px-4 lg:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-blue-950">
          <div className="flex items-center gap-2">
            <Link2 className="w-4 h-4 text-blue-700 shrink-0" />
            <span>
              شما از طریق لینک اشتراک‌گذاری به یک صورت‌جلسه دعوت شده‌اید. برای پیوستن، ابتدا با حساب گوگل وارد شوید.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={authStatus !== 'unauthenticated'}
              onClick={() => void handleSignIn()}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
            >
              <LogIn className="w-3.5 h-3.5" />
              ورود با گوگل و پیوستن
            </button>
            <button
              type="button"
              onClick={() => {
                setPendingInviteToken(null);
                try {
                  sessionStorage.removeItem('sooratjalase_pending_invite');
                  const cleanUrl = new URL(window.location.href);
                  cleanUrl.searchParams.delete('invite');
                  window.history.replaceState(
                    {},
                    '',
                    cleanUrl.pathname + cleanUrl.search + cleanUrl.hash
                  );
                } catch {
                  // Ignore
                }
              }}
              className="text-slate-500 hover:text-slate-800 p-1"
              aria-label="بستن اعلان دعوت"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {pendingOpenFileId && !pendingInviteToken && !user && (
        <div className="no-print bg-blue-50 border-b border-blue-200 px-4 lg:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-blue-950">
          <div className="flex items-center gap-2">
            <Mail className="w-4 h-4 text-blue-700 shrink-0" />
            <span>
              شما از طریق ایمیل به یک صورت‌جلسه دعوت شده‌اید. برای مشاهده مستقیم صورت‌جلسه، ابتدا با حساب گوگل وارد شوید.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={authStatus !== 'unauthenticated'}
              onClick={() => void handleSignIn()}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
            >
              <LogIn className="w-3.5 h-3.5" />
              ورود با گوگل و مشاهده صورت‌جلسه
            </button>
            <button
              type="button"
              onClick={() => {
                setPendingOpenFileId(null);
                try {
                  sessionStorage.removeItem('sooratjalase_pending_minutes');
                  sessionStorage.removeItem('sooratjalase_pending_confirm_attendee');
                  const cleanUrl = new URL(window.location.href);
                  cleanUrl.searchParams.delete('minutes');
                  cleanUrl.searchParams.delete('confirmAttendee');
                  window.history.replaceState(
                    {},
                    '',
                    cleanUrl.pathname + cleanUrl.search + cleanUrl.hash
                  );
                } catch {
                  // Ignore
                }
              }}
              className="text-slate-500 hover:text-slate-800 p-1"
              aria-label="بستن اعلان دعوت ایمیلی"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {joiningInvite && (
        <div className="no-print bg-blue-50 border-b border-blue-200 px-6 py-2 text-xs text-blue-900 flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-700 shrink-0" />
          <span>در حال تایید لینک اشتراک‌گذاری و افزودن شما به صورت‌جلسه...</span>
        </div>
      )}

      {infoBanner && (
        <div className="no-print bg-emerald-50 border-b border-emerald-200 px-6 py-2 text-xs text-emerald-900 flex items-center justify-between gap-4">
          <span>{toPersianDigits(infoBanner)}</span>
          <button
            type="button"
            onClick={() => setInfoBanner(null)}
            className="font-semibold hover:underline shrink-0"
          >
            بستن
          </button>
        </div>
      )}

      {combinedError && (
        <div className="no-print bg-red-50 border-b border-red-200 px-6 py-2 text-xs text-red-800 flex items-center justify-between gap-4">
          <span>{toPersianDigits(combinedError)}</span>
          <button
            type="button"
            onClick={() => {
              setBannerError(null);
              clearAuthError();
            }}
            className="font-semibold hover:underline shrink-0"
          >
            بستن
          </button>
        </div>
      )}

      {/* Explicit Gmail Send Confirmation Banner (Open / Close Meeting Minutes) */}
      {pendingEmailNotice && (
        <div className="no-print bg-blue-50/90 border-b border-blue-200 px-4 lg:px-6 py-3">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <Mail className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
                <div className="text-xs font-bold text-slate-900">
                  {pendingEmailNotice.type === 'opened'
                    ? `ارسال ایمیل دعوت و اطلاع‌رسانی صورت‌جلسه باز «${pendingEmailNotice.title}»`
                    : pendingEmailNotice.type === 'attendee_confirm'
                      ? `ارسال ایمیل درخواست تایید حضور در فهرست حضار برای «${pendingEmailNotice.title}»`
                      : `ارسال ایمیل بسته شدن نهایی صورت‌جلسه «${pendingEmailNotice.title}»`}
                </div>
                <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span>
                    گیرندگان ({toPersianDigits(pendingEmailNotice.recipients.length)} نفر):
                  </span>
                  <span dir="ltr" className="font-mono text-slate-800">
                    {pendingEmailNotice.recipients.join(', ')}
                  </span>
                </div>
                {emailSendError && (
                  <div className="text-[11px] font-medium text-red-700">
                    {toPersianDigits(emailSendError)}
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={emailSendStatus === 'sending'}
                onClick={() => void handleConfirmSendPendingEmail()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap"
              >
                {emailSendStatus === 'sending' ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    در حال ارسال از Gmail...
                  </>
                ) : (
                  <>
                    <Mail className="w-3.5 h-3.5" />
                    {hasGmailToken
                      ? 'تایید و ارسال ایمیل (Gmail)'
                      : 'اتصال به Gmail و ارسال ایمیل'}
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={emailSendStatus === 'sending'}
                onClick={() => {
                  setPendingEmailNotice(null);
                  setEmailSendError(null);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <X className="w-3.5 h-3.5" />
                انصراف
              </button>
            </div>
          </div>
        </div>
      )}

      {!pendingEmailNotice && emailSendStatus === 'sent' && (
        <div className="no-print bg-emerald-50 border-b border-emerald-200 px-6 py-2 text-xs text-emerald-900 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>
              ایمیل اطلاع‌رسانی با موفقیت از حساب Gmail شما برای{' '}
              {toPersianDigits(lastSentCount)} عضو ارسال شد.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setEmailSendStatus('idle')}
            className="font-semibold hover:underline shrink-0"
          >
            بستن
          </button>
        </div>
      )}

      {/* Top Horizontal Navigation Bar */}
      <nav
        aria-label="نوار ناوبری بخش‌ها"
        className="no-print relative z-20 bg-slate-50 border-b border-slate-200 px-4 py-2 flex items-center justify-between gap-2 shrink-0"
      >
        <div className="flex items-center gap-1.5 overflow-x-auto min-w-0">
          {railTabs.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  if (item.key === activeTab) return;
                  guardLeaveEditor(() => {
                    setAnalysisScopeRequest(null);
                    setExternalJumpRequest(null);
                    setActiveTab(item.key);
                  });
                }}
                className={`flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-blue-50 text-blue-800 font-bold border border-blue-200'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950 border border-transparent'
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${active ? 'text-blue-700' : 'text-slate-500'}`}
                />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Leftmost Outline Management Menu Button */}
        <div ref={managementMenuRef} className="relative shrink-0">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={managementMenuOpen}
            onClick={() => setManagementMenuOpen((prev) => !prev)}
            className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs transition-colors whitespace-nowrap ${
              isManagementTabActive || managementMenuOpen
                ? 'bg-blue-700 border-blue-700 text-white font-bold shadow-xs hover:bg-blue-800'
                : 'bg-transparent border-slate-400 text-slate-800 font-semibold hover:border-blue-600 hover:text-blue-700'
            }`}
          >
            <FolderKanban
              className={`w-4 h-4 shrink-0 ${
                isManagementTabActive || managementMenuOpen
                  ? 'text-white'
                  : 'text-slate-600'
              }`}
            />
            <span>مدیریت</span>
            {user && openFilesCount > 0 && (
              <span
                title={`${toPersianDigits(openFilesCount)} صورت‌جلسه باز`}
                className={`inline-flex items-center justify-center min-w-[18px] h-[18px] px-1.5 rounded-full text-white text-[10px] font-bold leading-none tabular-nums ${
                  isManagementTabActive || managementMenuOpen
                    ? 'bg-red-500 ring-1 ring-white/40'
                    : 'bg-red-600'
                }`}
              >
                {toPersianDigits(openFilesCount)}
              </span>
            )}
            <ChevronDown
              className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                managementMenuOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {managementMenuOpen && (
            <div
              role="menu"
              className="absolute top-full left-0 mt-1.5 w-52 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg z-50 space-y-1"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => handleSelectManagementTab('files')}
                className={`w-full flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs transition-colors ${
                  activeTab === 'files'
                    ? 'bg-blue-50 text-blue-800 font-bold'
                    : 'text-slate-700 font-medium hover:bg-slate-100 hover:text-slate-950'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <FolderKanban
                    className={`w-4 h-4 shrink-0 ${
                      activeTab === 'files' ? 'text-blue-700' : 'text-slate-500'
                    }`}
                  />
                  <span>صورت‌جلسات</span>
                </span>
                {user && openFilesCount > 0 && (
                  <span
                    title={`${toPersianDigits(openFilesCount)} صورت‌جلسه باز`}
                    className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1.5 rounded-full bg-red-600 text-white text-[10px] font-bold leading-none tabular-nums"
                  >
                    {toPersianDigits(openFilesCount)}
                  </span>
                )}
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => handleSelectManagementTab('groups')}
                className={`w-full flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs transition-colors ${
                  activeTab === 'groups'
                    ? 'bg-blue-50 text-blue-800 font-bold'
                    : 'text-slate-700 font-medium hover:bg-slate-100 hover:text-slate-950'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <Users
                    className={`w-4 h-4 shrink-0 ${
                      activeTab === 'groups' ? 'text-blue-700' : 'text-slate-500'
                    }`}
                  />
                  <span>گروه‌ها</span>
                </span>
                {user && groups.length > 0 && (
                  <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                    ({toPersianDigits(groups.length)})
                  </span>
                )}
              </button>
            </div>
          )}
        </div>
      </nav>

      {/* Main Workspace */}
      <main className="flex-1 min-h-0 min-w-0 flex flex-col lg:flex-row lg:overflow-hidden">
        {isFullWorkspaceTab ? (
          activeTab === 'groups' ? (
            <GroupManagementPanel
              isAuthenticated={Boolean(user)}
              authReady={authReady}
              isSigningIn={isSigningIn}
              currentUserEmail={userEmail}
              currentUserName={user?.displayName || userEmail || 'خودم'}
              currentUserUid={user?.uid || ''}
              onSignIn={() => void handleSignIn()}
              groups={groups}
              groupsLoading={groupsLoading}
              sharedFiles={cloudFiles.filter((f) => f.source === 'shared')}
              templates={activeProfiles}
              onCreateGroup={createGroup}
              onUpdateGroup={updateGroup}
              onLeaveGroup={leaveGroup}
              onDeleteGroup={deleteGroup}
              onStartMinutesForGroup={handleStartMinutesForGroup}
              onOpenGroupAnalysis={(group) => {
                setPreferredGroupId(group.id);
                setAnalysisScopeRequest({ groupId: group.id, nonce: Date.now() });
                setActiveTab('analysis');
              }}
              onOpenMinutes={handleOpenCloudFile}
              initialSelectedGroupId={preferredGroupId}
            />
          ) : (
            <AnalysisWorkspace
              isAuthenticated={Boolean(user)}
              authReady={authReady}
              isSigningIn={isSigningIn}
              onSignIn={() => void handleSignIn()}
              groups={groups}
              groupsLoading={groupsLoading}
              files={cloudFiles}
              filesLoading={filesLoading}
              onOpenMinutes={handleOpenCloudFile}
              onBack={(currentGroupId) => {
                if (currentGroupId) {
                  setPreferredGroupId(currentGroupId);
                }
                setAnalysisScopeRequest(null);
                setActiveTab('groups');
              }}
              initialGroupScopeRequest={analysisScopeRequest}
            />
          )
        ) : activeTab === 'content' && !isDesktopLayout ? (
          <div className="print-canvas-scroll flex-1 min-h-0 min-w-0 overflow-y-auto bg-slate-100 p-4 sm:p-6">
            <div className="max-w-4xl mx-auto">
              <ContentEditorPanel
                data={minutesData}
                organizationName={templateConfig.organizationName}
                onChange={setMinutesData}
                isReadOnly={Boolean(activeFile && !activeCanEdit)}
                isClosed={activeIsClosed}
                closedAtLabel={activeFile?.closedAtLabel || ''}
                closedByName={activeFile?.closedByName || ''}
                externalJumpRequest={externalJumpRequest}
                renderLivePreview={(onEditSection) => (
                  <section className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
                    {/* Canvas Toolbar */}
                    <div className="no-print min-h-12 py-2 bg-slate-50 border-b border-slate-200 px-4 flex flex-wrap items-center justify-between gap-2 sm:gap-3">
                      <div className="flex items-center gap-2 text-xs text-slate-600 tabular-nums">
                        <span className="font-bold text-slate-900">نمایش زنده</span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                        <div className="flex items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 py-0.5">
                          <button
                            type="button"
                            aria-label="کوچک‌نمایی"
                            onClick={() =>
                              setZoom((z) => Math.max(0.55, Number((z - 0.1).toFixed(2))))
                            }
                            className="p-1 text-slate-600 hover:text-slate-900"
                          >
                            <ZoomOut className="w-3.5 h-3.5" />
                          </button>
                          <span className="text-xs font-medium text-slate-700 w-11 text-center tabular-nums">
                            {toPersianDigits(Math.round(zoom * 100))}٪
                          </span>
                          <button
                            type="button"
                            aria-label="بزرگ‌نمایی"
                            onClick={() =>
                              setZoom((z) => Math.min(1.25, Number((z + 0.1).toFixed(2))))
                            }
                            className="p-1 text-slate-600 hover:text-slate-900"
                          >
                            <ZoomIn className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {renderSaveToolbarButton()}

                        <ExportPrintMenu
                          isExportingPdf={isExportingPdf}
                          isExportingWord={isExporting}
                          onExportPdf={handleExportPdf}
                          onExportWord={handleExportWord}
                          onPrint={handlePrintDocument}
                        />
                      </div>
                    </div>

                    {/* Paper Sheet Viewport */}
                    <div className="bg-slate-100/80 overflow-x-auto p-4 sm:p-8">
                      <p className="no-print text-[11px] text-slate-500 text-center mb-3 sm:mb-4">
                        {Boolean(activeFile && !activeCanEdit)
                          ? 'امکان ویرایش فقط برای دبیر جلسه (ایجادکننده صورت‌جلسه) فعال است. می‌توانید روی بخش‌ها در نمایش زنده نظر بگذارید و صورت‌جلسه را تایید کنید.'
                          : 'با کلیک روی آیکون ویرایش کنار هر بخش در نمایش زنده، مستقیماً به همان بخش هدایت می‌شوید.'}
                      </p>
                      <div className="print-sheet-wrapper w-fit mx-auto">
                        <DocumentPreview
                          data={minutesData}
                          config={templateConfig}
                          zoom={zoom}
                          collaboration={collaborationContext}
                          onEditSection={
                            !activeFile || activeCanEdit
                              ? (section) => {
                                  if (section === 'attendees' || section === 'signatories') {
                                    handlePreviewEditSection(section);
                                  } else {
                                    onEditSection(section);
                                  }
                                }
                              : undefined
                          }
                        />
                      </div>
                    </div>
                  </section>
                )}
              />
            </div>
          </div>
        ) : (
          <>
            {/* Control Sidebar (Content Editor on desktop full-screen, or Files tab) */}
            <aside
              className="editor-panel-scroll no-print w-full lg:w-[var(--panel-width)] lg:h-full min-h-0 bg-white border-b lg:border-b-0 lg:border-l border-slate-200 lg:overflow-y-auto p-5 shrink-0"
              style={{ '--panel-width': `${panelWidth}px` } as React.CSSProperties}
            >
              <div className="space-y-4">
                {activeTab === 'content' ? (
                  <ContentEditorPanel
                    data={minutesData}
                    organizationName={templateConfig.organizationName}
                    onChange={setMinutesData}
                    isReadOnly={Boolean(activeFile && !activeCanEdit)}
                    isClosed={activeIsClosed}
                    closedAtLabel={activeFile?.closedAtLabel || ''}
                    closedByName={activeFile?.closedByName || ''}
                    externalJumpRequest={externalJumpRequest}
                  />
                ) : activeTab === 'members' ? (
                  <MeetingMembersPanel
                    data={minutesData}
                    onChange={setMinutesData}
                    isAuthenticated={Boolean(user)}
                    currentUserEmail={userEmail}
                    currentUserName={user?.displayName || userEmail || 'خودم'}
                    creatorEmail={activeFile?.creatorEmail || userEmail}
                    secretaryEmail={
                      activeFile ? activeFile.secretaryEmail || activeFile.creatorEmail : userEmail
                    }
                    groups={groups}
                    collabSettings={draftCollab}
                    onCollabChange={setDraftCollab}
                    onApplyTemplateConfig={(cfg) => setTemplateConfig(normalizeConfig(cfg))}
                    isReadOnly={Boolean(activeFile && !activeCanEdit)}
                    canManageAccess={!activeIsClosed && (!activeFile || activeIsCreator)}
                    isSharedSaved={Boolean(activeFile && activeFile.source === 'shared')}
                    isCurrentUserSecretary={Boolean(
                      activeFile && activeFile.source === 'shared' && activeIsCreator
                    )}
                    savedParticipantEmails={activeFile?.participantEmails || []}
                    commenterEmails={activeFile?.commenterEmails || []}
                    editorEmails={activeFile?.editorEmails || []}
                    isClosed={activeIsClosed}
                    closedAtLabel={activeFile?.closedAtLabel || ''}
                    closedByName={activeFile?.closedByName || ''}
                    onTransferSecretary={handleTransferSecretary}
                    onConfirmMyAttendance={handleConfirmMyAttendance}
                    onUpdateMyAttendeeProfile={handleUpdateMyAttendeeProfile}
                    onUnlinkMyAttendance={handleUnlinkMyAttendance}
                    onSendAttendeeConfirmEmail={handleSendAttendeeConfirmEmail}
                    onNavigateToGroups={() => guardLeaveEditor(() => setActiveTab('groups'))}
                    externalJumpRequest={externalJumpRequest}
                    activeFileId={activeFileId}
                    approvals={activeApprovals}
                    savedAttendees={activeFile?.minutesData.attendees || []}
                    savedGroupId={activeFile?.groupId || ''}
                    savedGroupName={activeFile?.groupName || ''}
                    hasUnsavedChanges={hasUnsavedChanges}
                    isSaving={isSavingCloud}
                    justSaved={justSavedCloud}
                    onSaveChanges={() => handleSaveCurrentToCloud()}
                  />
                ) : activeTab === 'saved' ? (
                  <SavedTemplatesPanel
                    currentConfig={templateConfig}
                    onChange={setTemplateConfig}
                    profiles={activeProfiles}
                    isCloudSynced={Boolean(user)}
                    onSaveProfile={(name) => void handleSaveProfile(name)}
                    onApplyProfile={(cfg) => setTemplateConfig(normalizeConfig(cfg))}
                    onDeleteProfile={(id) => void handleDeleteProfile(id)}
                  />
                ) : (
                  <SavedFilesPanel
                    isAuthenticated={Boolean(user)}
                    authReady={authReady}
                    isSigningIn={isSigningIn}
                    currentUserUid={user?.uid || ''}
                    currentUserEmail={userEmail}
                    onSignIn={() => void handleSignIn()}
                    files={cloudFiles}
                    groups={groups}
                    archivedFileIds={archivedMinutesIds}
                    filesLoading={filesLoading}
                    activeFileId={activeFileId}
                    onOpenFile={handleOpenCloudFile}
                    onPreviewFile={handlePreviewCloudFile}
                    onDuplicateFile={handleDuplicateSavedFile}
                    onRenameFile={async (fileId, newName) => {
                      await renameMinutesFile(fileId, newName);
                      if (activeFileId === fileId) {
                        const wasClean = !hasUnsavedChanges;
                        const nextMinutes = {
                          ...minutesData,
                          title: toPersianDigits(newName.trim()) || minutesData.title,
                        };
                        setMinutesData(nextMinutes);
                        if (wasClean) {
                          markSnapshotClean(nextMinutes, templateConfig, draftCollab);
                        }
                      }
                    }}
                    onDeleteFile={async (fileId) => {
                      const targetFile = cloudFiles.find((f) => f.id === fileId);
                      const wasSecretary = Boolean(
                        targetFile &&
                          targetFile.source === 'shared' &&
                          isUserSecretaryOfFile(targetFile, user?.uid || '', userEmail)
                      );
                      await deleteMinutesFile(fileId);
                      if (activeFileId === fileId) {
                        setActiveFileId(null);
                        syncedActiveFileIdRef.current = null;
                      }
                      if (targetFile?.source === 'shared') {
                        const titleDisp = toPersianDigits(
                          targetFile.fileName || targetFile.title || 'صورت‌جلسه'
                        );
                        setInfoBanner(
                          wasSecretary
                            ? `دسترسی شما از «${titleDisp}» حذف شد. صورت‌جلسه با تمام نظرات، تاییدیه‌ها و ویرایش‌ها حفظ شده و نقش دبیر به عضو بعدی منتقل گردید.`
                            : `دسترسی شما از «${titleDisp}» حذف شد. تمام نظرات، تاییدیه‌ها و ویرایش‌های ثبت‌شده شما روی صورت‌جلسه حفظ شده است؛ برای بازگشت باید دوباره دعوت شوید یا از لینک اشتراک‌گذاری استفاده کنید.`
                        );
                      }
                    }}
                    onArchiveFile={async (fileId) => {
                      const targetFile = cloudFiles.find((f) => f.id === fileId);
                      await archiveMinutesFile(fileId);
                      const titleDisp = toPersianDigits(
                        targetFile?.fileName || targetFile?.title || 'صورت‌جلسه'
                      );
                      setInfoBanner(
                        `صورت‌جلسه «${titleDisp}» به بخش بایگانی منتقل شد. هر زمان بخواهید با روشن کردن سوییچ «بایگانی» به آن دسترسی دارید.`
                      );
                    }}
                    onUnarchiveFile={async (fileId) => {
                      const targetFile = cloudFiles.find((f) => f.id === fileId);
                      await unarchiveMinutesFile(fileId);
                      const titleDisp = toPersianDigits(
                        targetFile?.fileName || targetFile?.title || 'صورت‌جلسه'
                      );
                      setInfoBanner(
                        `صورت‌جلسه «${titleDisp}» از بایگانی خارج شد و به فهرست اصلی بازگشت.`
                      );
                    }}
                    defaultFilterNonce={filesTabNonce}
                    defaultStatusFilter={filesDefaultStatusFilter}
                    defaultArchiveMode={filesDefaultArchiveMode}
                  />
                )}
              </div>
            </aside>

            {/* Resizable Divider / Splitter */}
            <div
              onMouseDown={handleMouseDownResizer}
              className="no-print hidden lg:flex items-center justify-center w-2 shrink-0 bg-slate-200 hover:bg-blue-600 cursor-col-resize transition-colors select-none group"
              title="برای تغییر عرض پنل و پیش‌نمایش بکشید"
            >
              <div className="w-0.5 h-8 bg-slate-400 group-hover:bg-white rounded-full" />
            </div>

            {/* Live Document Canvas */}
            <section
              ref={livePreviewCanvasRef}
              className="flex-1 min-h-0 min-w-0 lg:h-full flex flex-col bg-slate-100 lg:overflow-hidden"
            >
              {/* Canvas Toolbar */}
              <div className="no-print min-h-12 py-1.5 bg-slate-50 border-b border-slate-200 px-4 lg:px-5 flex flex-wrap items-center justify-between gap-2 sm:gap-3 shrink-0">
                <div className="flex items-center gap-2 text-xs text-slate-600 tabular-nums">
                  <span className="font-semibold text-slate-800">نمایش زنده</span>
                </div>

                <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                  <div className="flex items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 py-0.5">
                    <button
                      type="button"
                      aria-label="کوچک‌نمایی"
                      onClick={() =>
                        setZoom((z) => Math.max(0.55, Number((z - 0.1).toFixed(2))))
                      }
                      className="p-1 text-slate-600 hover:text-slate-900"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <span className="text-xs font-medium text-slate-700 w-11 text-center tabular-nums">
                      {toPersianDigits(Math.round(zoom * 100))}٪
                    </span>
                    <button
                      type="button"
                      aria-label="بزرگ‌نمایی"
                      onClick={() =>
                        setZoom((z) => Math.min(1.25, Number((z + 0.1).toFixed(2))))
                      }
                      className="p-1 text-slate-600 hover:text-slate-900"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {renderSaveToolbarButton()}

                  <ExportPrintMenu
                    isExportingPdf={isExportingPdf}
                    isExportingWord={isExporting}
                    onExportPdf={handleExportPdf}
                    onExportWord={handleExportWord}
                    onPrint={handlePrintDocument}
                  />
                </div>
              </div>

              {/* Scrollable Paper Sheet Viewport */}
              <div
                ref={livePreviewScrollRef}
                className="print-canvas-scroll flex-1 min-h-0 min-w-0 overflow-auto p-6 lg:p-10"
              >
                {activeTab === 'content' && (
                  <p className="no-print text-[11px] text-slate-500 text-center mb-3 lg:mb-4">
                    {Boolean(activeFile && !activeCanEdit)
                      ? 'امکان ویرایش فقط برای دبیر جلسه (ایجادکننده صورت‌جلسه) فعال است. می‌توانید روی بخش‌ها در نمایش زنده نظر بگذارید و صورت‌جلسه را تایید کنید.'
                      : 'با کلیک روی آیکون ویرایش کنار هر بخش در نمایش زنده، مستقیماً به همان بخش هدایت می‌شوید.'}
                  </p>
                )}
                <div className="print-sheet-wrapper w-fit mx-auto">
                  <DocumentPreview
                    data={minutesData}
                    config={templateConfig}
                    zoom={zoom}
                    collaboration={collaborationContext}
                    onEditSection={
                      (activeTab === 'content' ||
                        activeTab === 'members' ||
                        activeTab === 'saved') &&
                      (!activeFile || activeCanEdit)
                        ? handlePreviewEditSection
                        : undefined
                    }
                  />
                </div>
              </div>
            </section>
          </>
        )}
      </main>

      {/* Shareable Invite & Direct Email Modal */}
      <ShareMinutesModal
        isOpen={shareModalOpen}
        onClose={() => setShareModalOpen(false)}
        minutesId={activeFile?.source === 'shared' ? activeFile.id : null}
        minutesTitle={minutesData.title.trim() || activeFile?.fileName || 'صورت‌جلسه جدید'}
        isClosed={activeIsClosed}
        isAuthenticated={Boolean(user && user.emailVerified)}
        isSecretary={activeIsCreator}
        isUnsavedDraft={!activeFile || activeFile.source !== 'shared'}
        allowLinkInvites={activeFile?.allowLinkInvites !== false}
        activeInvites={activeInvites}
        secretaryEmail={
          activeFile ? activeFile.secretaryEmail || activeFile.creatorEmail : userEmail
        }
        commenterEmails={activeFile?.commenterEmails || []}
        editorEmails={activeFile?.editorEmails || []}
        participants={activeFile?.participants || draftCollab.participants}
        attendees={activeFile?.minutesData.attendees || minutesData.attendees}
        hasGmailToken={hasGmailToken}
        onSignIn={() => void handleSignIn()}
        onToggleAllowLinkInvites={handleToggleAllowLinkInvites}
        onCreateInvite={handleCreateShareInvite}
        onRevokeInvite={revokeMinutesInvite}
        onInviteByEmail={handleInviteMemberByEmail}
        onUpdateMemberRole={async (targetEmail, nextRole) => {
          if (activeFile?.source === 'shared') {
            await updateParticipantRole(activeFile.id, targetEmail, nextRole);
          }
        }}
        onTransferSecretary={handleTransferSecretary}
      />

      {/* Attendee Invite Confirmation Modal */}
      <InviteAttendeeConfirmModal
        inviteInfo={pendingAttendeeInvitePreview}
        busy={confirmingAttendeeInvite}
        onConfirm={(acceptAsAttendee) => void handleConfirmAttendeeInviteDecision(acceptAsAttendee)}
        onCancel={handleCancelAttendeeInvite}
      />

      {/* Unsaved Changes Confirmation Modal */}
      <UnsavedChangesModal
        isOpen={Boolean(pendingNavigation)}
        sectionLabel={pendingNavigation?.sectionLabel || 'محتوای صورت‌جلسه'}
        customMessage={pendingNavigation?.customMessage}
        isSaving={isSavingCloud}
        onSaveAndContinue={() => {
          void (async () => {
            const pending = pendingNavigation;
            if (!pending) return;
            const ok = await handleSaveCurrentToCloud();
            setPendingNavigation(null);
            if (ok) {
              pending.action();
            }
          })();
        }}
        onDiscardAndContinue={() => {
          const pending = pendingNavigation;
          setPendingNavigation(null);
          if (!pending) return;
          revertToLastSavedState();
          pending.action();
        }}
        onCancel={() => {
          if (!isSavingCloud) {
            setPendingNavigation(null);
          }
        }}
      />

      {/* Non-dismissible OAuth Login Processing Overlay */}
      {authStatus === 'signing-in' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="در حال تکمیل ورود با حساب گوگل"
          className="no-print fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-7 shadow-lg text-center space-y-3">
            <LoadingSpinner
              size="lg"
              label="در حال پردازش ورود با حساب گوگل..."
              description="پنجره احراز هویت گوگل باز شده است. لطفاً حساب خود را تایید کنید و پیش از تکمیل عملیات، صفحه را نبندید یا مجدداً کلیک نکنید."
            />
          </div>
        </div>
      )}
    </div>
  );
}
