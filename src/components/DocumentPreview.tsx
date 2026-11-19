import React, { useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Lock,
  MessageSquare,
  MessageSquarePlus,
  Pencil,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { computeApprovalQuorum, normalizeEmail } from '../firebase/schemas';
import type {
  CommentSectionKey,
  MeetingMinutesData,
  MinutesApproval,
  MinutesComment,
  MinutesStatus,
  ParticipantInfo,
  TemplateConfig,
} from '../types/minutes';
import { handlePersianDigitInput, toPersianDigits } from '../utils/persianNumbers';

export interface DocumentCollaborationContext {
  minutesId: string | null;
  isSharedMinutes: boolean;
  status: MinutesStatus;
  currentUserUid: string;
  currentUserEmail: string;
  isChairperson: boolean;
  chairpersonName: string;
  createdAtLabel: string;
  closedAtLabel: string;
  closedByName: string;
  participants: ParticipantInfo[];
  comments: MinutesComment[];
  approvals: MinutesApproval[];
  onAddComment: (sectionKey: CommentSectionKey, text: string) => Promise<void>;
  onDeleteComment: (commentId: string) => Promise<void>;
  onApproveMinutes: () => Promise<void>;
  onCloseMinutes: () => Promise<void>;
}

export type EditableSectionKey =
  | 'metadata'
  | 'attendees'
  | 'agenda'
  | 'summary'
  | 'resolutions'
  | 'decisions'
  | 'nextMeeting'
  | 'signatories';

interface DocumentPreviewProps {
  data: MeetingMinutesData;
  config: TemplateConfig;
  zoom: number;
  collaboration?: DocumentCollaborationContext;
  onEditSection?: (section: EditableSectionKey) => void;
}

const FONT_CLASS_MAP = {
  vazirmatn: 'font-vazirmatn',
  naskh: 'font-naskh',
  tahoma: 'font-tahoma',
} as const;

const PAGE_DIMENSION_MAP = {
  A4: { widthPx: 794, minHeightPx: 1123 },
  A5: { widthPx: 559, minHeightPx: 794 },
  Letter: { widthPx: 816, minHeightPx: 1056 },
} as const;

const MARGIN_PX_MAP = {
  narrow: 48,
  normal: 68,
  wide: 88,
} as const;

const LINE_HEIGHT_MAP = {
  compact: 1.5,
  normal: 1.8,
  relaxed: 2.1,
} as const;

const COMMENT_SECTION_LABELS: Record<CommentSectionKey, string> = {
  agenda: 'دستور جلسه',
  summary: 'شرح مذاکرات',
  resolutions: 'مصوبات',
  decisions: 'پیگیری اقدامات',
};

export const DocumentPreview: React.FC<DocumentPreviewProps> = ({
  data,
  config,
  zoom,
  collaboration,
  onEditSection,
}) => {
  const [openComposerSection, setOpenComposerSection] = useState<CommentSectionKey | null>(null);
  const [expandedComments, setExpandedComments] = useState<Record<CommentSectionKey, boolean>>({
    agenda: false,
    summary: false,
    resolutions: false,
    decisions: false,
  });
  const [draftComment, setDraftComment] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);
  const [approving, setApproving] = useState(false);
  const [closing, setClosing] = useState(false);
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const dims = PAGE_DIMENSION_MAP[config.pageSize];
  const paddingPx = MARGIN_PX_MAP[config.margins];
  const fontClass = FONT_CLASS_MAP[config.fontFamily];
  const lineHeight = LINE_HEIGHT_MAP[config.lineSpacing];
  const baseFontPx = Math.round(config.fontSizePt * 1.333);

  const borderStyle: React.CSSProperties =
    config.pageBorder === 'double'
      ? {
          border: `4px double ${config.accentColor}`,
        }
      : config.pageBorder === 'single'
        ? {
            border: `1.5px solid ${config.accentColor}`,
          }
        : {};

  const metaItems: string[] = [];
  if (config.showMetaFields.number && data.documentNumber) {
    metaItems.push(toPersianDigits(`شماره: ${data.documentNumber}`));
  }
  if (config.showMetaFields.date && data.date) {
    metaItems.push(toPersianDigits(`تاریخ: ${data.date}`));
  }
  if (config.showMetaFields.time && (data.startTime || data.endTime)) {
    metaItems.push(
      toPersianDigits(`ساعت: ${[data.startTime, data.endTime].filter(Boolean).join(' تا ')}`)
    );
  }
  if (config.showMetaFields.attachment && data.attachment) {
    metaItems.push(toPersianDigits(`پیوست: ${data.attachment}`));
  }

  const normalizedMyEmail = normalizeEmail(collaboration?.currentUserEmail || '');
  const isClosed = collaboration?.status === 'closed';
  const canInteractShared = Boolean(
    collaboration && collaboration.isSharedMinutes && collaboration.minutesId
  );

  const myApproval = canInteractShared
    ? collaboration!.approvals.find(
        (a) =>
          a.uid === collaboration!.currentUserUid ||
          (normalizedMyEmail && a.email === normalizedMyEmail)
      )
    : undefined;

  const approvalQuorum = canInteractShared
    ? computeApprovalQuorum(
        collaboration!.participants.map((p) => p.email),
        collaboration!.approvals.map((a) => a.email)
      )
    : null;

  const findApprovalForSignatory = (sig: { name: string; email?: string }) => {
    if (!canInteractShared) return undefined;
    const sigEmail = normalizeEmail(sig.email || '');
    const sigNameNorm = toPersianDigits(sig.name || '').replace(/\s+/g, ' ').trim();
    return collaboration!.approvals.find((a) => {
      if (sigEmail && a.email === sigEmail) return true;
      const appNameNorm = toPersianDigits(a.name || '').replace(/\s+/g, ' ').trim();
      return Boolean(sigNameNorm && appNameNorm && appNameNorm === sigNameNorm);
    });
  };

  const handleSubmitSectionComment = async (sectionKey: CommentSectionKey) => {
    if (!collaboration || !draftComment.trim()) return;
    setCommentError(null);
    setSubmittingComment(true);
    try {
      await collaboration.onAddComment(sectionKey, draftComment);
      setDraftComment('');
      setOpenComposerSection(null);
      setExpandedComments((prev) => ({ ...prev, [sectionKey]: true }));
    } catch (err) {
      setCommentError(err instanceof Error ? err.message : 'خطا در ثبت نظر');
    } finally {
      setSubmittingComment(false);
    }
  };

  const handleApproveClick = async () => {
    if (!collaboration) return;
    setActionError(null);
    setApproving(true);
    try {
      await collaboration.onApproveMinutes();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'خطا در ثبت تاییدیه');
    } finally {
      setApproving(false);
    }
  };

  const handleCloseClick = async () => {
    if (!collaboration) return;
    setActionError(null);
    setClosing(true);
    try {
      await collaboration.onCloseMinutes();
      setConfirmCloseOpen(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'خطا در بستن صورت‌جلسه');
    } finally {
      setClosing(false);
    }
  };

  const renderSectionComments = (sectionKey: CommentSectionKey) => {
    if (!canInteractShared || !collaboration) return null;
    const sectionComments = collaboration.comments.filter((c) => c.sectionKey === sectionKey);
    const isComposerOpen = openComposerSection === sectionKey;
    const isListExpanded = expandedComments[sectionKey] || sectionComments.length > 0;

    return (
      <div className="no-print mt-3 pt-2.5 border-t border-dashed border-slate-200 text-xs font-vazirmatn">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            {!isClosed && (
              <button
                type="button"
                onClick={() => {
                  setCommentError(null);
                  if (isComposerOpen) {
                    setOpenComposerSection(null);
                  } else {
                    setDraftComment('');
                    setOpenComposerSection(sectionKey);
                  }
                }}
                className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-blue-700 hover:text-blue-900 transition-colors"
              >
                <MessageSquarePlus className="w-3.5 h-3.5" />
                {isComposerOpen
                  ? 'بستن کادر نظر'
                  : `افزودن نظر روی ${COMMENT_SECTION_LABELS[sectionKey]}`}
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                setExpandedComments((prev) => ({
                  ...prev,
                  [sectionKey]: !isListExpanded,
                }))
              }
              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 hover:text-slate-900 transition-colors tabular-nums"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              مشاهده نظرات ({toPersianDigits(sectionComments.length)})
            </button>
          </div>
        </div>

        {isComposerOpen && !isClosed && (
          <div className="mt-2.5 rounded-md border border-blue-200 bg-blue-50/50 p-2.5 space-y-2">
            <textarea
              rows={2}
              value={draftComment}
              onChange={(e) => handlePersianDigitInput(e, setDraftComment)}
              placeholder={`نظر خود را درباره «${COMMENT_SECTION_LABELS[sectionKey]}» بنویسید...`}
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs leading-relaxed text-slate-900 focus:border-blue-600 focus:outline-none"
            />
            {commentError && (
              <div className="text-[11px] text-red-700">{commentError}</div>
            )}
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setOpenComposerSection(null);
                  setDraftComment('');
                  setCommentError(null);
                }}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900"
              >
                انصراف
              </button>
              <button
                type="button"
                disabled={submittingComment || !draftComment.trim()}
                onClick={() => void handleSubmitSectionComment(sectionKey)}
                className="inline-flex items-center gap-1 rounded-md bg-blue-700 px-3 py-1 text-[11px] font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
              >
                <Send className="w-3 h-3" />
                {submittingComment ? 'در حال ثبت...' : 'ثبت نظر'}
              </button>
            </div>
          </div>
        )}

        {isListExpanded && sectionComments.length > 0 && (
          <div className="mt-2 space-y-1.5">
            {sectionComments.map((cmt) => {
              const isMine =
                cmt.authorUid === collaboration.currentUserUid ||
                (normalizedMyEmail && cmt.authorEmail === normalizedMyEmail);
              return (
                <div
                  key={cmt.id}
                  className="rounded-md border border-slate-200 bg-slate-50/80 px-3 py-2 flex items-start justify-between gap-2"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-[11px] text-slate-600 tabular-nums">
                      <span className="font-bold text-slate-900">
                        {toPersianDigits(cmt.authorName)}
                      </span>
                      {cmt.createdAtLabel && (
                        <>
                          <span className="mx-1.5 text-slate-300">·</span>
                          <span className="text-slate-500">
                            {toPersianDigits(cmt.createdAtLabel)}
                          </span>
                        </>
                      )}
                    </div>
                    <p className="text-xs text-slate-800 leading-relaxed whitespace-pre-line">
                      {toPersianDigits(cmt.text)}
                    </p>
                  </div>
                  {isMine && !isClosed && (
                    <button
                      type="button"
                      aria-label="حذف نظر"
                      onClick={() => void collaboration.onDeleteComment(cmt.id)}
                      className="p-1 text-slate-400 hover:text-red-600 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const renderHeader = () => {
    const isCentered = config.headerStyle === 'centered' || config.logoPosition === 'center';
    const isAccentBar = config.headerStyle === 'accent-bar';

    return (
      <header className="mb-6">
        {config.topPhrase.trim() && (
          <div
            className="text-center font-semibold text-slate-700 mb-3"
            style={{ fontSize: `${baseFontPx - 1}px` }}
          >
            {toPersianDigits(config.topPhrase)}
          </div>
        )}

        {isCentered ? (
          <div
            className="text-center pb-4"
            style={{ borderBottom: `2px solid ${config.accentColor}` }}
          >
            {config.logoDataUrl && (
              <div className="flex justify-center mb-2.5">
                <img
                  src={config.logoDataUrl}
                  alt="لوگوی سازمان"
                  referrerPolicy="no-referrer"
                  style={{ height: `${config.logoSize}px`, width: 'auto' }}
                  className="object-contain"
                />
              </div>
            )}
            {config.organizationName && (
              <div
                className="font-bold tracking-tight"
                style={{ color: config.accentColor, fontSize: `${baseFontPx + 5}px` }}
              >
                {toPersianDigits(config.organizationName)}
              </div>
            )}
            {config.departmentName && (
              <div className="text-slate-600 mt-0.5" style={{ fontSize: `${baseFontPx}px` }}>
                {toPersianDigits(config.departmentName)}
              </div>
            )}
            {metaItems.length > 0 && (
              <div
                className="mt-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-slate-600 tabular-nums"
                style={{ fontSize: `${baseFontPx - 2}px` }}
              >
                {metaItems.map((item, idx) => (
                  <React.Fragment key={item}>
                    {idx > 0 && <span className="text-slate-300">|</span>}
                    <span>{item}</span>
                  </React.Fragment>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div
            className={`flex items-center justify-between gap-4 ${
              isAccentBar ? 'px-5 py-4 rounded-sm' : 'pb-4'
            }`}
            style={
              isAccentBar
                ? { backgroundColor: config.accentColor, color: '#ffffff' }
                : { borderBottom: `2px solid ${config.accentColor}` }
            }
          >
            <div className="flex items-center gap-3.5 min-w-0">
              {config.logoDataUrl && config.logoPosition === 'right' && (
                <img
                  src={config.logoDataUrl}
                  alt="لوگوی سازمان"
                  referrerPolicy="no-referrer"
                  style={{ height: `${config.logoSize}px`, width: 'auto' }}
                  className={`object-contain shrink-0 ${isAccentBar ? 'bg-white/95 p-1 rounded-sm' : ''}`}
                />
              )}
              <div className="min-w-0">
                {config.organizationName && (
                  <div
                    className="font-bold leading-snug"
                    style={{
                      color: isAccentBar ? '#ffffff' : config.accentColor,
                      fontSize: `${baseFontPx + 4}px`,
                    }}
                  >
                    {toPersianDigits(config.organizationName)}
                  </div>
                )}
                {config.departmentName && (
                  <div
                    className="mt-0.5"
                    style={{
                      color: isAccentBar ? '#E2E8F0' : '#475569',
                      fontSize: `${baseFontPx - 1}px`,
                    }}
                  >
                    {toPersianDigits(config.departmentName)}
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-3.5 shrink-0">
              {metaItems.length > 0 && (
                <div
                  className="text-left space-y-0.5 tabular-nums"
                  style={{
                    color: isAccentBar ? '#F8FAFC' : '#334155',
                    fontSize: `${baseFontPx - 2}px`,
                  }}
                >
                  {metaItems.map((item) => (
                    <div key={item}>{item}</div>
                  ))}
                </div>
              )}
              {config.logoDataUrl && config.logoPosition === 'left' && (
                <img
                  src={config.logoDataUrl}
                  alt="لوگوی سازمان"
                  referrerPolicy="no-referrer"
                  style={{ height: `${config.logoSize}px`, width: 'auto' }}
                  className={`object-contain shrink-0 ${isAccentBar ? 'bg-white/95 p-1 rounded-sm' : ''}`}
                />
              )}
            </div>
          </div>
        )}
      </header>
    );
  };

  const canShowEditButton = Boolean(onEditSection) && !isClosed;

  const renderEditButton = (sectionKey: EditableSectionKey, label: string, className = '') => {
    if (!canShowEditButton || !onEditSection) return null;
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onEditSection(sectionKey);
        }}
        title={`ویرایش بخش ${label}`}
        aria-label={`ویرایش بخش ${label}`}
        className={`no-print inline-flex items-center justify-center rounded-md border border-slate-200 bg-white/95 p-1 text-slate-500 shadow-2xs hover:border-blue-400 hover:bg-blue-50 hover:text-blue-700 transition-colors cursor-pointer shrink-0 ${className}`}
      >
        <Pencil className="w-3.5 h-3.5" />
      </button>
    );
  };

  const renderSectionHeading = (title: string, editKey?: EditableSectionKey) => (
    <h2
      className="font-bold pt-2 mb-3 mt-6 flex items-center justify-between gap-2"
      style={{
        color: config.accentColor,
        borderTop: `1.5px solid ${config.accentColor}`,
        fontSize: `${baseFontPx + 2}px`,
      }}
    >
      <span>{title}</span>
      {editKey && renderEditButton(editKey, title)}
    </h2>
  );

  const infoPairs: [string, string][] = [];
  if (config.showMetaFields.date && data.date) infoPairs.push(['تاریخ برگزاری', data.date]);
  if (config.showMetaFields.time && (data.startTime || data.endTime)) {
    infoPairs.push(['ساعت جلسه', [data.startTime, data.endTime].filter(Boolean).join(' الی ')]);
  }
  if (config.showMetaFields.location && data.location) infoPairs.push(['محل برگزاری', data.location]);
  if (data.chairperson) infoPairs.push(['رئیس جلسه', data.chairperson]);
  if (data.secretary) infoPairs.push(['دبیر جلسه', data.secretary]);
  if (config.showMetaFields.number && data.documentNumber) {
    infoPairs.push(['شماره صورت‌جلسه', data.documentNumber]);
  }

  const orderedSections = [...config.sections];
  const metaSecIdx = orderedSections.findIndex((s) => s.id === 'metadata');
  const attSecIdx = orderedSections.findIndex((s) => s.id === 'attendees');
  if (metaSecIdx !== -1 && attSecIdx !== -1 && attSecIdx < metaSecIdx) {
    const [attItem] = orderedSections.splice(attSecIdx, 1);
    const newMetaIdx = orderedSections.findIndex((s) => s.id === 'metadata');
    orderedSections.splice(newMetaIdx + 1, 0, attItem);
  }

  const printMarginMap = { narrow: 14, normal: 18, wide: 24 } as const;
  const printBaseMargin = printMarginMap[config.margins] ?? 18;
  const printHasBorder = config.pageBorder === 'single' || config.pageBorder === 'double';
  const printOuterMargin = printHasBorder ? Math.max(10, printBaseMargin - 4) : printBaseMargin;
  const printBottomMargin = Math.max(16, printOuterMargin + 4);
  const safeAccent = /^#[0-9a-fA-F]{3,8}$/.test(config.accentColor.trim())
    ? config.accentColor.trim()
    : '#1E3A8A';
  const printPageBorderCss =
    config.pageBorder === 'double'
      ? `border: 4px double ${safeAccent};`
      : config.pageBorder === 'single'
        ? `border: 1.5px solid ${safeAccent};`
        : '';
  const printFooterEscaped = toPersianDigits(config.footerText.trim())
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, ' ');
  const printFooterPrefix = printFooterEscaped ? `${printFooterEscaped}   |   ` : '';

  return (
    <div
      className="print-zoom-shell origin-top transition-transform duration-150"
      style={{
        transform: `scale(${zoom})`,
        width: `${dims.widthPx}px`,
        marginBottom: `${(zoom - 1) * dims.minHeightPx}px`,
      }}
    >
      <style media="print">{`
        @page {
          size: ${config.pageSize};
          margin: ${printOuterMargin}mm ${printOuterMargin}mm ${printBottomMargin}mm ${printOuterMargin}mm;
          ${printHasBorder ? `padding: 7mm 7mm 8mm 7mm; ${printPageBorderCss}` : ''}
          @bottom-center {
            content: "${printFooterPrefix}صفحه " counter(page, persian) " از " counter(pages, persian);
            direction: rtl;
            font-family: "Vazirmatn", "Noto Sans Arabic", sans-serif;
            font-size: 9pt;
            color: #475569;
          }
        }
      `}</style>
      <article
        dir="rtl"
        className={`print-sheet bg-white text-slate-900 shadow-[0_6px_30px_rgba(15,23,42,0.08)] border border-slate-200 flex flex-col justify-between ${fontClass}`}
        style={{
          width: `${dims.widthPx}px`,
          minHeight: `${dims.minHeightPx}px`,
          padding: `${paddingPx}px`,
          fontSize: `${baseFontPx}px`,
          lineHeight,
        }}
      >
        <div
          className="print-sheet-inner flex-1 flex flex-col"
          style={config.pageBorder !== 'none' ? { ...borderStyle, padding: '22px' } : undefined}
        >
          {renderHeader()}

          <div className="relative flex items-center justify-center mb-3.5">
            <h1
              className="text-center font-bold text-slate-950 leading-snug"
              style={{ fontSize: `${baseFontPx + 5}px` }}
            >
              {toPersianDigits(data.title) || 'عنوان صورت‌جلسه'}
            </h1>
            {renderEditButton('metadata', 'اطلاعات صورت‌جلسه', ' mr-2')}
          </div>

          {orderedSections.map((section) => {
            if (!section.visible) return null;

            if (section.id === 'attendees') {
              if (!data.attendees || data.attendees.length === 0) return null;
              const presentList = data.attendees.filter(
                (a) => a.status === 'present' || (!a.status && a.present !== false)
              );
              const lateList = data.attendees.filter((a) => a.status === 'late');
              const absentList = data.attendees.filter(
                (a) => a.status === 'absent' || (!a.status && a.present === false)
              );
              if (presentList.length === 0 && lateList.length === 0 && absentList.length === 0) return null;

              return (
                <section key={section.id} className="mb-4 relative group">
                  {renderEditButton(
                    'attendees',
                    'حاضرین و غایبین',
                    'absolute top-1.5 left-1.5 z-10'
                  )}
                  <div
                    className="border border-slate-200 bg-slate-50/70 divide-y divide-slate-200"
                    style={{
                      fontSize: `${Math.max(10, baseFontPx - 2)}px`,
                      lineHeight: 1.45,
                    }}
                  >
                    {presentList.length > 0 && (
                      <div className="px-3 py-1.5 pl-9 text-slate-800 flex items-baseline gap-2">
                        <span className="font-bold text-slate-950 shrink-0">حاضرین:</span>
                        <span>{presentList.map((a) => toPersianDigits(a.name)).join('، ')}</span>
                      </div>
                    )}
                    {lateList.length > 0 && (
                      <div className="px-3 py-1.5 pl-9 text-slate-800 flex items-baseline gap-2">
                        <span className="font-bold text-amber-800 shrink-0">با تأخیر:</span>
                        <span>{lateList.map((a) => toPersianDigits(a.name)).join('، ')}</span>
                      </div>
                    )}
                    {absentList.length > 0 && (
                      <div className="px-3 py-1.5 pl-9 text-slate-800 flex items-baseline gap-2">
                        <span className="font-bold text-red-800 shrink-0">غایبین:</span>
                        <span>{absentList.map((a) => toPersianDigits(a.name)).join('، ')}</span>
                      </div>
                    )}
                  </div>
                </section>
              );
            }

            if (section.id === 'metadata' && infoPairs.length > 0) {
              return (
                <section key={section.id} className="mb-4 relative group">
                  {renderEditButton(
                    'metadata',
                    'اطلاعات صورت‌جلسه',
                    'absolute top-1.5 left-1.5 z-10'
                  )}
                  <div className="grid grid-cols-2 border border-slate-200 bg-slate-50/70">
                    {infoPairs.map(([label, value], i) => (
                      <div
                        key={label}
                        className={`px-3 py-2 text-slate-800 border-slate-200 tabular-nums ${
                          i % 2 === 0 ? 'border-l' : 'pl-8'
                        } ${i < infoPairs.length - (infoPairs.length % 2 === 0 ? 2 : 1) ? 'border-b' : ''}`}
                        style={{ fontSize: `${baseFontPx - 1}px` }}
                      >
                        <span className="font-semibold text-slate-700">{label}: </span>
                        <span>{toPersianDigits(value)}</span>
                      </div>
                    ))}
                  </div>
                </section>
              );
            }

            if (section.id === 'agenda' && data.agendaItems.length > 0) {
              return (
                <section key={section.id}>
                  {renderSectionHeading('دستور جلسه', 'agenda')}
                  <ol className="space-y-1.5 pr-1 tabular-nums">
                    {data.agendaItems.map((item, idx) => (
                      <li key={item.id} className="flex items-start gap-2">
                        <span className="font-bold shrink-0" style={{ color: config.accentColor }}>
                          {toPersianDigits(idx + 1)}.
                        </span>
                        <span className="text-slate-800">{toPersianDigits(item.text)}</span>
                      </li>
                    ))}
                  </ol>
                  {renderSectionComments('agenda')}
                </section>
              );
            }

            if (section.id === 'summary' && data.summary.trim()) {
              return (
                <section key={section.id}>
                  {renderSectionHeading('شرح مذاکرات و گزارش مباحث', 'summary')}
                  <div className="space-y-1.5 text-right text-slate-800 whitespace-pre-line">
                    {toPersianDigits(data.summary)}
                  </div>
                  {renderSectionComments('summary')}
                </section>
              );
            }

            if (section.id === 'resolutions' && data.resolutions.length > 0) {
              return (
                <section key={section.id}>
                  {renderSectionHeading('مصوبات', 'resolutions')}
                  <ol className="space-y-1.5 pr-1 tabular-nums">
                    {data.resolutions.map((item, idx) => (
                      <li key={item.id} className="flex items-start gap-2">
                        <span className="font-bold shrink-0" style={{ color: config.accentColor }}>
                          {toPersianDigits(idx + 1)}.
                        </span>
                        <span className="text-slate-800">{toPersianDigits(item.text)}</span>
                      </li>
                    ))}
                  </ol>
                  {renderSectionComments('resolutions')}
                </section>
              );
            }

            if (section.id === 'decisions' && data.decisions.length > 0) {
              return (
                <section key={section.id}>
                  {renderSectionHeading('پیگیری اقدامات', 'decisions')}
                  <table
                    className="w-full border-collapse tabular-nums"
                    style={{ fontSize: `${baseFontPx - 1}px` }}
                  >
                    <thead>
                      <tr style={{ backgroundColor: config.accentColor, color: '#ffffff' }}>
                        <th className="py-2 px-2 text-center font-semibold border border-slate-300 w-10">
                          ردیف
                        </th>
                        <th className="py-2 px-2.5 text-right font-semibold border border-slate-300">
                          شرح اقدام اجرایی
                        </th>
                        <th className="py-2 px-2.5 text-center font-semibold border border-slate-300 w-28">
                          مسئول پیگیری
                        </th>
                        <th className="py-2 px-2 text-center font-semibold border border-slate-300 w-24">
                          مهلت انجام
                        </th>
                        <th className="py-2 px-2 text-center font-semibold border border-slate-300 w-24">
                          وضعیت
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.decisions.map((dec, idx) => (
                        <tr key={dec.id} className={idx % 2 === 1 ? 'bg-slate-50' : 'bg-white'}>
                          <td className="py-2 px-2 text-center border border-slate-300 font-semibold">
                            {toPersianDigits(idx + 1)}
                          </td>
                          <td className="py-2 px-2.5 border border-slate-300 text-slate-900">
                            {toPersianDigits(dec.title)}
                          </td>
                          <td className="py-2 px-2.5 text-center border border-slate-300 text-slate-700">
                            {toPersianDigits(dec.owner) || '—'}
                          </td>
                          <td className="py-2 px-2 text-center border border-slate-300 text-slate-700">
                            {toPersianDigits(dec.deadline) || '—'}
                          </td>
                          <td className="py-2 px-2 text-center border border-slate-300 font-medium text-slate-800">
                            {toPersianDigits(dec.status)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {renderSectionComments('decisions')}
                </section>
              );
            }

            if (section.id === 'nextMeeting' && data.nextMeeting.trim()) {
              return (
                <section key={section.id}>
                  {renderSectionHeading('جلسه بعدی و توضیحات تکمیلی', 'nextMeeting')}
                  <p className="text-slate-800 whitespace-pre-line">
                    {toPersianDigits(data.nextMeeting)}
                  </p>
                </section>
              );
            }

            if (section.id === 'signatories' && (data.signatories.length > 0 || canInteractShared)) {
              const gridColsClass =
                config.signatureColumns === 2
                  ? 'grid-cols-2'
                  : config.signatureColumns === 4
                    ? 'grid-cols-4'
                    : 'grid-cols-3';

              const signatoryAttendees = (data.attendees || []).filter(
                (a) => a.isSignatory && a.status !== 'absent' && a.present !== false
              );
              const displayedSignatories =
                signatoryAttendees.length > 0
                  ? signatoryAttendees.map((a) => ({ id: a.id, name: a.name, role: a.role, email: a.email }))
                  : data.signatories.length > 0
                    ? data.signatories.filter((s: { name?: string; email?: string }) => {
                        const attMatch = (data.attendees || []).find(
                          (at) => at.email && s.email && normalizeEmail(at.email) === normalizeEmail(s.email)
                        );
                        return !attMatch || (attMatch.status !== 'absent' && attMatch.present !== false);
                      })
                    : (collaboration?.participants || []).map((p, idx) => ({
                        id: `part-${idx}`,
                        name: p.name || p.email,
                        role:
                          normalizeEmail(p.email) === normalizeEmail(collaboration?.chairpersonName)
                            ? 'رئیس جلسه'
                            : 'عضو جلسه',
                        email: p.email,
                      }));

              return (
                <section key={section.id} className="mt-2">
                  {renderSectionHeading('امضاکنندگان و تایید نهایی', 'signatories')}
                  {displayedSignatories.length > 0 && (
                    <div className={`grid ${gridColsClass} gap-3`}>
                      {displayedSignatories.map((sig) => {
                        const matchedApproval = findApprovalForSignatory(sig);
                        return (
                          <div
                            key={sig.id}
                            className={`border p-3 text-center flex flex-col justify-between min-h-[108px] ${
                              matchedApproval
                                ? 'border-emerald-300 bg-emerald-50/30'
                                : 'border-slate-200'
                            }`}
                          >
                            <div>
                              <div
                                className="font-bold text-slate-900"
                                style={{ fontSize: `${baseFontPx - 1}px` }}
                              >
                                {toPersianDigits(sig.name)}
                              </div>
                              {sig.role && (
                                <div
                                  className="text-slate-500 mt-0.5"
                                  style={{ fontSize: `${baseFontPx - 3}px` }}
                                >
                                  {toPersianDigits(sig.role)}
                                </div>
                              )}
                            </div>

                            {canInteractShared ? (
                              <div
                                className="pt-4 space-y-0.5 tabular-nums"
                                style={{ fontSize: `${baseFontPx - 3}px` }}
                              >
                                {matchedApproval ? (
                                  <>
                                    <div className="inline-flex items-center justify-center gap-1 font-bold text-emerald-700">
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      <span>تایید شده</span>
                                    </div>
                                    {matchedApproval.approvedAtLabel && (
                                      <div
                                        className="text-slate-500"
                                        style={{ fontSize: `${Math.max(9, baseFontPx - 5)}px` }}
                                      >
                                        {toPersianDigits(matchedApproval.approvedAtLabel)}
                                      </div>
                                    )}
                                  </>
                                ) : (
                                  <div className="inline-flex items-center justify-center gap-1 font-medium text-amber-700">
                                    <Clock className="w-3.5 h-3.5" />
                                    <span>منتظر تایید</span>
                                  </div>
                                )}
                              </div>
                            ) : (
                              <div
                                className="text-slate-300 pt-6"
                                style={{ fontSize: `${baseFontPx - 4}px` }}
                              >
                                محل امضا
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            }

            return null;
          })}

          {/* Collaboration Member Approval & Chairperson Final Close Bar */}
          {canInteractShared && collaboration && (
            <div className="no-print mt-6 rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3 font-vazirmatn text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="font-bold text-slate-900">
                    وضعیت تایید اعضای گروه و بستن صورت‌جلسه
                  </div>
                  <div className="text-[11px] text-slate-600 tabular-nums">
                    {[
                      `${toPersianDigits(
                        approvalQuorum ? approvalQuorum.approvedCount : collaboration.approvals.length
                      )} از ${toPersianDigits(
                        approvalQuorum
                          ? approvalQuorum.totalParticipants
                          : collaboration.participants.length
                      )} عضو تایید کرده‌اند`,
                      !isClosed && approvalQuorum && approvalQuorum.totalParticipants > 0
                        ? `حداقل نصاب بستن (دوسوم): ${toPersianDigits(
                            approvalQuorum.requiredApprovals
                          )} نفر`
                        : '',
                      collaboration.createdAtLabel
                        ? `ایجاد: ${toPersianDigits(collaboration.createdAtLabel)}`
                        : '',
                      isClosed && collaboration.closedAtLabel
                        ? `بسته شده: ${toPersianDigits(collaboration.closedAtLabel)}`
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </div>

                {isClosed && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700">
                    <Lock className="w-3.5 h-3.5" />
                    تایید و بسته شده توسط رئیس جلسه
                  </span>
                )}
              </div>

              {/* Participant Approval Status Summary List */}
              {collaboration.participants.length > 0 && (
                <div className="rounded-md border border-slate-200 bg-white divide-y divide-slate-100 px-3">
                  {collaboration.participants.map((p) => {
                    const app = collaboration.approvals.find((a) => a.email === p.email);
                    return (
                      <div
                        key={p.email}
                        className="py-1.5 flex items-center justify-between gap-2 text-[11px]"
                      >
                        <span className="font-medium text-slate-800 truncate">
                          {toPersianDigits(p.name || p.email)}
                        </span>
                        {app ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 shrink-0 tabular-nums">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            تایید شده{app.approvedAtLabel ? ` (${toPersianDigits(app.approvedAtLabel)})` : ''}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-medium text-amber-700 shrink-0">
                            <Clock className="w-3.5 h-3.5" />
                            منتظر تایید
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {actionError && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-800">
                  {actionError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                {/* Member Approval Action (allowed both before and after closing) */}
                {myApproval ? (
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
                    <ShieldCheck className="w-4 h-4 text-emerald-700" />
                    <span>
                      شما این صورت‌جلسه را تایید کرده‌اید (ثبت دائم و غیرقابل تغییر)
                    </span>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={approving}
                      onClick={() => void handleApproveClick()}
                      className="inline-flex items-center gap-2 rounded-md bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60 transition-colors"
                    >
                      <ShieldCheck className="w-4 h-4" />
                      {approving ? 'در حال ثبت تاییدیه...' : 'این صورت‌جلسه مورد تایید من است'}
                    </button>
                    {isClosed && (
                      <span className="text-[11px] text-slate-600">
                        صورت‌جلسه بسته شده اما همچنان می‌توانید تاییدیه خود را ثبت کنید.
                      </span>
                    )}
                  </div>
                )}

                {/* Chairperson Final Close Action (requires at least 2/3 participant approvals) */}
                {collaboration.isChairperson && !isClosed && (
                  <div className="flex flex-col items-start sm:items-end gap-1.5">
                    {approvalQuorum && !approvalQuorum.canClose ? (
                      <>
                        <button
                          type="button"
                          disabled
                          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-slate-100 px-3.5 py-2 text-xs font-semibold text-slate-400 cursor-not-allowed"
                        >
                          <Lock className="w-3.5 h-3.5" />
                          تایید نهایی و بستن صورت‌جلسه (رئیس جلسه)
                        </button>
                        <span className="text-[11px] font-medium text-amber-800 tabular-nums">
                          برای بستن صورت‌جلسه تایید حداقل دوسوم اعضا (
                          {toPersianDigits(approvalQuorum.requiredApprovals)} از{' '}
                          {toPersianDigits(approvalQuorum.totalParticipants)} نفر) لازم است —{' '}
                          {toPersianDigits(approvalQuorum.remainingApprovals)} تایید دیگر باقی مانده.
                        </span>
                      </>
                    ) : confirmCloseOpen ? (
                      <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2">
                        <span className="text-[11px] font-medium text-amber-950">
                          پس از بستن، محتوای صورت‌جلسه قفل می‌شود و قابل ویرایش نخواهد بود (اما اعضای باقی‌مانده همچنان می‌توانند تاییدیه خود را ثبت کنند). مطمئن هستید؟
                        </span>
                        <button
                          type="button"
                          disabled={closing}
                          onClick={() => void handleCloseClick()}
                          className="rounded bg-slate-900 px-3 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                        >
                          {closing ? 'در حال بستن...' : 'بله، صورت‌جلسه بسته شود'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmCloseOpen(false)}
                          className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700"
                        >
                          انصراف
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmCloseOpen(true)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-900 bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-900 hover:text-white transition-colors"
                      >
                        <Lock className="w-3.5 h-3.5" />
                        تایید نهایی و بستن صورت‌جلسه (رئیس جلسه)
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          <footer
            className="no-print mt-auto pt-4 border-t border-slate-200 text-center text-slate-500 tabular-nums"
            style={{ fontSize: `${Math.max(10, baseFontPx - 3)}px` }}
          >
            {toPersianDigits(
              [config.footerText.trim(), 'صفحه ۱ از ۱'].filter(Boolean).join('   |   ')
            )}
          </footer>
        </div>
      </article>
    </div>
  );
};
