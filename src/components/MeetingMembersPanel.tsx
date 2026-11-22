import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  Clock,
  Link2,
  Loader2,
  Lock,
  LogOut,
  Mail,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { EditableSectionKey } from './DocumentPreview';
import { DEFAULT_TEMPLATE_CONFIG } from '../data/presets';
import type {
  Attendee,
  MeetingGroup,
  MeetingMinutesData,
  MinutesApproval,
  ParticipantInfo,
  TemplateConfig,
} from '../types/minutes';
import {
  findLinkedAttendeeForEmail,
  getNormalizedAttendanceStatus,
  isValidEmailFormat,
  normalizeEmail,
} from '../firebase/schemas';
import { handlePersianDigitInput, toPersianDigits } from '../utils/persianNumbers';

export interface MinutesCollabSettings {
  groupId: string;
  groupName: string;
  chairpersonEmail: string;
  chairpersonName: string;
  participants: ParticipantInfo[];
}

interface MeetingMembersPanelProps {
  data: MeetingMinutesData;
  onChange: (next: MeetingMinutesData) => void;
  isAuthenticated: boolean;
  currentUserEmail: string;
  currentUserName: string;
  creatorEmail?: string;
  secretaryEmail?: string;
  groups: MeetingGroup[];
  collabSettings: MinutesCollabSettings;
  onCollabChange: (next: MinutesCollabSettings) => void;
  onApplyTemplateConfig?: (config: TemplateConfig) => void;
  isReadOnly?: boolean;
  canManageAccess?: boolean;
  isSharedSaved?: boolean;
  isCurrentUserSecretary?: boolean;
  savedParticipantEmails?: string[];
  commenterEmails?: string[];
  editorEmails?: string[];
  isClosed?: boolean;
  closedAtLabel?: string;
  closedByName?: string;
  onTransferSecretary?: (targetEmail: string) => Promise<void>;
  onConfirmMyAttendance?: () => Promise<void>;
  onUpdateMyAttendeeProfile?: (profile: { name: string; role: string }) => Promise<void>;
  onUnlinkMyAttendance?: () => Promise<void>;
  onSendAttendeeConfirmEmail?: (targetEmail: string, attendeeName: string) => Promise<void>;
  onNavigateToGroups?: () => void;
  externalJumpRequest?: { section: EditableSectionKey; nonce: number } | null;
  activeFileId?: string | null;
  approvals?: MinutesApproval[];
  savedAttendees?: Attendee[];
  savedGroupId?: string;
  savedGroupName?: string;
  hasUnsavedChanges?: boolean;
  isSaving?: boolean;
  justSaved?: boolean;
  onSaveChanges?: () => Promise<boolean> | void;
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function getAttendanceStatusLabel(status?: string, present?: boolean): string {
  if (status === 'absent' || (!status && present === false)) return 'غایب';
  if (status === 'late') return 'با تأخیر';
  return 'حاضر';
}

export const MeetingMembersPanel: React.FC<MeetingMembersPanelProps> = ({
  data,
  onChange,
  isAuthenticated,
  currentUserEmail,
  currentUserName,
  creatorEmail,
  secretaryEmail,
  groups,
  collabSettings,
  onCollabChange,
  onApplyTemplateConfig,
  isReadOnly = false,
  canManageAccess,
  isSharedSaved = false,
  isCurrentUserSecretary = false,
  savedParticipantEmails = [],
  commenterEmails = [],
  editorEmails = [],
  isClosed = false,
  closedAtLabel = '',
  closedByName = '',
  onTransferSecretary,
  onConfirmMyAttendance,
  onUpdateMyAttendeeProfile,
  onUnlinkMyAttendance,
  onSendAttendeeConfirmEmail,
  onNavigateToGroups,
  externalJumpRequest,
  activeFileId = null,
  approvals = [],
  savedAttendees = [],
  savedGroupId = '',
  savedGroupName = '',
  hasUnsavedChanges = false,
  isSaving = false,
  justSaved = false,
  onSaveChanges,
}) => {
  const canEditAccessList = canManageAccess !== undefined ? canManageAccess : !isReadOnly;
  // Attendance statuses (حاضر / با تأخیر / غایب) and email matching are strictly Secretary-only on saved shared minutes
  const canManageAttendance = !isClosed && (!isSharedSaved || isCurrentUserSecretary);

  const [participantEmailInput, setParticipantEmailInput] = useState('');
  const [participantNameInput, setParticipantNameInput] = useState('');
  const [participantError, setParticipantError] = useState<string | null>(null);
  const [confirmTransferEmail, setConfirmTransferEmail] = useState<string | null>(null);
  const [transferringEmail, setTransferringEmail] = useState<string | null>(null);
  const [transferError, setTransferError] = useState<string | null>(null);
  const [highlightedSection, setHighlightedSection] = useState<EditableSectionKey | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  // Self-service attendee profile & confirmation states
  const normalizedMyEmail = normalizeEmail(currentUserEmail);
  const myLinkedAttendee = useMemo(
    () => findLinkedAttendeeForEmail(data.attendees, normalizedMyEmail),
    [data.attendees, normalizedMyEmail]
  );
  const [selfName, setSelfName] = useState('');
  const [selfRole, setSelfRole] = useState('');
  const [selfBusy, setSelfBusy] = useState(false);
  const [selfMessage, setSelfMessage] = useState<string | null>(null);
  const [unlinkedNotice, setUnlinkedNotice] = useState<string | null>(null);
  const [selfError, setSelfError] = useState<string | null>(null);
  const [confirmUnlinkSelf, setConfirmUnlinkSelf] = useState(false);
  const prevLinkedAttendeeIdRef = useRef<string | null>(myLinkedAttendee?.id ?? null);

  // Secretary warning confirmation when changing status of an already-approved attendee
  const [pendingStatusChange, setPendingStatusChange] = useState<{
    attendeeId: string;
    attendeeIndex: number;
    targetStatus: 'present' | 'late' | 'absent';
    fromStatusLabel: string;
    toStatusLabel: string;
    attendeeName: string;
  } | null>(null);

  const approvedEmailSet = useMemo(
    () => new Set(approvals.map((a) => normalizeEmail(a.email)).filter(Boolean)),
    [approvals]
  );

  const savedAttendeeByEmail = useMemo(() => {
    const map = new Map<string, Attendee>();
    for (const att of savedAttendees) {
      const em = normalizeEmail(att.email || '');
      if (em) map.set(em, att);
    }
    return map;
  }, [savedAttendees]);

  // Per-row confirmation email resend state
  const [sendingConfirmEmailFor, setSendingConfirmEmailFor] = useState<string | null>(null);
  const [confirmEmailFeedback, setConfirmEmailFeedback] = useState<Record<string, string>>({});

  // Reset transient feedback when switching to a different document
  useEffect(() => {
    setSelfMessage(null);
    setUnlinkedNotice(null);
    setSelfError(null);
    setConfirmUnlinkSelf(false);
    setConfirmEmailFeedback({});
    setPendingStatusChange(null);
  }, [activeFileId]);

  useEffect(() => {
    const nextId = myLinkedAttendee?.id ?? null;
    const prevId = prevLinkedAttendeeIdRef.current;

    if (myLinkedAttendee) {
      setSelfName(myLinkedAttendee.name || '');
      setSelfRole(myLinkedAttendee.role || '');
      // As soon as the user is linked to an attendee row, clear any stale unlink notice
      setUnlinkedNotice(null);
    }

    // Clear stale messages/prompts whenever the linked attendee row changes (e.g. re-linked or unlinked)
    if (nextId !== prevId) {
      prevLinkedAttendeeIdRef.current = nextId;
      setSelfError(null);
      setConfirmUnlinkSelf(false);
      setSelfMessage(null);
    }
  }, [myLinkedAttendee?.id, myLinkedAttendee?.name, myLinkedAttendee?.role]);

  const normalizedSecretaryEmail = normalizeEmail(
    secretaryEmail !== undefined ? secretaryEmail : creatorEmail || currentUserEmail
  );
  const savedParticipantSet = useMemo(
    () => new Set(savedParticipantEmails.map((em) => normalizeEmail(em)).filter(Boolean)),
    [savedParticipantEmails]
  );
  const commenterEmailSet = useMemo(
    () => new Set(commenterEmails.map((em) => normalizeEmail(em)).filter(Boolean)),
    [commenterEmails]
  );
  const editorEmailSet = useMemo(
    () => new Set(editorEmails.map((em) => normalizeEmail(em)).filter(Boolean)),
    [editorEmails]
  );
  const myDisplayName = toPersianDigits(currentUserName || normalizedMyEmail || 'خودم');

  const effectiveParticipants: ParticipantInfo[] = useMemo(() => {
    const map = new Map<string, ParticipantInfo>();
    if (normalizedMyEmail) {
      map.set(normalizedMyEmail, { email: normalizedMyEmail, name: myDisplayName });
    }
    for (const p of collabSettings.participants) {
      const em = normalizeEmail(p.email);
      if (!em) continue;
      const prev = map.get(em);
      if (!prev || (!prev.name && p.name)) {
        map.set(em, { email: em, name: toPersianDigits(p.name || '') });
      }
    }
    return Array.from(map.values());
  }, [collabSettings.participants, normalizedMyEmail, myDisplayName]);

  useEffect(() => {
    if (
      !externalJumpRequest ||
      (externalJumpRequest.section !== 'attendees' &&
        externalJumpRequest.section !== 'signatories')
    ) {
      return;
    }
    setHighlightedSection(externalJumpRequest.section);
    if (highlightTimerRef.current) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedSection(null);
    }, 2400);

    const timer = window.setTimeout(() => {
      const el = document.getElementById('editor-section-attendees');
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 60);

    return () => window.clearTimeout(timer);
  }, [externalJumpRequest]);

  const updateField = <K extends keyof MeetingMinutesData>(
    key: K,
    value: MeetingMinutesData[K]
  ) => {
    if (!canManageAttendance) return;
    onChange({ ...data, [key]: value });
  };

  const handleSelectGroup = (groupId: string) => {
    if (!canEditAccessList) return;
    if (!groupId) {
      onCollabChange({
        ...collabSettings,
        groupId: '',
        groupName: '',
      });
      return;
    }
    const found = groups.find((g) => g.id === groupId);
    if (!found) return;

    // Merge group members with existing participants (preserves secretary & any manually invited members/editors)
    const mergedMap = new Map<string, ParticipantInfo>();
    for (const existing of effectiveParticipants) {
      const em = normalizeEmail(existing.email);
      if (em) {
        mergedMap.set(em, { email: em, name: toPersianDigits(existing.name || '') });
      }
    }
    for (const member of found.members) {
      const em = normalizeEmail(member.email);
      if (!em) continue;
      const prev = mergedMap.get(em);
      const memberName = toPersianDigits(member.name || '');
      if (!prev || (!prev.name && memberName)) {
        mergedMap.set(em, { email: em, name: memberName });
      }
    }

    onCollabChange({
      ...collabSettings,
      groupId: found.id,
      groupName: found.name,
      participants: Array.from(mergedMap.values()),
    });

    const nextMinutesPatch: Partial<MeetingMinutesData> = {};
    if (!data.secretary && myDisplayName) {
      nextMinutesPatch.secretary = myDisplayName;
    }
    if (data.attendees.length === 0 && found.members.length > 0) {
      nextMinutesPatch.attendees = found.members.map((m, idx) => {
        const em = normalizeEmail(m.email);
        return {
          id: makeId(`att-${idx}`),
          name: toPersianDigits(m.name || em),
          role: em === normalizedSecretaryEmail ? 'دبیر جلسه' : 'عضو جلسه',
          status: 'present',
          present: true,
          email: em,
          attendanceConfirmed: em === normalizedMyEmail ? true : false,
        };
      });
    }
    if (Object.keys(nextMinutesPatch).length > 0) {
      onChange({
        ...data,
        ...nextMinutesPatch,
      });
    }

    // Only auto-apply the group's default letterhead template on a brand-new unsaved draft;
    // on an already-saved minutes, preserve its existing letterhead/logo unless explicitly requested.
    if (onApplyTemplateConfig && !isSharedSaved && !activeFileId) {
      onApplyTemplateConfig(found.defaultTemplateConfig || DEFAULT_TEMPLATE_CONFIG);
    }
  };

  const handleAddParticipant = () => {
    setParticipantError(null);
    const email = normalizeEmail(participantEmailInput);
    if (!email || !isValidEmailFormat(email)) {
      setParticipantError('لطفاً یک ایمیل معتبر وارد کنید.');
      return;
    }
    if (effectiveParticipants.some((p) => p.email === email)) {
      setParticipantError('این عضو در فهرست افراد جلسه وجود دارد.');
      return;
    }
    const nextList = [
      ...effectiveParticipants,
      { email, name: toPersianDigits(participantNameInput.trim()) },
    ];
    onCollabChange({
      ...collabSettings,
      participants: nextList,
    });
    setParticipantEmailInput('');
    setParticipantNameInput('');
  };

  const handleRemoveParticipant = (emailToRemove: string) => {
    const target = normalizeEmail(emailToRemove);
    if (target === normalizedMyEmail || target === normalizedSecretaryEmail) return;
    onCollabChange({
      ...collabSettings,
      participants: effectiveParticipants.filter((p) => p.email !== target),
    });
  };

  const handleConfirmTransferSecretary = async (targetEmail: string) => {
    if (!onTransferSecretary) return;
    setTransferError(null);
    setTransferringEmail(targetEmail);
    try {
      await onTransferSecretary(targetEmail);
      setConfirmTransferEmail(null);
    } catch (err) {
      setTransferError(err instanceof Error ? err.message : 'خطا در انتقال نقش دبیر جلسه.');
    } finally {
      setTransferringEmail(null);
    }
  };

  const handleSyncParticipantsToSignatoriesAndAttendees = () => {
    if (!canManageAttendance) return;
    const existingAttByEmail = new Map(
      data.attendees
        .filter((a) => a.email)
        .map((a) => [normalizeEmail(a.email), a])
    );
    const existingAttByName = new Map(
      data.attendees.map((a) => [toPersianDigits(a.name).trim(), a])
    );
    const nextAttendees = effectiveParticipants.map((p) => {
      const displayName = toPersianDigits(p.name || p.email);
      const existing = existingAttByEmail.get(p.email) || existingAttByName.get(displayName);
      if (existing) {
        return {
          ...existing,
          email: existing.email || p.email,
          attendanceConfirmed:
            existing.email
              ? existing.attendanceConfirmed
              : p.email === normalizedMyEmail
                ? true
                : false,
        };
      }
      const isSec = Boolean(normalizedSecretaryEmail && p.email === normalizedSecretaryEmail);
      return {
        id: makeId('att'),
        name: displayName,
        role: isSec ? 'دبیر جلسه' : 'عضو جلسه',
        status: 'present' as const,
        present: true,
        email: p.email,
        attendanceConfirmed: p.email === normalizedMyEmail ? true : false,
      };
    });

    const existingSigMap = new Map(
      data.signatories.map((s) => [normalizeEmail(s.email || s.name), s])
    );
    const nextSignatories = effectiveParticipants.map((p) => {
      const existing =
        existingSigMap.get(p.email) ||
        data.signatories.find(
          (s) => toPersianDigits(s.name).trim() === toPersianDigits(p.name).trim()
        );
      const isSec = Boolean(normalizedSecretaryEmail && p.email === normalizedSecretaryEmail);
      return {
        id: existing?.id || makeId('sig'),
        name: toPersianDigits(existing?.name || p.name || p.email),
        role: existing?.role || (isSec ? 'دبیر جلسه' : 'عضو'),
        email: p.email,
      };
    });

    onChange({
      ...data,
      attendees: nextAttendees,
      signatories: nextSignatories,
    });
  };

  const handleSelfConfirmAttendance = async () => {
    if (!onConfirmMyAttendance) return;
    setSelfError(null);
    setSelfMessage(null);
    setUnlinkedNotice(null);
    setSelfBusy(true);
    try {
      await onConfirmMyAttendance();
      setSelfMessage('حضور شما با موفقیت تایید شد و ارتباط ایمیل شما با فهرست حضار برقرار گردید.');
    } catch (err) {
      setSelfError(err instanceof Error ? err.message : 'خطا در تایید حضور.');
    } finally {
      setSelfBusy(false);
    }
  };

  const handleSelfSaveProfile = async () => {
    if (!onUpdateMyAttendeeProfile) return;
    setSelfError(null);
    setSelfMessage(null);
    setUnlinkedNotice(null);
    setSelfBusy(true);
    try {
      await onUpdateMyAttendeeProfile({ name: selfName, role: selfRole });
      setSelfMessage('نام و سمت شما با موفقیت به‌روزرسانی شد.');
    } catch (err) {
      setSelfError(err instanceof Error ? err.message : 'خطا در ذخیره نام و سمت.');
    } finally {
      setSelfBusy(false);
    }
  };

  const handleSelfUnlink = async () => {
    if (!onUnlinkMyAttendance) return;
    setSelfError(null);
    setSelfMessage(null);
    setSelfBusy(true);
    try {
      await onUnlinkMyAttendance();
      setConfirmUnlinkSelf(false);
      setUnlinkedNotice(
        'ارتباط ایمیل شما با فهرست حضار قطع شد و تاییدیه شما از این صورت‌جلسه حذف گردید.'
      );
    } catch (err) {
      setSelfError(err instanceof Error ? err.message : 'خطا در خروج از نقش حضار.');
    } finally {
      setSelfBusy(false);
    }
  };

  const handleSendRowConfirmEmail = async (email: string, attendeeName: string) => {
    if (!onSendAttendeeConfirmEmail) return;
    setSendingConfirmEmailFor(email);
    try {
      await onSendAttendeeConfirmEmail(email, attendeeName);
      setConfirmEmailFeedback((prev) => ({
        ...prev,
        [email]: 'ایمیل درخواست تایید حضور ارسال شد.',
      }));
    } catch (err) {
      setConfirmEmailFeedback((prev) => ({
        ...prev,
        [email]: err instanceof Error ? err.message : 'ارسال ایمیل با خطا مواجه شد.',
      }));
    } finally {
      setSendingConfirmEmailFor(null);
    }
  };

  const isAttendeesHighlighted =
    highlightedSection === 'attendees' || highlightedSection === 'signatories';

  return (
    <div className="space-y-5 pb-8">
      {isReadOnly && (
        <div
          className={`rounded-lg border p-3.5 space-y-1 text-xs leading-relaxed ${
            isClosed
              ? 'border-slate-300 bg-slate-100 text-slate-800'
              : 'border-amber-300 bg-amber-50/80 text-amber-900'
          }`}
        >
          <div className="flex items-center gap-2 font-bold">
            <Lock className="w-4 h-4 shrink-0" />
            <span>
              {isClosed
                ? 'این صورت‌جلسه بسته و قفل شده است'
                : 'حالت مشاهده (مدیریت اعضا و وضعیت حضور فقط در اختیار دبیر جلسه است)'}
            </span>
          </div>
          <p className="text-[11px] opacity-90">
            {isClosed
              ? toPersianDigits(
                  `توسط ${closedByName || 'دبیر جلسه'}${closedAtLabel ? ` در تاریخ ${closedAtLabel}` : ''} تایید و بسته شده و دیگر برای هیچ‌کس قابل ویرایش نیست.`
                )
              : 'در صورت اتصال ایمیل شما به فهرست حضار، می‌توانید در کادر زیر نام و سمت خود را ویرایش کرده یا حضور خود را تایید کنید.'}
          </p>
        </div>
      )}

      {/* Separate Dismissible Notice When User Just Unlinked From Attendees */}
      {isSharedSaved && normalizedMyEmail && !myLinkedAttendee && unlinkedNotice && (
        <div className="rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs text-slate-800">
          <span>{unlinkedNotice}</span>
          <button
            type="button"
            onClick={() => setUnlinkedNotice(null)}
            className="text-slate-500 hover:text-slate-800 p-0.5 shrink-0"
            aria-label="بستن پیام"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Self-Service Card for Any Linked Attendee (Present, Late, or Absent) */}
      {isSharedSaved && normalizedMyEmail && myLinkedAttendee && (
        <section className="rounded-lg border border-emerald-300 bg-emerald-50/50 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-emerald-700" />
              <h3 className="text-sm font-bold text-slate-900">
                مشخصات و وضعیت حضور شما در این جلسه
              </h3>
            </div>
            <span
              className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                myLinkedAttendee.status === 'absent' ||
                (!myLinkedAttendee.status && myLinkedAttendee.present === false)
                  ? 'bg-red-100 text-red-800'
                  : myLinkedAttendee.status === 'late'
                    ? 'bg-amber-100 text-amber-900'
                    : 'bg-emerald-100 text-emerald-900'
              }`}
            >
              وضعیت ثبت‌شده توسط دبیر:{' '}
              {getAttendanceStatusLabel(myLinkedAttendee.status, myLinkedAttendee.present)}
            </span>
          </div>

          {selfError && (
            <div className="rounded border border-red-200 bg-red-50 px-3 py-1.5 text-[11px] text-red-800">
              {selfError}
            </div>
          )}

          {!isClosed && myLinkedAttendee.attendanceConfirmed === false ? (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-3 space-y-2.5 text-xs text-amber-950">
              <p className="leading-relaxed">
                دبیر جلسه ایمیل شما را با وضعیت{' '}
                <strong>
                  «{getAttendanceStatusLabel(myLinkedAttendee.status, myLinkedAttendee.present)}»
                </strong>{' '}
                به ردیف{' '}
                <strong>«{toPersianDigits(myLinkedAttendee.name || normalizedMyEmail)}»</strong> در
                فهرست حضار متصل کرده است. آیا این وضعیت را تایید می‌کنید؟
                {getNormalizedAttendanceStatus(myLinkedAttendee) !== 'absent' && (
                  <span className="block text-[11px] text-amber-900/90 mt-1">
                    نکته: زدن دکمه «تایید صورت‌جلسه» در نمایش زنده نیز همزمان به منزله تایید حضور و محتوای صورت‌جلسه است.
                  </span>
                )}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {onConfirmMyAttendance && (
                  <button
                    type="button"
                    disabled={selfBusy}
                    onClick={() => void handleSelfConfirmAttendance()}
                    className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
                  >
                    {selfBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    )}
                    بله، حضورم را تایید می‌کنم
                  </button>
                )}
                {onUnlinkMyAttendance && (
                  <button
                    type="button"
                    disabled={selfBusy}
                    onClick={() => void handleSelfUnlink()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-red-50 hover:text-red-700 hover:border-red-300 disabled:opacity-60"
                  >
                    خیر، رد و قطع ارتباط
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="rounded border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-[11px] text-emerald-900 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <span>
                  {selfMessage ||
                    `ارتباط ایمیل شما با ردیف «${toPersianDigits(
                      myLinkedAttendee.name || normalizedMyEmail
                    )}» در فهرست حضار برقرار و تایید شده است.`}
                </span>
              </div>

              <p className="text-[11px] text-slate-600 leading-relaxed">
                شما می‌توانید نام و عنوان (سمت) خود را ویرایش کنید. تغییر وضعیت حضور (حاضر، با تأخیر یا غایب) صرفاً در اختیار دبیر جلسه است.
              </p>

              {!isClosed ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        نام و نام خانوادگی شما
                      </label>
                      <input
                        type="text"
                        value={selfName}
                        onChange={(e) => handlePersianDigitInput(e, setSelfName)}
                        placeholder="نام و نام خانوادگی"
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        سمت / عنوان شما
                      </label>
                      <input
                        type="text"
                        value={selfRole}
                        onChange={(e) => handlePersianDigitInput(e, setSelfRole)}
                        placeholder="سمت یا عنوان"
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    {onUpdateMyAttendeeProfile && (
                      <button
                        type="button"
                        disabled={selfBusy || !selfName.trim()}
                        onClick={() => void handleSelfSaveProfile()}
                        className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
                      >
                        {selfBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Save className="w-3.5 h-3.5" />
                        )}
                        ذخیره نام و سمت من
                      </button>
                    )}

                    {onUnlinkMyAttendance && !confirmUnlinkSelf && (
                      <button
                        type="button"
                        disabled={selfBusy}
                        onClick={() => {
                          setSelfError(null);
                          setConfirmUnlinkSelf(true);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-white px-3 py-1.5 text-[11px] font-medium text-red-700 hover:bg-red-50 disabled:opacity-60"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        خروج از نقش حضار
                      </button>
                    )}
                  </div>

                  {confirmUnlinkSelf && (
                    <div className="rounded-md border border-red-200 bg-red-50/80 p-2.5 space-y-2 text-[11px] text-red-950">
                      <p className="leading-relaxed">
                        با خروج از نقش حضار، ارتباط ایمیل شما از این ردیف قطع می‌شود و اگر قبلاً صورت‌جلسه را تایید کرده باشید، تاییدیه شما حذف خواهد شد (نام نوشته‌شده دیگر هیچ ارتباطی با ایمیل و تاییدیه شما نخواهد داشت). ادامه می‌دهید؟
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={selfBusy}
                          onClick={() => void handleSelfUnlink()}
                          className="inline-flex items-center gap-1 rounded bg-red-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                        >
                          {selfBusy && <Loader2 className="w-3 h-3 animate-spin" />}
                          بله، خروج از حضار و حذف تاییدیه
                        </button>
                        <button
                          type="button"
                          disabled={selfBusy}
                          onClick={() => setConfirmUnlinkSelf(false)}
                          className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          انصراف
                        </button>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="rounded-md border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600">
                  این صورت‌جلسه بسته شده است؛ مشخصات و تاییدیه ایمیل شما روی صورت‌جلسه به‌صورت دائم باقی می‌ماند.
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Group & Participants Assignment */}
      <section
        id="editor-section-group"
        className="border border-slate-200 bg-white rounded-lg p-4 space-y-3 scroll-mt-4"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-blue-700" />
            <h3 className="text-sm font-bold text-slate-900">اعضا گروه</h3>
          </div>
          {onNavigateToGroups && canEditAccessList && (
            <button
              type="button"
              onClick={onNavigateToGroups}
              className="text-[11px] font-semibold text-blue-700 hover:text-blue-900 whitespace-nowrap"
            >
              مدیریت گروه‌ها
            </button>
          )}
        </div>

        {!isAuthenticated ? (
          <p className="text-[11px] text-slate-600 leading-relaxed">
            برای انتخاب گروه و دعوت اعضا با ایمیل به صورت‌جلسه، از دکمه «ورود با گوگل» در بالای صفحه وارد شوید.
          </p>
        ) : (
          <fieldset
            disabled={!canEditAccessList}
            className={`space-y-3 ${!canEditAccessList ? 'opacity-75' : ''}`}
          >
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                انتخاب گروه جلسه
              </label>
              <select
                value={collabSettings.groupId}
                onChange={(e) => handleSelectGroup(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs focus:border-blue-600 focus:outline-none disabled:bg-slate-100"
              >
                <option value="">انتخاب دستی اعضا (بدون گروه)</option>
                {collabSettings.groupId &&
                  !groups.some((g) => g.id === collabSettings.groupId) && (
                    <option value={collabSettings.groupId}>
                      {toPersianDigits(collabSettings.groupName || 'گروه ثبت‌شده')}
                    </option>
                  )}
                {groups.map((grp) => (
                  <option key={grp.id} value={grp.id}>
                    {toPersianDigits(grp.name)} ({toPersianDigits(grp.members.length)} عضو)
                  </option>
                ))}
              </select>

              {(() => {
                const currentGroupId = (collabSettings.groupId || '').trim();
                const persistedGroupId = (savedGroupId || '').trim();
                const hasPendingGroupChange = currentGroupId !== persistedGroupId;
                const selectedGroupObj =
                  groups.find((g) => g.id === currentGroupId) || null;

                if (!canEditAccessList) {
                  return !isClosed ? (
                    <p className="text-[10.5px] text-amber-800 mt-1.5 leading-relaxed">
                      تغییر گروه و اعضای دارای دسترسی فقط در اختیار دبیر جلسه است.
                    </p>
                  ) : null;
                }

                return (
                  <div className="mt-2 space-y-1.5">
                    {(hasPendingGroupChange || (hasUnsavedChanges && onSaveChanges)) &&
                      onSaveChanges && (
                        <div className="rounded-md border border-blue-200 bg-blue-50/70 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] text-blue-950 leading-relaxed">
                            {hasPendingGroupChange
                              ? currentGroupId
                                ? `گروه «${toPersianDigits(collabSettings.groupName || selectedGroupObj?.name || 'انتخاب‌شده')}» انتخاب شد. برای اطلاق نهایی به این صورت‌جلسه، ذخیره کنید.`
                                : 'حذف گروه از این صورت‌جلسه انتخاب شد. برای ثبت نهایی، ذخیره کنید.'
                              : 'تغییرات بخش اعضا و گروه هنوز ذخیره نشده است.'}
                          </span>
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => void onSaveChanges()}
                            className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap shrink-0"
                          >
                            {isSaving ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : justSaved ? (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            ) : (
                              <Save className="w-3.5 h-3.5" />
                            )}
                            {isSaving
                              ? 'در حال ذخیره...'
                              : justSaved
                                ? 'ذخیره شد'
                                : 'ذخیره تغییرات'}
                          </button>
                        </div>
                      )}

                    {!hasPendingGroupChange && persistedGroupId && (
                      <div className="rounded-md border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] text-emerald-900">
                        <span className="inline-flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                          <span>
                            گروه ثبت‌شده روی این صورت‌جلسه:{' '}
                            <strong>
                              «{toPersianDigits(savedGroupName || collabSettings.groupName || 'گروه')}»
                            </strong>
                          </span>
                        </span>
                      </div>
                    )}

                    {(isSharedSaved || Boolean(activeFileId)) &&
                      selectedGroupObj &&
                      onApplyTemplateConfig && (
                        <div className="flex items-center justify-between gap-2 pt-0.5">
                          <span className="text-[10px] text-slate-500">
                            قالب و سربرگ فعلی صورت‌جلسه حفظ شده است.
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              onApplyTemplateConfig(
                                selectedGroupObj.defaultTemplateConfig || DEFAULT_TEMPLATE_CONFIG
                              )
                            }
                            className="text-[10.5px] font-semibold text-blue-700 hover:text-blue-900 whitespace-nowrap"
                          >
                            اعمال قالب پیش‌فرض این گروه
                          </button>
                        </div>
                      )}
                  </div>
                );
              })()}

              <p className="text-[10px] text-slate-500 mt-1.5 leading-relaxed">
                دبیر جلسه دسترسی دعوت اعضا، مدیریت لینک اشتراک‌گذاری، تطابق ایمیل با حضار، انتقال نقش دبیر و بستن نهایی را دارد.
              </p>
            </div>

            {canEditAccessList && (
              <div className="space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={participantNameInput}
                    onChange={(e) => handlePersianDigitInput(e, setParticipantNameInput)}
                    placeholder="نام عضو اضافه (اختیاری)"
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
                  />
                  <div className="flex items-center gap-1.5">
                    <input
                      type="email"
                      dir="ltr"
                      value={participantEmailInput}
                      onChange={(e) => setParticipantEmailInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddParticipant();
                        }
                      }}
                      placeholder="member@gmail.com"
                      className="flex-1 min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-left focus:border-blue-600 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleAddParticipant}
                      className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      افزودن
                    </button>
                  </div>
                </div>
                {participantError && (
                  <div className="text-[11px] text-red-700">{participantError}</div>
                )}
              </div>
            )}

            <div className="rounded-md border border-slate-200 bg-white px-3 py-2 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-600">
                <span className="font-semibold text-slate-800">
                  افراد دارای دسترسی ({toPersianDigits(effectiveParticipants.length)} نفر)
                </span>
                {canManageAttendance && effectiveParticipants.length > 0 && (
                  <button
                    type="button"
                    onClick={handleSyncParticipantsToSignatoriesAndAttendees}
                    className="text-[11px] font-semibold text-blue-700 hover:text-blue-900"
                  >
                    درج در حاضرین و امضاکنندگان
                  </button>
                )}
              </div>
              {transferError && (
                <div className="rounded border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-800">
                  {transferError}
                </div>
              )}
              <div className="divide-y divide-slate-100">
                {effectiveParticipants.map((p) => {
                  const isMe = p.email === normalizedMyEmail;
                  const isSecretaryRow = Boolean(
                    normalizedSecretaryEmail && p.email === normalizedSecretaryEmail
                  );
                  const isEditor = !isSecretaryRow && editorEmailSet.has(p.email);
                  const isCommenter = !isSecretaryRow && !isEditor && commenterEmailSet.has(p.email);
                  const canRemove = canEditAccessList && !isMe && !isSecretaryRow;
                  const canTransferToThis =
                    isCurrentUserSecretary &&
                    isSharedSaved &&
                    !isClosed &&
                    Boolean(onTransferSecretary) &&
                    !isMe &&
                    !isSecretaryRow &&
                    savedParticipantSet.has(p.email);
                  const isConfirmingTransfer = confirmTransferEmail === p.email;
                  const isTransferringThis = transferringEmail === p.email;

                  return (
                    <div key={p.email} className="py-1.5 space-y-1.5 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-medium text-slate-800 truncate">
                            {p.name || p.email}
                          </span>
                          {isSecretaryRow ? (
                            <span className="text-blue-700 font-semibold shrink-0">
                              {isMe ? '(دبیر جلسه / شما)' : '(دبیر جلسه)'}
                            </span>
                          ) : isEditor ? (
                            <span className="text-emerald-700 font-semibold shrink-0">
                              {isMe ? '(ویرایشگر / شما)' : '(ویرایشگر)'}
                            </span>
                          ) : isCommenter ? (
                            <span className="text-sky-700 font-semibold shrink-0">
                              {isMe ? '(ثبت نظر / شما)' : '(ثبت نظر)'}
                            </span>
                          ) : (
                            <span className="text-slate-500 font-medium shrink-0">
                              {isMe ? '(مشاهده‌گر / شما)' : '(مشاهده‌گر)'}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span dir="ltr" className="text-slate-400">
                            {p.email}
                          </span>
                          {canTransferToThis && !isConfirmingTransfer && (
                            <button
                              type="button"
                              disabled={transferringEmail !== null}
                              onClick={() => {
                                setTransferError(null);
                                setConfirmTransferEmail(p.email);
                              }}
                              title="انتقال نقش دبیر به این عضو"
                              className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50/70 px-1.5 py-0.5 text-[10px] font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap"
                            >
                              <ArrowLeftRight className="w-3 h-3" />
                              انتقال دبیر
                            </button>
                          )}
                          {canRemove && (
                            <button
                              type="button"
                              aria-label="حذف دسترسی"
                              onClick={() => handleRemoveParticipant(p.email)}
                              className="text-slate-400 hover:text-red-600"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {isConfirmingTransfer && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-blue-200 bg-blue-50/70 px-2.5 py-1.5">
                          <span className="text-[10.5px] text-blue-950 leading-relaxed">
                            نقش دبیر جلسه به «{toPersianDigits(p.name || p.email)}» منتقل شود؟ پس از انتقال، اختیارات دبیر (بستن صورت‌جلسه و اشتراک‌گذاری) در اختیار ایشان خواهد بود.
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={isTransferringThis}
                              onClick={() => void handleConfirmTransferSecretary(p.email)}
                              className="inline-flex items-center gap-1 rounded bg-blue-700 px-2 py-0.5 text-[10.5px] font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                            >
                              {isTransferringThis && <Loader2 className="w-3 h-3 animate-spin" />}
                              تایید انتقال
                            </button>
                            <button
                              type="button"
                              disabled={isTransferringThis}
                              onClick={() => setConfirmTransferEmail(null)}
                              className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[10.5px] font-medium text-slate-700 hover:bg-slate-50"
                            >
                              انصراف
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </fieldset>
        )}
      </section>

      {/* Attendees & Signatories with Non-Destructive Email Matching */}
      <section
        id="editor-section-attendees"
        className={`rounded-lg border p-4 space-y-3 transition-all duration-300 scroll-mt-4 ${
          isAttendeesHighlighted
            ? 'border-blue-500 ring-2 ring-blue-500/30 bg-blue-50/25 shadow-sm'
            : 'border-slate-200 bg-white'
        }`}
      >
        <div id="editor-section-signatories" className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              حاضرین، غایبین، با تأخیر و تطابق ایمیل
            </h3>
            <p className="text-[10.5px] text-slate-500 mt-0.5">
              تطابق ایمیل تنها ارتباط فرد با حساب کاربری را برقرار می‌کند و نام یا سمت نوشته‌شده را تغییر نمی‌دهد.
            </p>
          </div>
          {canManageAttendance && (
            <button
              type="button"
              onClick={() =>
                updateField('attendees', [
                  ...data.attendees,
                  {
                    id: makeId('att'),
                    name: '',
                    role: 'عضو جلسه',
                    status: 'present',
                    present: true,
                    isSignatory: false,
                  },
                ])
              }
              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-900 shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              افزودن فرد
            </button>
          )}
        </div>

        {!canManageAttendance && !isClosed && isSharedSaved && (
          <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600 flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <span>
              تغییر وضعیت حضور و غیاب (حاضر، با تأخیر، غایب) و تطابق ایمیل حضار فقط توسط دبیر جلسه انجام می‌شود.
            </span>
          </div>
        )}

        <fieldset
          disabled={!canManageAttendance}
          className={`space-y-2.5 ${!canManageAttendance ? 'opacity-80' : ''}`}
        >
          {data.attendees.map((att, idx) => {
            const currentStatus = att.status || (att.present !== false ? 'present' : 'absent');
            const linkedEmail = normalizeEmail(att.email || '');
            const usedEmailsByOtherRows = new Set(
              data.attendees
                .filter((_, i) => i !== idx)
                .map((a) => normalizeEmail(a.email || ''))
                .filter(Boolean)
            );
            const isConfirmedLink = Boolean(linkedEmail && att.attendanceConfirmed !== false);
            const isPendingLink = Boolean(linkedEmail && att.attendanceConfirmed === false);
            const feedbackText = linkedEmail ? confirmEmailFeedback[linkedEmail] : '';

            return (
              <div
                key={att.id}
                className="rounded-md border border-slate-200 bg-slate-50/60 p-2.5 space-y-2"
              >
                {/* Attendee Name & Role */}
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    placeholder="نام و نام خانوادگی"
                    value={att.name}
                    onChange={(e) =>
                      handlePersianDigitInput(e, (val) => {
                        const next = [...data.attendees];
                        next[idx] = { ...att, name: val };
                        updateField('attendees', next);
                      })
                    }
                    className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
                  />
                  <input
                    type="text"
                    placeholder="سمت (مثلاً رئیس جلسه، دبیر...)"
                    value={att.role || ''}
                    onChange={(e) =>
                      handlePersianDigitInput(e, (val) => {
                        const next = [...data.attendees];
                        next[idx] = { ...att, role: val };
                        updateField('attendees', next);
                      })
                    }
                    className="w-36 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
                  />
                  {canManageAttendance && (
                    <button
                      type="button"
                      aria-label="حذف"
                      onClick={() =>
                        updateField(
                          'attendees',
                          data.attendees.filter((a) => a.id !== att.id)
                        )
                      }
                      className="p-1.5 text-slate-400 hover:text-red-600 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {/* Explicit Email Matching Row (NEVER overwrites att.name or att.role) */}
                {effectiveParticipants.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-slate-200/70 text-[11px]">
                    <span className="inline-flex items-center gap-1 text-slate-600 font-medium shrink-0">
                      <Link2 className="w-3.5 h-3.5 text-blue-700" />
                      تطابق ایمیل:
                    </span>
                    <select
                      aria-label="تطابق ایمیل عضو"
                      value={linkedEmail}
                      onChange={(e) => {
                        const selectedEmail = normalizeEmail(e.target.value);
                        const next = [...data.attendees];
                        if (!selectedEmail) {
                          next[idx] = {
                            ...att,
                            email: '',
                            attendanceConfirmed: false,
                          };
                        } else {
                          const isSameEmail = selectedEmail === linkedEmail;
                          const isSelf = selectedEmail === normalizedMyEmail;
                          next[idx] = {
                            ...att,
                            email: selectedEmail,
                            attendanceConfirmed: isSameEmail
                              ? att.attendanceConfirmed
                              : isSelf
                                ? true
                                : false,
                          };
                        }
                        updateField('attendees', next);
                      }}
                      className="flex-1 min-w-[170px] rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-800 focus:border-blue-600 focus:outline-none disabled:bg-slate-100"
                    >
                      <option value="">بدون اتصال به ایمیل</option>
                      {effectiveParticipants.map((p) => {
                        const disabledByOther = usedEmailsByOtherRows.has(p.email);
                        return (
                          <option
                            key={p.email}
                            value={p.email}
                            disabled={disabledByOther}
                          >
                            {p.name ? `${p.name} — ${p.email}` : p.email}
                            {disabledByOther ? ' (متصل به فرد دیگر)' : ''}
                          </option>
                        );
                      })}
                      {linkedEmail &&
                        !effectiveParticipants.some((p) => p.email === linkedEmail) && (
                          <option value={linkedEmail}>{linkedEmail}</option>
                        )}
                    </select>

                    {isConfirmedLink && (
                      <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800 shrink-0">
                        <CheckCircle2 className="w-3 h-3" />
                        متصل و تایید شده
                      </span>
                    )}
                    {isPendingLink && (
                      <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800 shrink-0">
                        <Clock className="w-3 h-3" />
                        در انتظار تایید حضور
                      </span>
                    )}
                    {linkedEmail &&
                      approvedEmailSet.has(linkedEmail) &&
                      (!savedAttendeeByEmail.get(linkedEmail) ||
                        getNormalizedAttendanceStatus(savedAttendeeByEmail.get(linkedEmail)) ===
                          currentStatus) && (
                        <span className="inline-flex items-center gap-1 rounded bg-blue-100 px-2 py-0.5 text-[10px] font-bold text-blue-800 shrink-0">
                          <ShieldCheck className="w-3 h-3" />
                          صورت‌جلسه را تایید کرده
                        </span>
                      )}
                    {isPendingLink &&
                      canManageAttendance &&
                      isSharedSaved &&
                      onSendAttendeeConfirmEmail &&
                      linkedEmail !== normalizedMyEmail && (
                        <button
                          type="button"
                          disabled={sendingConfirmEmailFor === linkedEmail}
                          onClick={() =>
                            void handleSendRowConfirmEmail(linkedEmail, att.name || linkedEmail)
                          }
                          className="inline-flex items-center gap-1 rounded border border-blue-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50 shrink-0"
                        >
                          {sendingConfirmEmailFor === linkedEmail ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Mail className="w-3 h-3" />
                          )}
                          ارسال ایمیل تایید
                        </button>
                      )}
                  </div>
                )}

                {feedbackText && (
                  <div className="text-[10.5px] text-blue-800 bg-blue-50/70 rounded px-2 py-1">
                    {feedbackText}
                  </div>
                )}

                {/* Attendance Status (Secretary-only) & Signatory (present & late only) */}
                {(() => {
                  const savedAttMatch = linkedEmail
                    ? savedAttendeeByEmail.get(linkedEmail)
                    : undefined;
                  const savedAttStatus = savedAttMatch
                    ? getNormalizedAttendanceStatus(savedAttMatch)
                    : null;
                  const hasApprovedBefore = Boolean(linkedEmail && approvedEmailSet.has(linkedEmail));
                  const hasPendingInvalidatingStatusChange = Boolean(
                    hasApprovedBefore && savedAttStatus && savedAttStatus !== currentStatus
                  );

                  const applyStatusChange = (targetStatus: 'present' | 'late' | 'absent') => {
                    const next = [...data.attendees];
                    const returnedToSavedStatus = Boolean(
                      savedAttMatch && savedAttStatus === targetStatus
                    );
                    next[idx] = {
                      ...att,
                      status: targetStatus,
                      present: targetStatus !== 'absent',
                      isSignatory: targetStatus === 'absent' ? false : Boolean(att.isSignatory),
                      attendanceConfirmed: linkedEmail
                        ? returnedToSavedStatus
                          ? savedAttMatch?.attendanceConfirmed !== false
                          : savedAttStatus && savedAttStatus !== targetStatus
                            ? false
                            : att.attendanceConfirmed
                        : false,
                    };
                    updateField('attendees', next);
                  };

                  const requestStatusChange = (targetStatus: 'present' | 'late' | 'absent') => {
                    if (targetStatus === currentStatus) return;
                    if (
                      hasApprovedBefore &&
                      savedAttStatus &&
                      targetStatus !== savedAttStatus &&
                      currentStatus === savedAttStatus
                    ) {
                      setPendingStatusChange({
                        attendeeId: att.id,
                        attendeeIndex: idx,
                        targetStatus,
                        fromStatusLabel: getAttendanceStatusLabel(savedAttStatus),
                        toStatusLabel: getAttendanceStatusLabel(targetStatus),
                        attendeeName: toPersianDigits(att.name || linkedEmail || 'این عضو'),
                      });
                      return;
                    }
                    setPendingStatusChange((prev) =>
                      prev?.attendeeId === att.id ? null : prev
                    );
                    applyStatusChange(targetStatus);
                  };

                  const isPendingPromptForThisRow = pendingStatusChange?.attendeeId === att.id;

                  return (
                    <div className="space-y-2 pt-1 border-t border-slate-200/60">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] font-medium text-slate-600">وضعیت حضور:</span>
                          <button
                            type="button"
                            onClick={() => requestStatusChange('present')}
                            className={`px-2.5 py-1 rounded text-[11px] font-medium border transition-colors ${
                              currentStatus === 'present'
                                ? 'border-emerald-500 bg-emerald-100 text-emerald-900 font-bold'
                                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            حاضر
                          </button>
                          <button
                            type="button"
                            onClick={() => requestStatusChange('late')}
                            className={`px-2.5 py-1 rounded text-[11px] font-medium border transition-colors ${
                              currentStatus === 'late'
                                ? 'border-amber-500 bg-amber-100 text-amber-900 font-bold'
                                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            با تأخیر
                          </button>
                          <button
                            type="button"
                            onClick={() => requestStatusChange('absent')}
                            className={`px-2.5 py-1 rounded text-[11px] font-medium border transition-colors ${
                              currentStatus === 'absent'
                                ? 'border-red-500 bg-red-100 text-red-900 font-bold'
                                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            غایب
                          </button>
                        </div>

                        <label
                          title={
                            currentStatus === 'absent'
                              ? 'فقط اعضای حاضر و با تأخیر می‌توانند امضاکننده سند باشند'
                              : 'نمایش نام این عضو در بخش امضاکنندگان سند'
                          }
                          className={`flex items-center gap-1.5 text-[11px] font-medium select-none ${
                            currentStatus === 'absent'
                              ? 'text-slate-400 cursor-not-allowed'
                              : 'text-slate-800 cursor-pointer'
                          }`}
                        >
                          <input
                            type="checkbox"
                            disabled={!canManageAttendance || currentStatus === 'absent'}
                            checked={currentStatus !== 'absent' && Boolean(att.isSignatory)}
                            onChange={(e) => {
                              if (currentStatus === 'absent') return;
                              const next = [...data.attendees];
                              next[idx] = { ...att, isSignatory: e.target.checked };
                              updateField('attendees', next);
                            }}
                            className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 disabled:opacity-50"
                          />
                          <span>
                            امضاکننده سند
                            {currentStatus === 'absent' ? ' (فقط حضار)' : ''}
                          </span>
                        </label>
                      </div>

                      {isPendingPromptForThisRow && pendingStatusChange && (
                        <div className="rounded-md border border-amber-300 bg-amber-50 p-2.5 space-y-2 text-[11px] text-amber-950">
                          <div className="flex items-start gap-2 leading-relaxed">
                            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                            <span>
                              <strong>«{pendingStatusChange.attendeeName}»</strong> قبلاً این صورت‌جلسه را تایید کرده است. تغییر وضعیت حضور از{' '}
                              <strong>«{pendingStatusChange.fromStatusLabel}»</strong> به{' '}
                              <strong>«{pendingStatusChange.toStatusLabel}»</strong> باعث{' '}
                              <strong>لغو تاییدیه فعلی این کاربر</strong> خواهد شد و پس از ذخیره، کاربر باید مجدداً وضعیت حضور و صورت‌جلسه را تایید کند. ادامه می‌دهید؟
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                const target = pendingStatusChange.targetStatus;
                                setPendingStatusChange(null);
                                applyStatusChange(target);
                              }}
                              className="rounded bg-amber-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-800"
                            >
                              بله، وضعیت تغییر کند
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingStatusChange(null)}
                              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                            >
                              انصراف
                            </button>
                          </div>
                        </div>
                      )}

                      {!isPendingPromptForThisRow && hasPendingInvalidatingStatusChange && (
                        <div className="rounded border border-amber-300 bg-amber-50/90 px-2.5 py-1.5 text-[10.5px] text-amber-900 flex items-center gap-1.5 leading-relaxed">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                          <span>
                            تغییر وضعیت این کاربر با ذخیره صورت‌جلسه باعث لغو تاییدیه قبلی ایشان می‌شود و کاربر باید مجدداً وضعیت خود و صورت‌جلسه را تایید کند.
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            );
          })}
        </fieldset>
      </section>
    </div>
  );
};
