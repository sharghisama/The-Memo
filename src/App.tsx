import { useEffect, useMemo, useState } from 'react';
import {
  BookmarkCheck,
  Check,
  Download,
  FilePlus2,
  FileText,
  FolderKanban,
  LayoutTemplate,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  Mail,
  Printer,
  Save,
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
import { GroupManagementPanel } from './components/GroupManagementPanel';
import { LoadingSpinner } from './components/LoadingSpinner';
import {
  MeetingMembersPanel,
  type MinutesCollabSettings,
} from './components/MeetingMembersPanel';
import { SavedFilesPanel } from './components/SavedFilesPanel';
import { SavedTemplatesPanel } from './components/SavedTemplatesPanel';
import {
  DEFAULT_TEMPLATE_CONFIG,
  LAYOUT_PRESETS,
  SAMPLE_MINUTES_DATA,
} from './data/presets';
import { useFirebase } from './firebase/FirebaseProvider';
import { formatFirebaseUserMessage } from './firebase/errors';
import { normalizeEmail } from './firebase/schemas';
import type {
  MeetingGroup,
  MeetingMinutesData,
  SavedMinutesFile,
  SavedTemplateProfile,
  TemplateConfig,
} from './types/minutes';
import { exportMinutesToDocx } from './utils/docxExporter';
import { exportMinutesToPdf } from './utils/pdfExporter';
import {
  buildClosedMinutesEmailContent,
  buildOpenedMinutesEmailContent,
} from './utils/gmailSender';
import {
  normalizeMeetingMinutesDigits,
  normalizeTemplateDigits,
  toPersianDigits,
} from './utils/persianNumbers';

type WorkspaceTab = 'content' | 'members' | 'design' | 'files' | 'groups' | 'analysis' | 'saved';
type AuthStatus = 'checking' | 'signing-in' | 'authenticated' | 'unauthenticated';

interface PendingEmailNotice {
  type: 'opened' | 'closed';
  title: string;
  recipients: string[];
  subject: string;
  htmlBody: string;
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
    filesLoading,
    cloudTemplates,
    groups,
    groupsLoading,
    setActiveCollabMinutesId,
    activeComments,
    activeApprovals,
    activeChangeLogs,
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
    sendGmailNotification,
    saveCloudTemplate,
    deleteCloudTemplate,
  } = useFirebase();

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('content');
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
  const [zoom, setZoom] = useState<number>(0.88);
  const [panelWidth, setPanelWidth] = useState<number>(480);
  const [externalJumpRequest, setExternalJumpRequest] = useState<{
    section: EditableSectionKey;
    nonce: number;
  } | null>(null);
  const [analysisScopeRequest, setAnalysisScopeRequest] = useState<{
    groupId: string;
    nonce: number;
  } | null>(null);
  const [filesTabNonce, setFilesTabNonce] = useState<number>(0);
  const [isDesktopLayout, setIsDesktopLayout] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true
  );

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
    !activeFile || activeFile.source === 'personal' || activeFile.creatorUid === user?.uid
  );
  const activeIsChairperson = Boolean(
    activeFile &&
      userEmail &&
      activeFile.chairpersonEmail &&
      activeFile.chairpersonEmail === userEmail
  );
  const activeCanEdit = !activeIsClosed && (!activeFile || activeIsCreator || activeIsChairperson);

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
    if (user && activeFileId && !filesLoading) {
      const match = cloudFiles.find((f) => f.id === activeFileId);
      if (!match && cloudFiles.length > 0) {
        setActiveFileId(null);
      }
    }
  }, [user, cloudFiles, activeFileId, filesLoading]);

  // Keep real-time collaboration listeners synced with active shared minutes
  useEffect(() => {
    if (activeFile && activeFile.source === 'shared') {
      setActiveCollabMinutesId(activeFile.id);
      setDraftCollab({
        groupId: activeFile.groupId,
        groupName: activeFile.groupName,
        chairpersonEmail: activeFile.chairpersonEmail,
        chairpersonName: activeFile.chairpersonName,
        participants: activeFile.participants,
      });
    } else {
      setActiveCollabMinutesId(null);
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
  ) => {
    if (!authReady || isSigningIn) {
      const waitMsg = 'لطفاً تا تکمیل بررسی وضعیت احراز هویت صبر کنید.';
      setBannerError(waitMsg);
      if (rethrow) throw new Error(waitMsg);
      return;
    }
    if (!user) {
      await handleSignIn();
      return;
    }
    if (!forceNew && activeFile && !activeCanEdit) {
      const errMsg = activeIsClosed
        ? 'این صورت‌جلسه بسته شده و قابل ذخیره تغییرات نیست.'
        : 'فقط دبیر یا رئیس جلسه مجاز به ذخیره تغییرات هستند.';
      setBannerError(errMsg);
      if (rethrow) throw new Error(errMsg);
      return;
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
      setJustSavedCloud(true);
      setTimeout(() => setJustSavedCloud(false), 1800);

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
        const { subject, htmlBody } = buildOpenedMinutesEmailContent({
          title: minutesData.title,
          fileName: resolvedFileName,
          meetingDate: minutesData.date,
          groupName: draftCollab.groupName,
          chairpersonName: draftCollab.chairpersonName || minutesData.chairperson,
          creatorName: toPersianDigits(user.displayName || userEmail || 'دبیر جلسه'),
          agendaItems: minutesData.agendaItems || [],
          summary: minutesData.summary || '',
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
      }
    } catch (err) {
      setBannerError(formatFirebaseUserMessage(err));
      if (rethrow) {
        throw err;
      }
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

  const handleOpenCloudFile = (file: SavedMinutesFile) => {
    setMinutesData(normalizeMeetingMinutesDigits(file.minutesData));
    setTemplateConfig(normalizeConfig(file.templateConfig));
    setActiveFileId(file.id);
    setDraftCollab({
      groupId: file.groupId,
      groupName: file.groupName,
      chairpersonEmail: file.chairpersonEmail,
      chairpersonName: file.chairpersonName,
      participants: file.participants,
    });
    setActiveTab('content');
  };

  const handleDownloadSavedFileWord = async (file: SavedMinutesFile) => {
    const approvalsForDoc =
      file.id === activeFileId && file.source === 'shared' ? activeApprovals : undefined;
    const blob = await exportMinutesToDocx(file.minutesData, file.templateConfig, approvalsForDoc);
    triggerDownloadBlob(blob, file.fileName || file.title, 'docx');

    const canEditTarget =
      file.status !== 'closed' &&
      (file.source === 'personal' ||
        file.creatorUid === user?.uid ||
        (Boolean(userEmail) && file.chairpersonEmail === userEmail));

    if (authReady && !isSigningIn && user && user.emailVerified && canEditTarget) {
      try {
        await saveMinutesFile({
          existingFileId: file.id,
          fileName: file.fileName,
          minutesData: file.minutesData,
          templateConfig: file.templateConfig,
          exported: true,
          groupId: file.groupId,
          groupName: file.groupName,
          chairpersonEmail: file.chairpersonEmail,
          chairpersonName: file.chairpersonName,
          participants: file.participants,
        });
      } catch (cloudErr) {
        setBannerError(formatFirebaseUserMessage(cloudErr));
      }
    }
  };

  const handleDownloadSavedFilePdf = async (file: SavedMinutesFile) => {
    const approvalsForDoc =
      file.id === activeFileId && file.source === 'shared' ? activeApprovals : undefined;
    const targetName = file.fileName || file.title || 'صورت‌جلسه';
    const blob = await exportMinutesToPdf(
      file.minutesData,
      file.templateConfig,
      approvalsForDoc,
      targetName
    );
    triggerDownloadBlob(blob, targetName, 'pdf');

    const canEditTarget =
      file.status !== 'closed' &&
      (file.source === 'personal' ||
        file.creatorUid === user?.uid ||
        (Boolean(userEmail) && file.chairpersonEmail === userEmail));

    if (authReady && !isSigningIn && user && user.emailVerified && canEditTarget) {
      try {
        await saveMinutesFile({
          existingFileId: file.id,
          fileName: file.fileName,
          minutesData: file.minutesData,
          templateConfig: file.templateConfig,
          exported: true,
          groupId: file.groupId,
          groupName: file.groupName,
          chairpersonEmail: file.chairpersonEmail,
          chairpersonName: file.chairpersonName,
          participants: file.participants,
        });
      } catch (cloudErr) {
        setBannerError(formatFirebaseUserMessage(cloudErr));
      }
    }
  };

  const handleStartNewDocument = () => {
    setActiveFileId(null);
    setMinutesData(EMPTY_MINUTES_DATA);
    setDraftCollab({
      groupId: '',
      groupName: '',
      chairpersonEmail: '',
      chairpersonName: '',
      participants: userEmail
        ? [{ email: userEmail, name: toPersianDigits(user?.displayName || userEmail) }]
        : [],
    });
    setActiveTab('content');
  };

  const handleStartMinutesForGroup = (group: MeetingGroup) => {
    const myName = toPersianDigits(user?.displayName || userEmail || 'دبیر جلسه');
    const chairEmail = normalizeEmail(group.defaultChairpersonEmail || '');
    const chairMember = chairEmail
      ? group.members.find((m) => normalizeEmail(m.email) === chairEmail)
      : undefined;
    const chairName = chairEmail
      ? toPersianDigits(
          chairMember?.name || (chairEmail === userEmail ? myName : chairEmail)
        )
      : '';
    const todayPersian = toPersianDigits(new Intl.DateTimeFormat('fa-IR').format(new Date()));

    setActiveFileId(null);
    setDraftCollab({
      groupId: group.id,
      groupName: group.name,
      chairpersonEmail: chairEmail,
      chairpersonName: chairName,
      participants: group.members.map((m) => ({
        email: normalizeEmail(m.email),
        name: toPersianDigits(m.name || ''),
      })),
    });
    setTemplateConfig(
      normalizeConfig(group.defaultTemplateConfig || DEFAULT_TEMPLATE_CONFIG)
    );
    setMinutesData(
      normalizeMeetingMinutesDigits({
        ...EMPTY_MINUTES_DATA,
        title: `صورت‌جلسه ${group.name}`,
        date: todayPersian,
        chairperson: '',
        secretary: myName,
        attendees: group.members.map((m, idx) => ({
          id: `att-${Date.now()}-${idx}`,
          name: toPersianDigits(m.name || m.email),
          role: chairEmail && normalizeEmail(m.email) === chairEmail ? 'رئیس جلسه' : 'عضو گروه',
          email: normalizeEmail(m.email),
          status: 'present' as const,
          present: true,
        })),
        signatories: group.members.map((m, idx) => ({
          id: `sig-${Date.now()}-${idx}`,
          name: toPersianDigits(m.name || m.email),
          role:
            chairEmail && normalizeEmail(m.email) === chairEmail
              ? 'رئیس جلسه'
              : normalizeEmail(m.email) === userEmail
                ? 'دبیر جلسه'
                : 'عضو',
          email: normalizeEmail(m.email),
        })),
      })
    );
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
          isChairperson: activeIsChairperson,
          chairpersonEmail: activeFile.chairpersonEmail,
          chairpersonName: activeFile.chairpersonName,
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
          onApproveMinutes: () => approveSharedMinutes(activeFile.id),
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
                chairpersonName: activeFile.chairpersonName || activeFile.minutesData.chairperson,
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
  const presetLabel = LAYOUT_PRESETS[templateConfig.presetId]?.name ?? 'سفارشی';
  const combinedError = bannerError || authError;
  const openFilesCount = cloudFiles.filter((f) => f.status !== 'closed').length;
  const isFullWorkspaceTab = activeTab === 'groups' || activeTab === 'analysis';

  const handlePreviewEditSection = (section: EditableSectionKey) => {
    if (section === 'attendees' || section === 'signatories') {
      setActiveTab('members');
    } else {
      setActiveTab('content');
    }
    setExternalJumpRequest({ section, nonce: Date.now() });
  };

  const railTabs: {
    key: WorkspaceTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
    openBadgeCount?: number;
  }[] = [
    { key: 'content', label: 'محتوای صورت‌جلسه', icon: FileText },
    { key: 'members', label: 'اعضای جلسه', icon: UserCheck },
    { key: 'saved', label: 'قالب‌های من', icon: BookmarkCheck },
    {
      key: 'files',
      label: 'مدیریت صورت‌جلسات',
      icon: FolderKanban,
      openBadgeCount: user && openFilesCount > 0 ? openFilesCount : undefined,
    },
    {
      key: 'groups',
      label: 'مدیریت گروه‌ها',
      icon: Users,
      count: user ? groups.length : undefined,
    },
  ];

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
      <header className="no-print h-16 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-4 shrink-0 overflow-x-auto">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('content');
          }}
          className="text-base lg:text-lg font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          صورت‌جلسه‌ساز
        </a>

        {/* Quiet Active Document Status */}
        <div className="hidden md:flex items-center gap-2 text-xs text-slate-600 min-w-0 truncate tabular-nums">
          {activeFile ? (
            <>
              <span className="font-bold text-slate-800 truncate max-w-[200px]">
                {toPersianDigits(minutesData.title.trim() || activeFile.fileName)}
              </span>
              <span aria-hidden="true">·</span>
              {activeIsClosed ? (
                <span className="inline-flex items-center gap-1 text-slate-600 font-semibold whitespace-nowrap">
                  <Lock className="w-3.5 h-3.5" />
                  بسته (تایید رئیس)
                </span>
              ) : activeCanEdit ? (
                <span className="text-emerald-700 font-semibold whitespace-nowrap">
                  باز · قابل ویرایش
                </span>
              ) : (
                <span className="text-amber-700 font-semibold whitespace-nowrap">
                  باز · مشاهده و ثبت نظر
                </span>
              )}
              {activeFile.groupName && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="truncate max-w-[140px]">
                    گروه: {toPersianDigits(activeFile.groupName)}
                  </span>
                </>
              )}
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

          {user && (!activeFile || activeCanEdit) && (
            <button
              type="button"
              disabled={isSavingCloud}
              onClick={() => void handleSaveCurrentToCloud()}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                justSavedCloud
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                  : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
              }`}
            >
              {isSavingCloud ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : justSavedCloud ? (
                <Check className="w-3.5 h-3.5 text-emerald-700" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              {justSavedCloud ? 'ذخیره شد' : 'ذخیره'}
            </button>
          )}

          {authStatus === 'authenticated' && user ? (
            <div className="flex items-center gap-2 border-r border-slate-200 pr-2.5 mr-0.5 shrink-0">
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
              <button
                type="button"
                onClick={() => void logout()}
                title="خروج از حساب کاربری"
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-red-700 hover:border-red-200 transition-colors whitespace-nowrap shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
                خروج
              </button>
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
        className="no-print bg-slate-50 border-b border-slate-200 px-4 py-2 flex items-center gap-1.5 overflow-x-auto shrink-0"
      >
        {railTabs.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => {
                setAnalysisScopeRequest(null);
                setExternalJumpRequest(null);
                if (item.key === 'files') {
                  setFilesTabNonce((n) => n + 1);
                }
                setActiveTab(item.key);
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
              {typeof item.openBadgeCount === 'number' && item.openBadgeCount > 0 && (
                <span
                  title={`${toPersianDigits(item.openBadgeCount)} صورت‌جلسه باز`}
                  className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1.5 rounded-full bg-red-600 text-white text-[10px] font-bold leading-none tabular-nums"
                >
                  {toPersianDigits(item.openBadgeCount)}
                </span>
              )}
              {typeof item.count === 'number' && item.count > 0 && (
                <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                  ({toPersianDigits(item.count)})
                </span>
              )}
            </button>
          );
        })}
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
                setAnalysisScopeRequest({ groupId: group.id, nonce: Date.now() });
                setActiveTab('analysis');
              }}
              onOpenMinutes={handleOpenCloudFile}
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
                        <span className="font-bold text-slate-900">پیش‌نمایش زنده</span>
                        <span aria-hidden="true">·</span>
                        <span>قالب {presetLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span>قطع {toPersianDigits(templateConfig.pageSize)}</span>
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

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={isExportingPdf}
                            onClick={() => void handleExportPdf()}
                            style={{ fontSize: '11.5px' }}
                            className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3 py-1.5 font-semibold text-white hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                          >
                            {isExportingPdf ? (
                              <>
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                در حال تولید PDF...
                              </>
                            ) : (
                              <>
                                <Download className="w-3.5 h-3.5" />
                                دانلود PDF
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={isExporting}
                            onClick={() => void handleExportWord()}
                            style={{ fontSize: '11.5px' }}
                            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                          >
                            {isExporting ? (
                              <>
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                در حال آماده‌سازی...
                              </>
                            ) : (
                              <>
                                <Download className="w-3.5 h-3.5" />
                                دانلود Word
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => handlePrintDocument()}
                            style={{ fontSize: '12.5px' }}
                            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            چاپ سند
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Paper Sheet Viewport */}
                    <div className="bg-slate-100/80 overflow-x-auto p-4 sm:p-8">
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
                    groups={groups}
                    collabSettings={draftCollab}
                    onCollabChange={setDraftCollab}
                    onApplyTemplateConfig={(cfg) => setTemplateConfig(normalizeConfig(cfg))}
                    isReadOnly={Boolean(activeFile && !activeCanEdit)}
                    isClosed={activeIsClosed}
                    closedAtLabel={activeFile?.closedAtLabel || ''}
                    closedByName={activeFile?.closedByName || ''}
                    onNavigateToGroups={() => setActiveTab('groups')}
                    externalJumpRequest={externalJumpRequest}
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
                    filesLoading={filesLoading}
                    activeFileId={activeFileId}
                    onOpenFile={handleOpenCloudFile}
                    onDownloadFileWord={handleDownloadSavedFileWord}
                    onDownloadFilePdf={handleDownloadSavedFilePdf}
                    onRenameFile={async (fileId, newName) => {
                      await renameMinutesFile(fileId, newName);
                      if (activeFileId === fileId) {
                        setMinutesData((prev) => ({
                          ...prev,
                          title: toPersianDigits(newName.trim()) || prev.title,
                        }));
                      }
                    }}
                    onDeleteFile={async (fileId) => {
                      await deleteMinutesFile(fileId);
                      if (activeFileId === fileId) {
                        setActiveFileId(null);
                      }
                    }}
                    defaultFilterNonce={filesTabNonce}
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
            <section className="flex-1 min-h-0 min-w-0 lg:h-full flex flex-col bg-slate-100 lg:overflow-hidden">
              {/* Canvas Toolbar */}
              <div className="no-print min-h-12 py-1.5 bg-slate-50 border-b border-slate-200 px-4 lg:px-5 flex flex-wrap items-center justify-between gap-2 sm:gap-3 shrink-0">
                <div className="flex items-center gap-2 text-xs text-slate-600 tabular-nums">
                  <span className="font-semibold text-slate-800">پیش‌نمایش زنده</span>
                  <span aria-hidden="true">·</span>
                  <span>قالب {presetLabel}</span>
                  <span aria-hidden="true">·</span>
                  <span>قطع {toPersianDigits(templateConfig.pageSize)}</span>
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

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isExportingPdf}
                      onClick={() => void handleExportPdf()}
                      style={{ fontSize: '11.5px' }}
                      className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3 py-1.5 font-semibold text-white hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                    >
                      {isExportingPdf ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          در حال تولید PDF...
                        </>
                      ) : (
                        <>
                          <Download className="w-3.5 h-3.5" />
                          دانلود PDF
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={isExporting}
                      onClick={() => void handleExportWord()}
                      style={{ fontSize: '11.5px' }}
                      className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                    >
                      {isExporting ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          در حال آماده‌سازی...
                        </>
                      ) : (
                        <>
                          <Download className="w-3.5 h-3.5" />
                          دانلود Word
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => handlePrintDocument()}
                      style={{ fontSize: '12.5px' }}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      چاپ سند
                    </button>
                  </div>
                </div>
              </div>

              {/* Scrollable Paper Sheet Viewport */}
              <div className="print-canvas-scroll flex-1 min-h-0 min-w-0 overflow-auto p-6 lg:p-10">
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
