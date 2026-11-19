import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  Check,
  FileUp,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  AlertCircle,
  CheckCircle2,
  Crown,
  Lock,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import mammoth from 'mammoth';
import type { EditableSectionKey } from './DocumentPreview';
import { JalaliDatePicker } from './JalaliDatePicker';
import type {
  DecisionStatus,
  MeetingGroup,
  MeetingMinutesData,
  ParticipantInfo,
} from '../types/minutes';
import { SAMPLE_RAW_NOTE } from '../data/presets';
import { isValidEmailFormat, normalizeEmail } from '../firebase/schemas';
import {
  handlePersianDigitInput,
  normalizeMeetingMinutesDigits,
  toPersianDigits,
} from '../utils/persianNumbers';

export type SmartConvertTopicId =
  | 'metadata'
  | 'attendees'
  | 'agenda'
  | 'summary'
  | 'resolutions'
  | 'decisions'
  | 'nextMeeting';

export const SMART_CONVERT_TOPICS: Array<{
  id: SmartConvertTopicId;
  label: string;
}> = [
  { id: 'metadata', label: 'اطلاعات صورت‌جلسه' },
  { id: 'attendees', label: 'حاضرین و امضاکنندگان' },
  { id: 'agenda', label: 'دستور جلسه' },
  { id: 'summary', label: 'شرح مذاکرات' },
  { id: 'resolutions', label: 'مصوبات' },
  { id: 'decisions', label: 'پیگیری اقدامات' },
  { id: 'nextMeeting', label: 'جلسه بعدی و توضیحات' },
];

export interface MinutesCollabSettings {
  groupId: string;
  groupName: string;
  chairpersonEmail: string;
  chairpersonName: string;
  participants: ParticipantInfo[];
}

interface ContentEditorPanelProps {
  data: MeetingMinutesData;
  organizationName: string;
  onChange: (next: MeetingMinutesData) => void;
  isAuthenticated: boolean;
  currentUserEmail: string;
  currentUserName: string;
  groups: MeetingGroup[];
  collabSettings: MinutesCollabSettings;
  onCollabChange: (next: MinutesCollabSettings) => void;
  isReadOnly?: boolean;
  isClosed?: boolean;
  closedAtLabel?: string;
  closedByName?: string;
  onNavigateToGroups?: () => void;
  renderLivePreview?: (onEditSection: (section: EditableSectionKey) => void) => React.ReactNode;
  externalJumpRequest?: { section: EditableSectionKey; nonce: number } | null;
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export const ContentEditorPanel: React.FC<ContentEditorPanelProps> = ({
  data,
  organizationName,
  onChange,
  isAuthenticated,
  currentUserEmail,
  currentUserName,
  groups,
  collabSettings,
  onCollabChange,
  isReadOnly = false,
  isClosed = false,
  closedAtLabel = '',
  closedByName = '',
  onNavigateToGroups,
  renderLivePreview,
  externalJumpRequest,
}) => {
  const hasAnyContent = Boolean(
    data.title.trim() ||
      data.summary.trim() ||
      (data.agendaItems && data.agendaItems.length > 0) ||
      (data.resolutions && data.resolutions.length > 0) ||
      (data.decisions && data.decisions.length > 0) ||
      (data.attendees && data.attendees.length > 0)
  );
  const [showFullEditor, setShowFullEditor] = useState<boolean>(hasAnyContent);
  const [highlightedSection, setHighlightedSection] = useState<EditableSectionKey | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const scrollAnimFrameRef = useRef<number | null>(null);
  const [rawText, setRawText] = useState('');
  const [selectedSmartTopics, setSelectedSmartTopics] = useState<SmartConvertTopicId[]>(
    () => SMART_CONVERT_TOPICS.map((t) => t.id)
  );
  const [smartConvertMode, setSmartConvertMode] = useState<'append' | 'replace'>('append');
  const [isParsing, setIsParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [parseSuccess, setParseSuccess] = useState<string | null>(null);
  const [participantEmailInput, setParticipantEmailInput] = useState('');
  const [participantNameInput, setParticipantNameInput] = useState('');
  const [participantError, setParticipantError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setShowFullEditor(hasAnyContent);
  }, [hasAnyContent]);

  const toggleSmartTopic = (topicId: SmartConvertTopicId) => {
    setSelectedSmartTopics((prev) =>
      prev.includes(topicId) ? prev.filter((id) => id !== topicId) : [...prev, topicId]
    );
  };

  const smoothScrollToElement = (
    el: HTMLElement,
    align: 'start' | 'center' = 'start',
    duration = 540
  ) => {
    if (scrollAnimFrameRef.current) {
      window.cancelAnimationFrame(scrollAnimFrameRef.current);
      scrollAnimFrameRef.current = null;
    }

    const editorScroll = el.closest<HTMLElement>('.editor-panel-scroll');
    const canvasScroll =
      el.closest<HTMLElement>('.print-canvas-scroll') ||
      document.querySelector<HTMLElement>('.print-canvas-scroll');

    const scrollContainer =
      editorScroll && editorScroll.scrollHeight > editorScroll.clientHeight + 4
        ? editorScroll
        : canvasScroll && canvasScroll.scrollHeight > canvasScroll.clientHeight + 4
          ? canvasScroll
          : null;

    const useContainer = Boolean(scrollContainer);

    const startScrollTop =
      useContainer && scrollContainer
        ? scrollContainer.scrollTop
        : window.scrollY || document.documentElement.scrollTop || 0;

    const elRect = el.getBoundingClientRect();
    let targetScrollTop = startScrollTop;

    if (useContainer && scrollContainer) {
      const containerRect = scrollContainer.getBoundingClientRect();
      const relativeTop = elRect.top - containerRect.top + scrollContainer.scrollTop;
      const offset =
        align === 'center'
          ? Math.max(
              20,
              (scrollContainer.clientHeight -
                Math.min(elRect.height, scrollContainer.clientHeight * 0.7)) /
                2
            )
          : 20;
      const maxScroll = Math.max(0, scrollContainer.scrollHeight - scrollContainer.clientHeight);
      targetScrollTop = Math.min(maxScroll, Math.max(0, relativeTop - offset));
    } else {
      const relativeTop = elRect.top + startScrollTop;
      const offset =
        align === 'center'
          ? Math.max(
              24,
              (window.innerHeight - Math.min(elRect.height, window.innerHeight * 0.7)) / 2
            )
          : 72;
      const maxScroll = Math.max(
        0,
        (document.documentElement.scrollHeight || document.body.scrollHeight) - window.innerHeight
      );
      targetScrollTop = Math.min(maxScroll, Math.max(0, relativeTop - offset));
    }

    const distance = targetScrollTop - startScrollTop;
    if (Math.abs(distance) < 3) {
      return;
    }

    const startTime = performance.now();
    const easeInOutCubic = (t: number) =>
      t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

    const step = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / duration);
      const eased = easeInOutCubic(progress);
      const nextTop = startScrollTop + distance * eased;

      if (useContainer && scrollContainer) {
        scrollContainer.scrollTop = nextTop;
      } else {
        window.scrollTo({ top: nextTop, behavior: 'auto' });
      }

      if (progress < 1) {
        scrollAnimFrameRef.current = window.requestAnimationFrame(step);
      } else {
        scrollAnimFrameRef.current = null;
      }
    };

    scrollAnimFrameRef.current = window.requestAnimationFrame(step);
  };

  const scrollToLivePreview = () => {
    const el = document.getElementById('live-preview-section');
    if (el) {
      smoothScrollToElement(el, 'start', 520);
    }
  };

  const handleJumpToSection = (sectionKey: EditableSectionKey) => {
    setShowFullEditor(true);
    setHighlightedSection(sectionKey);

    if (highlightTimerRef.current) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedSection(null);
    }, 2400);

    window.setTimeout(() => {
      const targetId =
        sectionKey === 'signatories'
          ? 'editor-section-attendees'
          : `editor-section-${sectionKey}`;
      const el = document.getElementById(targetId);
      if (el) {
        smoothScrollToElement(el, 'center', 540);
        const focusable = el.querySelector<HTMLElement>(
          'input:not([type="hidden"]):not([type="file"]):not([type="checkbox"]), textarea, select'
        );
        if (focusable) {
          focusable.focus({ preventScroll: true });
        }
      }
    }, 50);
  };

  useEffect(() => {
    if (externalJumpRequest) {
      handleJumpToSection(externalJumpRequest.section);
    }
  }, [externalJumpRequest]);

  const getSectionCardClass = (keys: EditableSectionKey[]) => {
    const isHighlighted = highlightedSection !== null && keys.includes(highlightedSection);
    return `rounded-lg border p-4 space-y-3 transition-all duration-300 ${
      isHighlighted
        ? 'border-blue-500 ring-2 ring-blue-500/30 bg-blue-50/25 shadow-sm'
        : 'border-slate-200 bg-white'
    }`;
  };

  const renderBackToPreviewBtn = () => (
    <button
      type="button"
      onClick={scrollToLivePreview}
      className="lg:hidden inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-600 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 transition-colors"
    >
      <ArrowUp className="w-3 h-3" />
      <span>پیش‌نمایش زنده</span>
    </button>
  );

  const normalizedMyEmail = normalizeEmail(currentUserEmail);
  const myDisplayName = toPersianDigits(currentUserName || normalizedMyEmail || 'خودم');

  const effectiveParticipants: ParticipantInfo[] = React.useMemo(() => {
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
    const chairEm = normalizeEmail(collabSettings.chairpersonEmail);
    if (chairEm && !map.has(chairEm)) {
      map.set(chairEm, {
        email: chairEm,
        name: toPersianDigits(collabSettings.chairpersonName || chairEm),
      });
    }
    return Array.from(map.values());
  }, [
    collabSettings.participants,
    collabSettings.chairpersonEmail,
    collabSettings.chairpersonName,
    normalizedMyEmail,
    myDisplayName,
  ]);

  const selectedChairEmail =
    normalizeEmail(collabSettings.chairpersonEmail) || normalizedMyEmail;

  const handleSelectGroup = (groupId: string) => {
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

    const nextChairEmail =
      found.defaultChairpersonEmail ||
      normalizeEmail(collabSettings.chairpersonEmail) ||
      normalizedMyEmail;
    const chairMember = found.members.find(
      (m) => normalizeEmail(m.email) === nextChairEmail
    );
    const nextChairName = toPersianDigits(
      chairMember?.name ||
        (nextChairEmail === normalizedMyEmail ? myDisplayName : data.chairperson) ||
        nextChairEmail
    );

    onCollabChange({
      groupId: found.id,
      groupName: found.name,
      chairpersonEmail: nextChairEmail,
      chairpersonName: nextChairName,
      participants: found.members.map((m) => ({
        email: normalizeEmail(m.email),
        name: toPersianDigits(m.name || ''),
      })),
    });

    if (nextChairName) {
      onChange({
        ...data,
        chairperson: nextChairName,
        secretary: data.secretary || myDisplayName,
      });
    }
  };

  const handleSelectChairperson = (emailVal: string) => {
    const email = normalizeEmail(emailVal);
    const matched = effectiveParticipants.find((p) => p.email === email);
    const nextName = toPersianDigits(
      matched?.name || (email === normalizedMyEmail ? myDisplayName : email)
    );
    onCollabChange({
      ...collabSettings,
      chairpersonEmail: email,
      chairpersonName: nextName,
      participants: effectiveParticipants,
    });
    onChange({
      ...data,
      chairperson: nextName,
    });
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
    if (target === normalizedMyEmail || target === selectedChairEmail) return;
    onCollabChange({
      ...collabSettings,
      participants: effectiveParticipants.filter((p) => p.email !== target),
    });
  };

  const handleSyncParticipantsToSignatoriesAndAttendees = () => {
    const existingAttMap = new Map(
      data.attendees.map((a) => [toPersianDigits(a.name).trim(), a])
    );
    const nextAttendees = effectiveParticipants.map((p) => {
      const displayName = toPersianDigits(p.name || p.email);
      const existing = existingAttMap.get(displayName);
      if (existing) return existing;
      const isChair = p.email === selectedChairEmail;
      return {
        id: makeId('att'),
        name: displayName,
        role: isChair ? 'رئیس جلسه' : 'عضو جلسه',
        present: true,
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
      const isChair = p.email === selectedChairEmail;
      const isSec = p.email === normalizedMyEmail;
      return {
        id: existing?.id || makeId('sig'),
        name: toPersianDigits(existing?.name || p.name || p.email),
        role: existing?.role || (isChair ? 'رئیس جلسه' : isSec ? 'دبیر جلسه' : 'عضو'),
        email: p.email,
      };
    });

    onChange({
      ...data,
      attendees: nextAttendees,
      signatories: nextSignatories,
    });
  };

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParseError(null);
    setParseSuccess(null);

    try {
      const ext = file.name.split('.').pop()?.toLowerCase();
      if (ext === 'docx') {
        const buffer = await file.arrayBuffer();
        const result = await mammoth.extractRawText({ arrayBuffer: buffer });
        if (!result.value.trim()) {
          setParseError('متنی در فایل Word انتخاب‌شده یافت نشد.');
          return;
        }
        setRawText(toPersianDigits(result.value.trim()));
      } else {
        const text = await file.text();
        setRawText(toPersianDigits(text.trim()));
      }
      setParseSuccess(
        toPersianDigits(`فایل «${file.name}» بارگذاری شد. اکنون دکمه تبدیل هوشمند را بزنید.`)
      );
    } catch {
      setParseError('خواندن فایل با خطا مواجه شد. لطفاً فایل متنی یا .docx معتبر انتخاب کنید.');
    } finally {
      e.target.value = '';
    }
  };

  const handleSmartConvert = async () => {
    if (!rawText.trim()) {
      setParseError('ابتدا متن یا یادداشت‌های جلسه را وارد یا فایل آن را بارگذاری کنید.');
      return;
    }
    if (selectedSmartTopics.length === 0) {
      setParseError('لطفاً حداقل یکی از موضوعات اصلی صورت‌جلسه را برای تبدیل هوشمند انتخاب کنید.');
      return;
    }

    setIsParsing(true);
    setParseError(null);
    setParseSuccess(null);

    try {
      const res = await fetch('/api/parse-minutes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawText,
          organizationName,
          targetSections: selectedSmartTopics,
        }),
      });

      const payload = await res.json();
      if (!res.ok) {
        throw new Error(payload.error || 'خطا در تبدیل صورت‌جلسه');
      }

      const p = payload.data;
      const validStatuses: DecisionStatus[] = ['مصوب', 'در حال پیگیری', 'نیاز به بررسی'];
      const isTopicSelected = (topicId: SmartConvertTopicId) =>
        selectedSmartTopics.includes(topicId);
      const isAppend = smartConvertMode === 'append';

      const parsedAttendees = Array.isArray(p.attendees)
        ? p.attendees
            .filter((a: { name?: string }) => Boolean(a?.name && String(a.name).trim()))
            .map((a: { name?: string; role?: string; present?: boolean }) => ({
              id: makeId('att'),
              name: a.name || '',
              role: a.role || '',
              present: a.present !== false,
            }))
        : [];

      const parsedSignatories = Array.isArray(p.signatories)
        ? p.signatories
            .filter((s: { name?: string }) => Boolean(s?.name && String(s.name).trim()))
            .map((s: { name?: string; role?: string }) => ({
              id: makeId('sig'),
              name: s.name || '',
              role: s.role || '',
            }))
        : [];

      const parsedAgenda = Array.isArray(p.agendaItems)
        ? p.agendaItems
            .map((text: string) => String(text).trim())
            .filter(Boolean)
            .map((text: string) => ({
              id: makeId('ag'),
              text,
            }))
        : [];

      const parsedResolutions = Array.isArray(p.resolutions)
        ? p.resolutions
            .map((text: string) => String(text).trim())
            .filter(Boolean)
            .map((text: string) => ({
              id: makeId('res'),
              text,
            }))
        : [];

      const parsedDecisions = Array.isArray(p.decisions)
        ? p.decisions
            .filter((d: { title?: string }) => Boolean(d?.title && String(d.title).trim()))
            .map(
              (d: { title?: string; owner?: string; deadline?: string; status?: string }) => ({
                id: makeId('dec'),
                title: d.title || '',
                owner: d.owner || '',
                deadline: d.deadline || '',
                status: validStatuses.includes(d.status as DecisionStatus)
                  ? (d.status as DecisionStatus)
                  : ('مصوب' as DecisionStatus),
              })
            )
        : [];

      const nextData: MeetingMinutesData = { ...data };

      if (isTopicSelected('metadata')) {
        if (isAppend) {
          nextData.title = p.title?.trim() || data.title;
          nextData.documentNumber = p.documentNumber?.trim() || data.documentNumber;
          nextData.date = p.date?.trim() || data.date;
          nextData.startTime = p.startTime?.trim() || data.startTime;
          nextData.endTime = p.endTime?.trim() || data.endTime;
          nextData.location = p.location?.trim() || data.location;
          nextData.attachment = p.attachment?.trim() || data.attachment;
          nextData.chairperson = p.chairperson?.trim() || data.chairperson;
          nextData.secretary = p.secretary?.trim() || data.secretary;
        } else {
          nextData.title = p.title || data.title;
          nextData.documentNumber = p.documentNumber ?? '';
          nextData.date = p.date ?? '';
          nextData.startTime = p.startTime ?? '';
          nextData.endTime = p.endTime ?? '';
          nextData.location = p.location ?? '';
          nextData.attachment = p.attachment ?? '';
          nextData.chairperson = p.chairperson ?? '';
          nextData.secretary = p.secretary ?? '';
        }
      }

      if (isTopicSelected('attendees')) {
        if (isAppend) {
          const existingAtt = data.attendees.filter((a) => a.name.trim() !== '');
          const existingSig = data.signatories.filter((s) => s.name.trim() !== '');
          if (parsedAttendees.length > 0) {
            nextData.attendees = [...existingAtt, ...parsedAttendees];
          }
          if (parsedSignatories.length > 0) {
            nextData.signatories = [...existingSig, ...parsedSignatories];
          }
        } else {
          nextData.attendees = parsedAttendees;
          nextData.signatories = parsedSignatories;
        }
      }

      if (isTopicSelected('agenda')) {
        const existingAgenda = data.agendaItems.filter((item) => item.text.trim() !== '');
        nextData.agendaItems = isAppend
          ? [...existingAgenda, ...parsedAgenda]
          : parsedAgenda;
      }

      if (isTopicSelected('summary')) {
        const incomingSummary = (p.summary ?? '').trim();
        if (isAppend) {
          if (incomingSummary) {
            nextData.summary = data.summary.trim()
              ? `${data.summary.trim()}\n\n${incomingSummary}`
              : incomingSummary;
          }
        } else {
          nextData.summary = incomingSummary;
        }
      }

      if (isTopicSelected('resolutions')) {
        const existingRes = data.resolutions.filter((item) => item.text.trim() !== '');
        nextData.resolutions = isAppend
          ? [...existingRes, ...parsedResolutions]
          : parsedResolutions;
      }

      if (isTopicSelected('decisions')) {
        const existingDec = data.decisions.filter((item) => item.title.trim() !== '');
        nextData.decisions = isAppend
          ? [...existingDec, ...parsedDecisions]
          : parsedDecisions;
      }

      if (isTopicSelected('nextMeeting')) {
        const incomingNext = (p.nextMeeting ?? '').trim();
        if (isAppend) {
          if (incomingNext) {
            nextData.nextMeeting = data.nextMeeting.trim()
              ? `${data.nextMeeting.trim()}\n${incomingNext}`
              : incomingNext;
          }
        } else {
          nextData.nextMeeting = incomingNext;
        }
      }

      onChange(normalizeMeetingMinutesDigits(nextData));

      const selectedLabels = SMART_CONVERT_TOPICS.filter((t) =>
        selectedSmartTopics.includes(t.id)
      ).map((t) => t.label);
      setParseSuccess(
        selectedLabels.length === SMART_CONVERT_TOPICS.length
          ? 'متن جلسه با موفقیت در تمام بخش‌های اصلی صورت‌جلسه اعمال شد.'
          : toPersianDigits(
              `تبدیل هوشمند فقط در بخش‌های انتخاب‌شده (${selectedLabels.join('، ')}) اعمال شد.`
            )
      );
      setShowFullEditor(true);
    } catch (err: unknown) {
      setParseError(err instanceof Error ? err.message : 'خطا در ارتباط با سرور');
    } finally {
      setIsParsing(false);
    }
  };

  const updateField = <K extends keyof MeetingMinutesData>(
    key: K,
    value: MeetingMinutesData[K]
  ) => {
    onChange({ ...data, [key]: value });
  };

  return (
    <div className="space-y-6 pb-8">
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
                : 'حالت مشاهده (ویرایش فقط برای دبیر و رئیس جلسه)'}
            </span>
          </div>
          <p className="text-[11px] opacity-90">
            {isClosed
              ? toPersianDigits(
                  `توسط ${closedByName || 'رئیس جلسه'}${closedAtLabel ? ` در تاریخ ${closedAtLabel}` : ''} تایید و بسته شده و دیگر برای هیچ‌کس قابل ویرایش نیست.`
                )
              : 'شما می‌توانید در پیش‌نمایش سمت چپ روی تیترهای اصلی نظر بگذارید و در انتهای صفحه صورت‌جلسه را تایید کنید.'}
          </p>
        </div>
      )}

      {/* 1. Smart Raw-to-Structured Converter */}
      <section
        id="editor-section-converter"
        className="no-print border border-slate-200 bg-slate-50/70 rounded-lg p-4 space-y-3 scroll-mt-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">تبدیل هوشمند یادداشت خام</h3>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setRawText(toPersianDigits(SAMPLE_RAW_NOTE));
                setParseError(null);
              }}
              className="text-xs font-medium text-blue-700 hover:text-blue-900 transition-colors whitespace-nowrap"
            >
              درج متن نمونه
            </button>
            <span className="text-slate-300">|</span>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-slate-950 transition-colors whitespace-nowrap"
            >
              <FileUp className="w-3.5 h-3.5" />
              بارگذاری فایل (.docx / .txt)
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.md,.docx"
              className="hidden"
              onChange={handleFileImport}
            />
          </div>
        </div>

        {/* Main Topics Selection for Smart Conversion */}
        <div className="rounded-md border border-slate-200 bg-white p-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-slate-700">
              بخش‌های فعال جهت استخراج و افزودن هوشمند ({toPersianDigits(selectedSmartTopics.length)} از {toPersianDigits(SMART_CONVERT_TOPICS.length)}):
            </span>
            <div className="flex items-center gap-2 text-[11px]">
              <button
                type="button"
                onClick={() => setSelectedSmartTopics(SMART_CONVERT_TOPICS.map((t) => t.id))}
                className="font-semibold text-blue-700 hover:text-blue-900"
              >
                انتخاب همه
              </button>
              <span className="text-slate-300">|</span>
              <button
                type="button"
                onClick={() => setSelectedSmartTopics([])}
                className="font-medium text-slate-500 hover:text-slate-800"
              >
                حذف همه
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {SMART_CONVERT_TOPICS.map((topic) => {
              const isSelected = selectedSmartTopics.includes(topic.id);
              return (
                <button
                  key={topic.id}
                  type="button"
                  onClick={() => toggleSmartTopic(topic.id)}
                  title={
                    isSelected
                      ? `حذف «${topic.label}» از تبدیل هوشمند`
                      : `افزودن «${topic.label}» به تبدیل هوشمند`
                  }
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] transition-all ${
                    isSelected
                      ? 'border-blue-600 bg-blue-50 text-blue-900 font-bold shadow-2xs'
                      : 'border-slate-200 bg-slate-50 text-slate-500 hover:border-slate-300 hover:text-slate-800 font-medium'
                  }`}
                >
                  {isSelected ? (
                    <Check className="w-3 h-3 text-blue-700 shrink-0" />
                  ) : (
                    <Plus className="w-3 h-3 text-slate-400 shrink-0" />
                  )}
                  <span>{topic.label}</span>
                  {isSelected && (
                    <X className="w-3 h-3 text-blue-500 hover:text-red-600 shrink-0 mr-0.5" />
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 text-[11px]">
            <span className="text-slate-500">
              فقط بخش‌های انتخاب‌شده بالا از روی متن زیر استخراج و تکمیل می‌شوند.
            </span>
            <div className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5">
              <button
                type="button"
                onClick={() => setSmartConvertMode('append')}
                className={`rounded px-2 py-0.5 text-[11px] transition-colors ${
                  smartConvertMode === 'append'
                    ? 'bg-white text-blue-800 font-bold shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                افزودن به موارد فعلی
              </button>
              <button
                type="button"
                onClick={() => setSmartConvertMode('replace')}
                className={`rounded px-2 py-0.5 text-[11px] transition-colors ${
                  smartConvertMode === 'replace'
                    ? 'bg-white text-blue-800 font-bold shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                جایگزینی در بخش انتخابی
              </button>
            </div>
          </div>
        </div>

        <textarea
          value={rawText}
          onChange={(e) => handlePersianDigitInput(e, setRawText)}
          rows={5}
          placeholder="متن جلسه، یادداشت‌های خام، یا موارد مربوط به بخش‌های انتخاب‌شده (مثلاً دستور جلسه، مصوبات یا اقدامات) را اینجا وارد کنید..."
          className="w-full rounded-md border border-slate-300 bg-white px-3 py-2.5 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
        />

        {parseError && (
          <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
            <span>{parseError}</span>
          </div>
        )}

        {parseSuccess && (
          <div className="flex items-start gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
            <span>{parseSuccess}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <button
            type="button"
            disabled={isParsing || selectedSmartTopics.length === 0}
            onClick={handleSmartConvert}
            className="inline-flex items-center justify-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap"
          >
            {isParsing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                در حال ساختاردهی...
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                تبدیل هوشمند در بخش‌های انتخاب‌شده ({toPersianDigits(selectedSmartTopics.length)})
              </>
            )}
          </button>
        </div>
      </section>

      {!showFullEditor ? (
        <div className="no-print rounded-lg border border-dashed border-blue-300 bg-blue-50/60 p-4 text-center space-y-2.5">
          <div className="text-xs font-semibold text-blue-900 leading-relaxed">
            پس از انجام تبدیل هوشمند یادداشت خام فوق، پیش‌نمایش زنده و سایر بخش‌های ویرایش صورت‌جلسه برای شما نمایش داده می‌شوند.
          </div>
          <button
            type="button"
            onClick={() => setShowFullEditor(true)}
            className="inline-flex items-center justify-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors"
          >
            نمایش پیش‌نمایش زنده و ورود به ویرایش کامل
          </button>
        </div>
      ) : (
        <>
          {/* 2. Live Preview Section for non-fullscreen stacked mode (< lg) */}
          {renderLivePreview && (
            <div id="live-preview-section" className="scroll-mt-4">
              {renderLivePreview(handleJumpToSection)}
            </div>
          )}

          {/* 3. Editing Elements (Directly below Smart Converter on desktop, after Live Preview on < lg) */}
          <div className={`no-print space-y-5 pt-1 ${isReadOnly ? 'opacity-75' : ''}`}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
              <div>
                <h2 className="text-sm font-extrabold text-slate-900">
                  بخش‌های ویرایش و تکمیل صورت‌جلسه
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  با کلیک روی آیکون ویرایش کنار هر بخش در پیش‌نمایش زنده، مستقیماً به همان بخش هدایت می‌شوید.
                </p>
              </div>
              {renderBackToPreviewBtn()}
            </div>

              {/* Group, Participants & Chairperson Assignment */}
              <section
                id="editor-section-group"
                className="border border-slate-200 bg-white rounded-lg p-4 space-y-3 scroll-mt-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Users className="w-4 h-4 text-blue-700" />
                    <h3 className="text-sm font-bold text-slate-900">
                      گروه، اعضا و رئیس جلسه
                    </h3>
                  </div>
                <div className="flex items-center gap-2">
                  {onNavigateToGroups && !isReadOnly && (
                    <button
                      type="button"
                      onClick={onNavigateToGroups}
                      className="text-[11px] font-semibold text-blue-700 hover:text-blue-900 whitespace-nowrap"
                    >
                      مدیریت گروه‌ها
                    </button>
                  )}
                  {renderBackToPreviewBtn()}
                </div>
              </div>

              {!isAuthenticated ? (
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  برای انتخاب گروه، دعوت اعضا با ایمیل و تعیین رئیس جلسه جهت بستن صورت‌جلسه، از دکمه «ورود با گوگل» در بالای صفحه وارد شوید.
                </p>
              ) : (
                <fieldset disabled={isReadOnly} className={`space-y-3 ${isReadOnly ? 'opacity-75' : ''}`}>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                        {groups.map((grp) => (
                          <option key={grp.id} value={grp.id}>
                            {toPersianDigits(grp.name)} ({toPersianDigits(grp.members.length)} عضو)
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="flex items-center gap-1 text-xs font-medium text-slate-700 mb-1">
                        <Crown className="w-3.5 h-3.5 text-amber-600" />
                        <span>رئیس جلسه (مجاز به بستن نهایی)</span>
                      </label>
                      <select
                        value={selectedChairEmail}
                        onChange={(e) => handleSelectChairperson(e.target.value)}
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs focus:border-blue-600 focus:outline-none disabled:bg-slate-100"
                      >
                        {effectiveParticipants.map((p) => (
                          <option key={p.email} value={p.email}>
                            {p.email === normalizedMyEmail
                              ? `خودم (${p.name || p.email})`
                              : p.name
                                ? `${p.name} (${p.email})`
                                : p.email}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {!isReadOnly && (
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
                      {!isReadOnly && effectiveParticipants.length > 0 && (
                        <button
                          type="button"
                          onClick={handleSyncParticipantsToSignatoriesAndAttendees}
                          className="text-[11px] font-semibold text-blue-700 hover:text-blue-900"
                        >
                          درج در حاضرین و امضاکنندگان
                        </button>
                      )}
                    </div>
                    <div className="divide-y divide-slate-100">
                      {effectiveParticipants.map((p) => {
                        const isMe = p.email === normalizedMyEmail;
                        const isChair = p.email === selectedChairEmail;
                        const canRemove = !isReadOnly && !isMe && !isChair;
                        return (
                          <div
                            key={p.email}
                            className="py-1 flex items-center justify-between gap-2 text-[11px]"
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="font-medium text-slate-800 truncate">
                                {p.name || p.email}
                              </span>
                              {isChair && (
                                <span className="text-amber-700 font-semibold shrink-0">
                                  (رئیس جلسه)
                                </span>
                              )}
                              {isMe && (
                                <span className="text-blue-700 font-medium shrink-0">
                                  (دبیر / شما)
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span dir="ltr" className="text-slate-400">
                                {p.email}
                              </span>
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
                        );
                      })}
                    </div>
                  </div>
                </fieldset>
              )}
            </section>

      {/* Core Metadata */}
      <section id="editor-section-metadata" className={getSectionCardClass(['metadata'])}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">اطلاعات صورت‌جلسه</h3>
          {renderBackToPreviewBtn()}
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">عنوان صورت‌جلسه</label>
          <input
            type="text"
            value={data.title}
            onChange={(e) => handlePersianDigitInput(e, (val) => updateField('title', val))}
            className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">شماره صورت‌جلسه</label>
            <input
              type="text"
              value={data.documentNumber}
              onChange={(e) =>
                handlePersianDigitInput(e, (val) => updateField('documentNumber', val))
              }
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">تاریخ</label>
            <input
              type="text"
              value={data.date}
              onChange={(e) => handlePersianDigitInput(e, (val) => updateField('date', val))}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">ساعت شروع</label>
            <input
              type="text"
              value={data.startTime}
              onChange={(e) => handlePersianDigitInput(e, (val) => updateField('startTime', val))}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">ساعت پایان</label>
            <input
              type="text"
              value={data.endTime}
              onChange={(e) => handlePersianDigitInput(e, (val) => updateField('endTime', val))}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">رئیس جلسه</label>
            <input
              type="text"
              value={data.chairperson}
              onChange={(e) =>
                handlePersianDigitInput(e, (val) => updateField('chairperson', val))
              }
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">دبیر جلسه</label>
            <input
              type="text"
              value={data.secretary}
              onChange={(e) => handlePersianDigitInput(e, (val) => updateField('secretary', val))}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <div className="col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">مکان برگزاری</label>
            <input
              type="text"
              value={data.location}
              onChange={(e) => handlePersianDigitInput(e, (val) => updateField('location', val))}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">پیوست</label>
            <input
              type="text"
              value={data.attachment}
              onChange={(e) => handlePersianDigitInput(e, (val) => updateField('attachment', val))}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>
      </section>

      {/* Attendees & Signatories */}
      <section
        id="editor-section-attendees"
        className={getSectionCardClass(['attendees', 'signatories'])}
      >
        <div id="editor-section-signatories" className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">حاضرین، غایبین، با تأخیر و امضاکنندگان نهایی</h3>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                updateField('attendees', [
                  ...data.attendees,
                  { id: makeId('att'), name: '', role: 'عضو جلسه', status: 'present', present: true, isSignatory: false },
                ])
              }
              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-900"
            >
              <Plus className="w-3.5 h-3.5" />
              افزودن فرد
            </button>
            {renderBackToPreviewBtn()}
          </div>
        </div>

        <div className="space-y-2">
          {data.attendees.map((att, idx) => {
            const currentStatus = att.status || (att.present !== false ? 'present' : 'absent');
            return (
              <div key={att.id} className="rounded-md border border-slate-200 bg-slate-50/60 p-2.5 space-y-2">
                {effectiveParticipants.length > 0 && (
                  <div className="flex items-center justify-between gap-2 pb-1 border-b border-slate-200/60 text-[11px]">
                    <span className="text-slate-500 font-medium">همگام‌سازی سریع:</span>
                    <select
                      className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-700 focus:border-blue-600 focus:outline-none"
                      onChange={(e) => {
                        const selectedEmail = e.target.value;
                        if (!selectedEmail) return;
                        const p = effectiveParticipants.find((item) => item.email === selectedEmail);
                        if (!p) return;
                        const isChair = p.email === selectedChairEmail;
                        const next = [...data.attendees];
                        next[idx] = {
                          ...att,
                          name: toPersianDigits(p.name || p.email),
                          email: p.email,
                          role: isChair ? 'رئیس جلسه' : att.role || 'عضو جلسه',
                          isSignatory: isChair || att.isSignatory,
                        };
                        updateField('attendees', next);
                        e.target.value = '';
                      }}
                      defaultValue=""
                    >
                      <option value="" disabled>انتخاب نام و ایمیل از اعضای گروه...</option>
                      {effectiveParticipants.map((p) => (
                        <option key={p.email} value={p.email}>
                          {p.name ? `${p.name} (${p.email})` : p.email}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    placeholder="نام و نام خانوادگی"
                    value={att.name}
                    onChange={(e) =>
                      handlePersianDigitInput(e, (val) => {
                        const trimmed = val.trim();
                        const matched = effectiveParticipants.find(
                          (p) =>
                            (p.name && toPersianDigits(p.name).trim() === trimmed) ||
                            (p.email && p.email.toLowerCase() === trimmed.toLowerCase())
                        );
                        const isChair = matched?.email === selectedChairEmail;
                        const next = [...data.attendees];
                        next[idx] = {
                          ...att,
                          name: val,
                          ...(matched
                            ? {
                                email: matched.email,
                                ...(isChair && (!att.role || att.role === 'عضو جلسه')
                                  ? { role: 'رئیس جلسه', isSignatory: true }
                                  : {}),
                              }
                            : {}),
                        };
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
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/60">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-medium text-slate-600">وضعیت حضور:</span>
                    <button
                      type="button"
                      onClick={() => {
                        const next = [...data.attendees];
                        next[idx] = { ...att, status: 'present', present: true };
                        updateField('attendees', next);
                      }}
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
                      onClick={() => {
                        const next = [...data.attendees];
                        next[idx] = { ...att, status: 'late', present: true };
                        updateField('attendees', next);
                      }}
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
                      onClick={() => {
                        const next = [...data.attendees];
                        next[idx] = { ...att, status: 'absent', present: false };
                        updateField('attendees', next);
                      }}
                      className={`px-2.5 py-1 rounded text-[11px] font-medium border transition-colors ${
                        currentStatus === 'absent'
                          ? 'border-red-500 bg-red-100 text-red-900 font-bold'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      غایب
                    </button>
                  </div>

                  <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-800 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={Boolean(att.isSignatory)}
                      onChange={(e) => {
                        const next = [...data.attendees];
                        next[idx] = { ...att, isSignatory: e.target.checked };
                        updateField('attendees', next);
                      }}
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>امضاکننده سند</span>
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Agenda */}
      <section id="editor-section-agenda" className={getSectionCardClass(['agenda'])}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">دستور جلسه</h3>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                updateField('agendaItems', [
                  ...data.agendaItems,
                  { id: makeId('ag'), text: '' },
                ])
              }
              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-900"
            >
              <Plus className="w-3.5 h-3.5" />
              افزودن بند
            </button>
            {renderBackToPreviewBtn()}
          </div>
        </div>

        <div className="space-y-2">
          {data.agendaItems.map((item, idx) => (
            <div key={item.id} className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-400 w-5 text-center tabular-nums">
                {toPersianDigits(idx + 1)}.
              </span>
              <input
                type="text"
                value={item.text}
                placeholder="موضوع دستور جلسه..."
                onChange={(e) =>
                  handlePersianDigitInput(e, (val) => {
                    const next = [...data.agendaItems];
                    next[idx] = { ...item, text: val };
                    updateField('agendaItems', next);
                  })
                }
                className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
              />
              <button
                type="button"
                aria-label="حذف"
                onClick={() =>
                  updateField(
                    'agendaItems',
                    data.agendaItems.filter((a) => a.id !== item.id)
                  )
                }
                className="p-1.5 text-slate-400 hover:text-red-600 transition-colors"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Summary */}
      <section id="editor-section-summary" className={getSectionCardClass(['summary'])}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">شرح مذاکرات</h3>
          {renderBackToPreviewBtn()}
        </div>
        <textarea
          value={data.summary}
          onChange={(e) => handlePersianDigitInput(e, (val) => updateField('summary', val))}
          rows={4}
          className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs leading-relaxed text-slate-900 focus:border-blue-600 focus:outline-none"
        />
      </section>

      {/* Resolutions (مصوبات) */}
      <section id="editor-section-resolutions" className={getSectionCardClass(['resolutions'])}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">مصوبات</h3>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                updateField('resolutions', [
                  ...data.resolutions,
                  { id: makeId('res'), text: '' },
                ])
              }
              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-900"
            >
              <Plus className="w-3.5 h-3.5" />
              افزودن مصوبه
            </button>
            {renderBackToPreviewBtn()}
          </div>
        </div>

        <div className="space-y-2">
          {data.resolutions.map((item, idx) => (
            <div key={item.id} className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-400 w-5 text-center tabular-nums">
                {toPersianDigits(idx + 1)}.
              </span>
              <input
                type="text"
                value={item.text}
                placeholder="متن مصوبه..."
                onChange={(e) =>
                  handlePersianDigitInput(e, (val) => {
                    const next = [...data.resolutions];
                    next[idx] = { ...item, text: val };
                    updateField('resolutions', next);
                  })
                }
                className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
              />
              <button
                type="button"
                aria-label="حذف مصوبه"
                onClick={() =>
                  updateField(
                    'resolutions',
                    data.resolutions.filter((r) => r.id !== item.id)
                  )
                }
                className="p-1.5 text-slate-400 hover:text-red-600 transition-colors"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Action Items (پیگیری اقدامات) */}
      <section id="editor-section-decisions" className={getSectionCardClass(['decisions'])}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">پیگیری اقدامات</h3>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                updateField('decisions', [
                  ...data.decisions,
                  {
                    id: makeId('dec'),
                    title: '',
                    owner: '',
                    deadline: '',
                    status: 'مصوب',
                  },
                ])
              }
              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-900"
            >
              <Plus className="w-3.5 h-3.5" />
              افزودن اقدام
            </button>
            {renderBackToPreviewBtn()}
          </div>
        </div>

        <div className="space-y-3">
          {data.decisions.map((dec, idx) => (
            <div
              key={dec.id}
              className="rounded-md border border-slate-200 bg-slate-50/60 p-3 space-y-2"
            >
              <div className="flex items-start gap-2">
                <span className="text-xs font-bold text-slate-500 mt-1.5 tabular-nums">
                  {toPersianDigits(idx + 1)}.
                </span>
                <input
                  type="text"
                  value={dec.title}
                  placeholder="شرح اقدام اجرایی..."
                  onChange={(e) =>
                    handlePersianDigitInput(e, (val) => {
                      const next = [...data.decisions];
                      next[idx] = { ...dec, title: val };
                      updateField('decisions', next);
                    })
                  }
                  className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
                />
                <button
                  type="button"
                  aria-label="حذف اقدام"
                  onClick={() =>
                    updateField(
                      'decisions',
                      data.decisions.filter((d) => d.id !== dec.id)
                    )
                  }
                  className="p-1.5 text-slate-400 hover:text-red-600 transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2 pr-5">
                <input
                  type="text"
                  value={dec.owner}
                  placeholder="مسئول پیگیری"
                  onChange={(e) =>
                    handlePersianDigitInput(e, (val) => {
                      const next = [...data.decisions];
                      next[idx] = { ...dec, owner: val };
                      updateField('decisions', next);
                    })
                  }
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
                />
                <div className="flex items-center gap-1 min-w-0">
                  <input
                    type="text"
                    value={dec.deadline}
                    placeholder="مهلت انجام (مثلاً ۱۴۰۵/۰۹/۰۲)"
                    onChange={(e) =>
                      handlePersianDigitInput(e, (val) => {
                        const next = [...data.decisions];
                        next[idx] = { ...dec, deadline: val };
                        updateField('decisions', next);
                      })
                    }
                    className="flex-1 min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-nums focus:border-blue-600 focus:outline-none"
                  />
                  <JalaliDatePicker
                    value={dec.deadline}
                    disabled={isReadOnly}
                    onSelect={(formatted) => {
                      const next = [...data.decisions];
                      next[idx] = { ...dec, deadline: formatted };
                      updateField('decisions', next);
                    }}
                  />
                </div>
                <select
                  value={dec.status}
                  onChange={(e) => {
                    const next = [...data.decisions];
                    next[idx] = { ...dec, status: e.target.value as DecisionStatus };
                    updateField('decisions', next);
                  }}
                  className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
                >
                  <option value="مصوب">مصوب</option>
                  <option value="در حال پیگیری">در حال پیگیری</option>
                  <option value="نیاز به بررسی">نیاز به بررسی</option>
                </select>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Next Meeting */}
      <section id="editor-section-nextMeeting" className={getSectionCardClass(['nextMeeting'])}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">جلسه بعدی و توضیحات تکمیلی</h3>
          {renderBackToPreviewBtn()}
        </div>
        <textarea
          value={data.nextMeeting}
          onChange={(e) => handlePersianDigitInput(e, (val) => updateField('nextMeeting', val))}
          rows={2}
          className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs leading-relaxed text-slate-900 focus:border-blue-600 focus:outline-none"
        />
      </section>
          </div>
        </>
      )}
    </div>
  );
};

