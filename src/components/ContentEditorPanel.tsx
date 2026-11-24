import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  ChevronDown,
  FileUp,
  Loader2,
  Mic,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  AlertCircle,
  CheckCircle2,
  Lock,
} from 'lucide-react';
import mammoth from 'mammoth';
import type { EditableSectionKey } from './DocumentPreview';
import { JalaliDatePicker } from './JalaliDatePicker';
import type {
  AttendeeStatus,
  DecisionStatus,
  MeetingMinutesData,
} from '../types/minutes';
import {
  handlePersianDigitInput,
  normalizeMeetingMinutesDigits,
  toPersianDigits,
} from '../utils/persianNumbers';
import { readApiJson } from '../utils/apiResponse';

export type SmartConvertTopicId =
  | 'metadata'
  | 'attendees'
  | 'agenda'
  | 'summary'
  | 'resolutions'
  | 'decisions'
  | 'nextMeeting';

export type SmartConvertTarget = 'all' | SmartConvertTopicId;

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

interface ContentEditorPanelProps {
  data: MeetingMinutesData;
  organizationName: string;
  onChange: (next: MeetingMinutesData) => void;
  isReadOnly?: boolean;
  isClosed?: boolean;
  closedAtLabel?: string;
  closedByName?: string;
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
  isReadOnly = false,
  isClosed = false,
  closedAtLabel = '',
  closedByName = '',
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
  const [selectedSmartTarget, setSelectedSmartTarget] = useState<SmartConvertTarget>('all');
  const [smartConvertMode, setSmartConvertMode] = useState<'append' | 'replace'>('append');
  const [showConverterTools, setShowConverterTools] = useState(false);
  const [isRecordingAudio, setIsRecordingAudio] = useState(false);
  const [isTranscribingAudio, setIsTranscribingAudio] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [isParsing, setIsParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [parseSuccess, setParseSuccess] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const audioFileInputRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<number | null>(null);
  const isStartingRecordingRef = useRef(false);
  const isUnmountedRef = useRef(false);
  const selectedSmartTargetRef = useRef<SmartConvertTarget>(selectedSmartTarget);
  const selectedSmartTargetLabelRef = useRef<string>('کل صورت‌جلسه');

  useEffect(() => {
    isUnmountedRef.current = false;
    return () => {
      isUnmountedRef.current = true;
      if (recordingTimerRef.current !== null) {
        window.clearInterval(recordingTimerRef.current);
        recordingTimerRef.current = null;
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore cleanup stop errors
        }
      }
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
      }
    };
  }, []);

  const formatRecordingDuration = (totalSeconds: number): string => {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return toPersianDigits(
      `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
    );
  };

  const blobToBase64 = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const commaIndex = result.indexOf(',');
        resolve(commaIndex >= 0 ? result.slice(commaIndex + 1) : result);
      };
      reader.onerror = () => reject(new Error('خطا در خواندن فایل صوتی ضبط‌شده'));
      reader.readAsDataURL(blob);
    });

  const transcribeRecordedBlob = async (blob: Blob, fallbackMimeType: string) => {
    if (isUnmountedRef.current) return;
    if (!blob.size) {
      setParseError('صدایی ضبط نشد. لطفاً دوباره تلاش کنید.');
      return;
    }

    if (blob.size > 18 * 1024 * 1024) {
      setParseError('حجم فایل صوتی بیش از حد مجاز (۱۸ مگابایت) است. لطفاً فایل کوتاه‌تری انتخاب یا ضبط کنید.');
      return;
    }

    setIsTranscribingAudio(true);
    setParseError(null);
    setParseSuccess(null);

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 120000);

    try {
      const audioBase64 = await blobToBase64(blob);
      if (!audioBase64) {
        setParseError('خواندن داده صوتی ضبط‌شده با خطا مواجه شد. لطفاً دوباره تلاش کنید.');
        return;
      }

      const res = await fetch('/api/transcribe-audio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64,
          mimeType: blob.type || fallbackMimeType || 'audio/webm',
          targetSectionLabel:
            selectedSmartTargetRef.current === 'all' ? '' : selectedSmartTargetLabelRef.current,
        }),
        signal: controller.signal,
      });
      const json = await readApiJson<{ text?: string; error?: string }>(
        res,
        'خطا در تحلیل و تبدیل صدا به متن.'
      );

      const transcribed = toPersianDigits((json?.text || '').trim());
      if (!transcribed) {
        setParseError('گفتاری در صدای ضبط‌شده تشخیص داده نشد. لطفاً واضح‌تر صحبت کنید و دوباره تلاش کنید.');
        return;
      }

      if (!isUnmountedRef.current) {
        setRawText((prev) => {
          const existing = prev.trim();
          return existing ? `${existing}\n${transcribed}` : transcribed;
        });
        setParseSuccess('صدای ضبط‌شده تحلیل و متن رسمی آن به کادر تبدیل هوشمند اضافه شد. اکنون می‌توانید دکمه «تبدیل هوشمند» را بزنید یا ضبط بعدی را انجام دهید.');
      }
    } catch (err: unknown) {
      if (!isUnmountedRef.current) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          setParseError('زمان پردازش صدا به پایان رسید. لطفاً فایل کوتاه‌تری ضبط کرده و دوباره تلاش کنید.');
        } else {
          setParseError(
            err instanceof Error ? err.message : 'خطا در تحلیل و تبدیل صدا به متن.'
          );
        }
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (!isUnmountedRef.current) {
        setIsTranscribingAudio(false);
      }
    }
  };

  const handleAudioFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await transcribeRecordedBlob(file, file.type || 'audio/mpeg');
  };

  const handleToggleAudioRecording = async () => {
    if (isTranscribingAudio || isStartingRecordingRef.current) return;

    if (isRecordingAudio) {
      if (recordingTimerRef.current !== null) {
        window.clearInterval(recordingTimerRef.current);
        recordingTimerRef.current = null;
      }
      setIsRecordingAudio(false);
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        try {
          if (recorder.state === 'recording') {
            recorder.requestData();
          }
        } catch {
          // requestData is optional in some browsers
        }
        try {
          recorder.stop();
        } catch {
          if (mediaStreamRef.current) {
            mediaStreamRef.current.getTracks().forEach((track) => track.stop());
            mediaStreamRef.current = null;
          }
          mediaRecorderRef.current = null;
          setParseError('توقف ضبط صدا با خطا مواجه شد. لطفاً دوباره تلاش کنید.');
        }
      }
      return;
    }

    setParseError(null);
    setParseSuccess(null);

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function' ||
      typeof MediaRecorder === 'undefined'
    ) {
      setParseError('مرورگر شما از قابلیت ضبط صدا پشتیبانی نمی‌کند. می‌توانید از گزینه «بارگذاری فایل صوتی» در بخش ابزار استفاده کنید.');
      return;
    }

    isStartingRecordingRef.current = true;
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      } catch (constraintErr) {
        const name = constraintErr instanceof DOMException ? constraintErr.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'NotFoundError') {
          throw constraintErr;
        }
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }

      if (isUnmountedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      mediaStreamRef.current = stream;

      const candidateMimeTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
        'audio/ogg',
      ];
      const chosenMimeType =
        candidateMimeTypes.find(
          (type) => typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(type)
        ) || '';

      let recorder: MediaRecorder;
      try {
        recorder = chosenMimeType
          ? new MediaRecorder(stream, { mimeType: chosenMimeType })
          : new MediaRecorder(stream);
      } catch {
        recorder = new MediaRecorder(stream);
      }

      mediaRecorderRef.current = recorder;
      audioChunksRef.current = [];

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      recorder.onerror = () => {
        if (recordingTimerRef.current !== null) {
          window.clearInterval(recordingTimerRef.current);
          recordingTimerRef.current = null;
        }
        stream.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
        mediaRecorderRef.current = null;
        if (!isUnmountedRef.current) {
          setIsRecordingAudio(false);
          setParseError('خطایی هنگام ضبط صدا رخ داد. لطفاً دوباره تلاش کنید.');
        }
      };

      recorder.onstop = () => {
        if (recordingTimerRef.current !== null) {
          window.clearInterval(recordingTimerRef.current);
          recordingTimerRef.current = null;
        }
        stream.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
        mediaRecorderRef.current = null;

        const mimeType = recorder.mimeType || chosenMimeType || 'audio/webm';
        const recordedBlob = new Blob(audioChunksRef.current, { type: mimeType });
        audioChunksRef.current = [];

        if (!isUnmountedRef.current) {
          setIsRecordingAudio(false);
          setRecordingSeconds(0);
          void transcribeRecordedBlob(recordedBlob, mimeType);
        }
      };

      // Use 500ms timeslice so chunks flush continuously across all browsers/iframes
      recorder.start(500);
      setRecordingSeconds(0);
      setIsRecordingAudio(true);
      recordingTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((prev) => prev + 1);
      }, 1000);
    } catch (err: unknown) {
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
      }
      const errName = err instanceof DOMException ? err.name : '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError' || errName === 'SecurityError') {
        setParseError('دسترسی به میکروفون مسدود است. لطفاً مجوز میکروفون مرورگر را فعال کنید یا از گزینه «فایل صوتی» در بخش ابزار استفاده نمایید.');
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        setParseError('میکروفونی روی دستگاه شما شناسایی نشد. می‌توانید فایل صوتی ضبط‌شده را از بخش ابزار بارگذاری کنید.');
      } else {
        setParseError('امکان شروع ضبط صدا فراهم نشد. لطفاً مجوز میکروفون مرورگر را بررسی کنید یا از بخش ابزار فایل صوتی بارگذاری نمایید.');
      }
    } finally {
      isStartingRecordingRef.current = false;
    }
  };

  useEffect(() => {
    setShowFullEditor(hasAnyContent);
  }, [hasAnyContent]);

  const activeSmartTopics: SmartConvertTopicId[] =
    selectedSmartTarget === 'all'
      ? SMART_CONVERT_TOPICS.map((t) => t.id)
      : [selectedSmartTarget];

  const selectedSmartTargetLabel =
    selectedSmartTarget === 'all'
      ? 'کل صورت‌جلسه'
      : SMART_CONVERT_TOPICS.find((t) => t.id === selectedSmartTarget)?.label || 'بخش انتخابی';

  selectedSmartTargetRef.current = selectedSmartTarget;
  selectedSmartTargetLabelRef.current = selectedSmartTargetLabel;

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
      <span>نمایش زنده</span>
    </button>
  );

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

    setIsParsing(true);
    setParseError(null);
    setParseSuccess(null);

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 150000);

    try {
      const res = await fetch('/api/parse-minutes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawText,
          organizationName,
          targetSections: activeSmartTopics,
        }),
        signal: controller.signal,
      });

      const payload = await readApiJson<{ data?: any; error?: string }>(
        res,
        'خطا در تبدیل صورت‌جلسه'
      );

      const p = payload.data && typeof payload.data === 'object' ? payload.data : {};
      const asStr = (val: unknown): string => (typeof val === 'string' ? val : '');
      const validStatuses: DecisionStatus[] = ['مصوب', 'در حال پیگیری', 'نیاز به بررسی'];
      const isTopicSelected = (topicId: SmartConvertTopicId) =>
        selectedSmartTarget === 'all' || selectedSmartTarget === topicId;
      const isAppend = smartConvertMode === 'append';

      const parsedSignatories: Array<{ id: string; name: string; role: string }> = Array.isArray(
        p.signatories
      )
        ? p.signatories
            .filter((s: { name?: string }) => Boolean(s?.name && String(s.name).trim()))
            .map((s: { name?: string; role?: string }) => ({
              id: makeId('sig'),
              name: asStr(s.name).trim(),
              role: asStr(s.role).trim(),
            }))
        : [];

      const signatoryNameSet = new Set(
        parsedSignatories.map((s) => s.name.trim().toLowerCase()).filter(Boolean)
      );

      const parsedAttendees = Array.isArray(p.attendees)
        ? p.attendees
            .filter((a: { name?: string }) => Boolean(a?.name && String(a.name).trim()))
            .map((a: { name?: string; role?: string; present?: boolean }) => {
              const name = asStr(a.name).trim();
              const isPresent = a.present !== false;
              const status: AttendeeStatus = isPresent ? 'present' : 'absent';
              const isSignatory =
                isPresent &&
                (signatoryNameSet.size === 0 || signatoryNameSet.has(name.toLowerCase()));
              return {
                id: makeId('att'),
                name,
                role: asStr(a.role).trim(),
                present: isPresent,
                status,
                isSignatory,
              };
            })
        : [];

      const parsedAgenda = Array.isArray(p.agendaItems)
        ? p.agendaItems
            .map((text: unknown) => String(text ?? '').trim())
            .filter(Boolean)
            .map((text: string) => ({
              id: makeId('ag'),
              text,
            }))
        : [];

      const parsedResolutions = Array.isArray(p.resolutions)
        ? p.resolutions
            .map((text: unknown) => String(text ?? '').trim())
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
                title: asStr(d.title).trim(),
                owner: asStr(d.owner).trim(),
                deadline: asStr(d.deadline).trim(),
                status: validStatuses.includes(d.status as DecisionStatus)
                  ? (d.status as DecisionStatus)
                  : ('مصوب' as DecisionStatus),
              })
            )
        : [];

      const nextData: MeetingMinutesData = { ...data };

      if (isTopicSelected('metadata')) {
        if (isAppend) {
          nextData.title = asStr(p.title).trim() || data.title || '';
          nextData.documentNumber = asStr(p.documentNumber).trim() || data.documentNumber || '';
          nextData.date = asStr(p.date).trim() || data.date || '';
          nextData.startTime = asStr(p.startTime).trim() || data.startTime || '';
          nextData.endTime = asStr(p.endTime).trim() || data.endTime || '';
          nextData.location = asStr(p.location).trim() || data.location || '';
          nextData.attachment = asStr(p.attachment).trim() || data.attachment || '';
          nextData.chairperson = asStr(p.chairperson).trim() || data.chairperson || '';
          nextData.secretary = asStr(p.secretary).trim() || data.secretary || '';
        } else {
          nextData.title = asStr(p.title).trim() || data.title || '';
          nextData.documentNumber = asStr(p.documentNumber).trim();
          nextData.date = asStr(p.date).trim();
          nextData.startTime = asStr(p.startTime).trim();
          nextData.endTime = asStr(p.endTime).trim();
          nextData.location = asStr(p.location).trim();
          nextData.attachment = asStr(p.attachment).trim();
          nextData.chairperson = asStr(p.chairperson).trim();
          nextData.secretary = asStr(p.secretary).trim();
        }
      }

      if (isTopicSelected('attendees')) {
        if (isAppend) {
          const existingAtt = (data.attendees || []).filter((a) => (a.name || '').trim() !== '');
          const existingSig = (data.signatories || []).filter((s) => (s.name || '').trim() !== '');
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
        const existingAgenda = (data.agendaItems || []).filter(
          (item) => (item.text || '').trim() !== ''
        );
        nextData.agendaItems = isAppend
          ? [...existingAgenda, ...parsedAgenda]
          : parsedAgenda;
      }

      if (isTopicSelected('summary')) {
        const incomingSummary = asStr(p.summary).trim();
        if (isAppend) {
          if (incomingSummary) {
            const currentSummary = (data.summary || '').trim();
            nextData.summary = currentSummary
              ? `${currentSummary}\n\n${incomingSummary}`
              : incomingSummary;
          }
        } else {
          nextData.summary = incomingSummary;
        }
      }

      if (isTopicSelected('resolutions')) {
        const existingRes = (data.resolutions || []).filter(
          (item) => (item.text || '').trim() !== ''
        );
        nextData.resolutions = isAppend
          ? [...existingRes, ...parsedResolutions]
          : parsedResolutions;
      }

      if (isTopicSelected('decisions')) {
        const existingDec = (data.decisions || []).filter(
          (item) => (item.title || '').trim() !== ''
        );
        nextData.decisions = isAppend
          ? [...existingDec, ...parsedDecisions]
          : parsedDecisions;
      }

      if (isTopicSelected('nextMeeting')) {
        const incomingNext = asStr(p.nextMeeting).trim();
        if (isAppend) {
          if (incomingNext) {
            const currentNext = (data.nextMeeting || '').trim();
            nextData.nextMeeting = currentNext
              ? `${currentNext}\n${incomingNext}`
              : incomingNext;
          }
        } else {
          nextData.nextMeeting = incomingNext;
        }
      }

      onChange(normalizeMeetingMinutesDigits(nextData));

      setParseSuccess(
        selectedSmartTarget === 'all'
          ? 'متن جلسه با موفقیت در کل صورت‌جلسه اعمال شد.'
          : toPersianDigits(`تبدیل هوشمند فقط در بخش «${selectedSmartTargetLabel}» اعمال شد.`)
      );
      setShowFullEditor(true);
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setParseError(
          'زمان پردازش هوشمند به پایان رسید. لطفاً چند لحظه دیگر دوباره تلاش کنید.'
        );
      } else {
        setParseError(err instanceof Error ? err.message : 'خطا در ارتباط با سرور');
      }
    } finally {
      window.clearTimeout(timeoutId);
      setIsParsing(false);
    }
  };

  const updateField = <K extends keyof MeetingMinutesData>(
    key: K,
    value: MeetingMinutesData[K]
  ) => {
    if (isReadOnly) return;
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
                : 'حالت مشاهده (ویرایش فقط برای دبیر و ویرایشگران جلسه)'}
            </span>
          </div>
          <p className="text-[11px] opacity-90">
            {isClosed
              ? toPersianDigits(
                  `توسط ${closedByName || 'دبیر جلسه'}${closedAtLabel ? ` در تاریخ ${closedAtLabel}` : ''} تایید و بسته شده و دیگر برای هیچ‌کس قابل ویرایش نیست.`
                )
              : 'شما می‌توانید در پیش‌نمایش سمت چپ روی تیترهای اصلی نظر بگذارید و در صورت حضور در فهرست حضار، صورت‌جلسه را تایید و امضا کنید.'}
          </p>
        </div>
      )}

      {/* 1. Smart Raw-to-Structured Converter (Hidden in read-only mode) */}
      {!isReadOnly && (
      <section
        id="editor-section-converter"
        className="no-print border border-slate-200 bg-slate-50/70 rounded-lg p-4 space-y-3 scroll-mt-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900" style={{ fontSize: '14.75px' }}>تبدیل هوشمند یادداشت خام</h3>
          <div className="flex items-center gap-2">
            {!showConverterTools && (
              <button
                type="button"
                disabled={isTranscribingAudio || isParsing}
                onClick={() => void handleToggleAudioRecording()}
                style={{ fontSize: '11.5px' }}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-semibold transition-colors whitespace-nowrap disabled:opacity-60 ${
                  isRecordingAudio
                    ? 'border-red-300 bg-red-50 text-red-700 hover:bg-red-100'
                    : isTranscribingAudio
                      ? 'border-blue-300 bg-blue-50 text-blue-800'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-blue-400 hover:bg-blue-50/50 hover:text-blue-900'
                }`}
              >
                {isTranscribingAudio ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    تحلیل صدا...
                  </>
                ) : isRecordingAudio ? (
                  <>
                    <span className="h-2 w-2 rounded-full bg-red-600 animate-pulse" />
                    <Square className="w-3 h-3 fill-current" />
                    توقف ضبط ({formatRecordingDuration(recordingSeconds)})
                  </>
                ) : (
                  <>
                    <Mic className="w-3.5 h-3.5" />
                    ضبط صدا
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              role="switch"
              aria-checked={showConverterTools}
              onClick={() => setShowConverterTools((prev) => !prev)}
              style={{ fontSize: '11.5px' }}
              className={`inline-flex items-center gap-2 rounded-md border px-2.5 py-1 font-semibold transition-colors whitespace-nowrap ${
                showConverterTools
                  ? 'border-blue-300 bg-blue-50 text-blue-900'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-950'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>ابزار</span>
              <span
                dir="ltr"
                aria-hidden="true"
                className={`inline-flex h-4 w-7 items-center rounded-full p-0.5 transition-colors ${
                  showConverterTools ? 'bg-blue-700' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`h-3 w-3 rounded-full bg-white shadow-sm transition-transform ${
                    showConverterTools ? 'translate-x-3' : 'translate-x-0'
                  }`}
                />
              </span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.md,.docx"
              className="hidden"
              onChange={handleFileImport}
            />
            <input
              ref={audioFileInputRef}
              type="file"
              accept="audio/*,.mp3,.wav,.m4a,.ogg,.webm"
              className="hidden"
              onChange={(e) => void handleAudioFileImport(e)}
            />
          </div>
        </div>

        {/* Collapsible Converter Tools Box (File Upload, Audio Transcription, Target Section, Append/Replace Mode) */}
        {showConverterTools && (
          <div className="rounded-md border border-slate-200 bg-white p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
              <span className="text-[11px] font-bold text-slate-700">
                ورود یادداشت:
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isTranscribingAudio || isParsing}
                  onClick={() => void handleToggleAudioRecording()}
                  style={{ fontSize: '11.5px' }}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-medium transition-colors whitespace-nowrap disabled:opacity-60 ${
                    isRecordingAudio
                      ? 'border-red-300 bg-red-50 text-red-700 hover:bg-red-100'
                      : isTranscribingAudio
                        ? 'border-blue-300 bg-blue-50 text-blue-800'
                        : 'border-slate-300 bg-slate-50/70 text-slate-700 hover:border-blue-400 hover:bg-blue-50/50 hover:text-blue-900'
                  }`}
                >
                  {isTranscribingAudio ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      در حال تحلیل و پالایش متن...
                    </>
                  ) : isRecordingAudio ? (
                    <>
                      <span className="h-2 w-2 rounded-full bg-red-600 animate-pulse" />
                      <Square className="w-3 h-3 fill-current" />
                      توقف ضبط ({formatRecordingDuration(recordingSeconds)})
                    </>
                  ) : (
                    <>
                      <Mic className="w-3.5 h-3.5" />
                      ضبط صدا به متن
                    </>
                  )}
                </button>
                <button
                  type="button"
                  disabled={isRecordingAudio || isTranscribingAudio || isParsing}
                  onClick={() => audioFileInputRef.current?.click()}
                  style={{ fontSize: '11.5px' }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-slate-50/70 px-2.5 py-1 font-medium text-slate-700 hover:border-blue-400 hover:bg-blue-50/50 hover:text-blue-900 disabled:opacity-60 transition-colors whitespace-nowrap"
                >
                  <FileUp className="w-3.5 h-3.5" />
                  فایل صوتی
                </button>
                <button
                  type="button"
                  disabled={isRecordingAudio || isTranscribingAudio}
                  onClick={() => fileInputRef.current?.click()}
                  style={{ fontSize: '11.5px' }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-slate-50/70 px-2.5 py-1 font-medium text-slate-700 hover:border-blue-400 hover:bg-blue-50/50 hover:text-blue-900 disabled:opacity-60 transition-colors whitespace-nowrap"
                >
                  <FileUp className="w-3.5 h-3.5" />
                  فایل متنی (.docx / .txt)
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 min-w-0 flex-1 sm:flex-initial">
                <label
                  htmlFor="smart-convert-target-select"
                  className="text-[11px] font-bold text-slate-700 whitespace-nowrap shrink-0"
                >
                  بخش مقصد:
                </label>
                <div className="relative min-w-[180px] flex-1 sm:flex-initial">
                  <select
                    id="smart-convert-target-select"
                    value={selectedSmartTarget}
                    onChange={(e) => {
                      setSelectedSmartTarget(e.target.value as SmartConvertTarget);
                      setParseError(null);
                    }}
                    style={{ fontSize: '11.5px' }}
                    className="w-full appearance-none rounded-md border border-slate-300 bg-slate-50/70 pr-2.5 pl-7 py-1.5 font-semibold text-slate-900 hover:border-blue-400 focus:border-blue-600 focus:bg-white focus:outline-none transition-colors"
                  >
                    <option value="all">کل صورت‌جلسه</option>
                    {SMART_CONVERT_TOPICS.map((topic) => (
                      <option key={topic.id} value={topic.id}>
                        {topic.label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="w-3.5 h-3.5 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>
              </div>

              <div className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[11px] shrink-0">
                <button
                  type="button"
                  onClick={() => setSmartConvertMode('append')}
                  className={`rounded px-2 py-1 text-[11px] transition-colors ${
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
                  className={`rounded px-2 py-1 text-[11px] transition-colors ${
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
        )}

        <textarea
          value={rawText}
          onChange={(e) => handlePersianDigitInput(e, setRawText)}
          rows={5}
          placeholder={
            selectedSmartTarget === 'all'
              ? 'متن جلسه یا یادداشت‌های خام را اینجا وارد کنید تا به صورت هوشمند در کل صورت‌جلسه ساختاردهی شود...'
              : `متن یا یادداشت مربوط به «${selectedSmartTargetLabel}» را اینجا وارد کنید تا فقط به همین بخش اضافه شود...`
          }
          className="w-full h-[200.69px] rounded-md border border-slate-300 bg-white px-3 py-2.5 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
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
            disabled={isParsing || isRecordingAudio || isTranscribingAudio}
            onClick={handleSmartConvert}
            style={{ fontSize: '14.5px' }}
            className="inline-flex items-center justify-center gap-2 rounded-md bg-blue-700 px-4 py-2 font-semibold text-white hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap"
          >
            {isParsing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                در حال ساختاردهی...
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                {selectedSmartTarget === 'all'
                  ? 'تبدیل هوشمند برای کل صورت‌جلسه'
                  : `تبدیل هوشمند برای «${selectedSmartTargetLabel}»`}
              </>
            )}
          </button>
        </div>
      </section>
      )}

      {!isReadOnly && !showFullEditor ? (
        <div className="no-print rounded-lg border border-dashed border-blue-300 bg-blue-50/60 p-4 text-center space-y-2.5">
          <div className="text-xs font-semibold text-blue-900 leading-relaxed">
            پس از انجام تبدیل هوشمند یادداشت خام فوق، نمایش زنده و سایر بخش‌های ویرایش صورت‌جلسه برای شما نمایش داده می‌شوند.
          </div>
          <button
            type="button"
            onClick={() => setShowFullEditor(true)}
            className="inline-flex items-center justify-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors"
          >
            مشاهده نمایش زنده و ورود به ویرایش کامل
          </button>
        </div>
      ) : (
        <>
          {/* 2. Live Preview Section directly below Smart Converter for stacked/single-column mode (< lg) */}
          {renderLivePreview && (
            <div id="live-preview-section" className="scroll-mt-4">
              {renderLivePreview(handleJumpToSection)}
            </div>
          )}

          {/* 3. Editing Elements below Live Preview */}
          <div className={`no-print space-y-5 pt-1 ${isReadOnly ? 'opacity-80' : ''}`}>
            <fieldset disabled={isReadOnly} className="space-y-5">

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

      {/* Agenda */}
      <section id="editor-section-agenda" className={getSectionCardClass(['agenda'])}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">دستور جلسه</h3>
          <div className="flex items-center gap-2">
            {!isReadOnly && (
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
            )}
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
              {!isReadOnly && (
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
              )}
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
          style={{ height: '224.239px' }}
          className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs leading-relaxed text-slate-900 focus:border-blue-600 focus:outline-none"
        />
      </section>

      {/* Resolutions (مصوبات) */}
      <section id="editor-section-resolutions" className={getSectionCardClass(['resolutions'])}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">مصوبات</h3>
          <div className="flex items-center gap-2">
            {!isReadOnly && (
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
            )}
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
              {!isReadOnly && (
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
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Action Items (پیگیری اقدامات) */}
      <section id="editor-section-decisions" className={getSectionCardClass(['decisions'])}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">پیگیری اقدامات</h3>
          <div className="flex items-center gap-2">
            {!isReadOnly && (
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
            )}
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
                {!isReadOnly && (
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
                )}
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
            </fieldset>
          </div>
        </>
      )}
    </div>
  );
};

