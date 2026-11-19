import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Download,
  Eye,
  FolderOpen,
  Loader2,
  Lock,
  LogIn,
  Pencil,
  Search,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { normalizeEmail } from '../firebase/schemas';
import type { SavedMinutesFile } from '../types/minutes';
import { handlePersianDigitInput, toPersianDigits } from '../utils/persianNumbers';
import { LoadingSpinner } from './LoadingSpinner';

type SearchScope = 'all' | 'title' | 'content';
type StatusFilter = 'all' | 'open' | 'closed';

function normalizePersianForSearch(input: string): string {
  return toPersianDigits(input)
    .toLowerCase()
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/\u200c/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface SearchMatchResult {
  matched: boolean;
  snippetLabel?: string;
  snippetText?: string;
}

function buildExcerpt(rawText: string, rawQuery: string): string {
  const cleanText = toPersianDigits(rawText).replace(/\s+/g, ' ').trim();
  if (!cleanText) return '';
  const normText = normalizePersianForSearch(cleanText);
  const normQuery = normalizePersianForSearch(rawQuery);
  const idx = normText.indexOf(normQuery);
  if (idx < 0) {
    return cleanText.length > 110 ? `${cleanText.slice(0, 110)}...` : cleanText;
  }
  const start = Math.max(0, idx - 32);
  const end = Math.min(cleanText.length, idx + normQuery.length + 58);
  const prefix = start > 0 ? '...' : '';
  const suffix = end < cleanText.length ? '...' : '';
  return `${prefix}${cleanText.slice(start, end)}${suffix}`;
}

function matchFileByQuery(
  file: SavedMinutesFile,
  rawQuery: string,
  scope: SearchScope
): SearchMatchResult {
  const tokens = normalizePersianForSearch(rawQuery).split(' ').filter(Boolean);
  if (tokens.length === 0) return { matched: true };

  const titleFields = [
    file.fileName,
    file.title,
    file.minutesData?.title || '',
    file.organizationName,
    file.minutesData?.documentNumber || '',
    file.meetingDate,
    file.groupName || '',
    file.chairpersonName || '',
    file.creatorName || '',
  ];

  const contentSections: { label: string; text: string }[] = [
    {
      label: 'دستور جلسه',
      text: (file.minutesData?.agendaItems || []).map((a) => a.text).join(' — '),
    },
    {
      label: 'شرح مذاکرات',
      text: file.minutesData?.summary || '',
    },
    {
      label: 'مصوبات',
      text: (file.minutesData?.resolutions || []).map((r) => r.text).join(' — '),
    },
    {
      label: 'پیگیری اقدامات',
      text: (file.minutesData?.decisions || [])
        .map((d) => [d.title, d.owner, d.deadline, d.status].filter(Boolean).join(' '))
        .join(' — '),
    },
    {
      label: 'حاضرین و غایبین',
      text: (file.minutesData?.attendees || [])
        .map((a) => [a.name, a.role].filter(Boolean).join(' '))
        .join('، '),
    },
    {
      label: 'مشخصات جلسه',
      text: [
        file.minutesData?.location || '',
        file.minutesData?.chairperson || '',
        file.minutesData?.secretary || '',
        file.minutesData?.attachment || '',
      ]
        .filter(Boolean)
        .join(' — '),
    },
    {
      label: 'جلسه بعدی و امضاکنندگان',
      text: [
        file.minutesData?.nextMeeting || '',
        ...(file.minutesData?.signatories || []).map((s) => `${s.name} ${s.role}`),
      ]
        .filter(Boolean)
        .join(' — '),
    },
  ];

  const titleCombined = normalizePersianForSearch(titleFields.join(' '));
  const contentCombined = normalizePersianForSearch(
    contentSections.map((s) => s.text).join(' ')
  );

  const pool =
    scope === 'title'
      ? titleCombined
      : scope === 'content'
        ? contentCombined
        : `${titleCombined} ${contentCombined}`;

  const allTokensMatch = tokens.every((tok) => pool.includes(tok));
  if (!allTokensMatch) return { matched: false };

  if (scope !== 'title') {
    for (const sec of contentSections) {
      const normSec = normalizePersianForSearch(sec.text);
      const matchedToken = tokens.find((tok) => normSec.includes(tok));
      if (matchedToken) {
        return {
          matched: true,
          snippetLabel: sec.label,
          snippetText: buildExcerpt(sec.text, matchedToken),
        };
      }
    }
  }

  return { matched: true };
}

interface SavedFilesPanelProps {
  isAuthenticated: boolean;
  authReady: boolean;
  isSigningIn: boolean;
  currentUserUid: string;
  currentUserEmail: string;
  onSignIn: () => void;
  files: SavedMinutesFile[];
  filesLoading: boolean;
  activeFileId: string | null;
  onOpenFile: (file: SavedMinutesFile) => void;
  onDownloadFileWord: (file: SavedMinutesFile) => Promise<void>;
  onDownloadFilePdf: (file: SavedMinutesFile) => Promise<void>;
  onRenameFile: (fileId: string, newName: string) => Promise<void>;
  onDeleteFile: (fileId: string) => Promise<void>;
  defaultFilterNonce?: number;
}

export const SavedFilesPanel: React.FC<SavedFilesPanelProps> = ({
  isAuthenticated,
  authReady,
  isSigningIn,
  currentUserUid,
  currentUserEmail,
  onSignIn,
  files,
  filesLoading,
  activeFileId,
  onOpenFile,
  onDownloadFileWord,
  onDownloadFilePdf,
  onRenameFile,
  onDeleteFile,
  defaultFilterNonce,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchScope, setSearchScope] = useState<SearchScope>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('open');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [downloadingTarget, setDownloadingTarget] = useState<{
    id: string;
    format: 'word' | 'pdf';
  } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (defaultFilterNonce !== undefined) {
      setStatusFilter('open');
    }
  }, [defaultFilterNonce]);

  const normalizedMyEmail = normalizeEmail(currentUserEmail);

  const statusCounts = useMemo(() => {
    const openCount = files.filter((f) => f.status !== 'closed').length;
    const closedCount = files.filter((f) => f.status === 'closed').length;
    return { all: files.length, open: openCount, closed: closedCount };
  }, [files]);

  const filteredEntries = useMemo(() => {
    return files
      .filter((file) => {
        if (statusFilter === 'open') return file.status !== 'closed';
        if (statusFilter === 'closed') return file.status === 'closed';
        return true;
      })
      .map((file) => ({
        file,
        match: matchFileByQuery(file, searchQuery, searchScope),
      }))
      .filter((entry) => entry.match.matched);
  }, [files, statusFilter, searchQuery, searchScope]);

  const handleRenameSubmit = async (fileId: string) => {
    const trimmed = editingName.trim();
    if (!trimmed) return;
    setActionError(null);
    try {
      await onRenameFile(fileId, trimmed);
      setEditingId(null);
      setEditingName('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'خطا در تغییر نام فایل');
    }
  };

  const handleDeleteConfirm = async (fileId: string) => {
    setActionError(null);
    try {
      await onDeleteFile(fileId);
      setConfirmDeleteId(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'خطا در حذف فایل');
    }
  };

  const handleExportRow = async (file: SavedMinutesFile, format: 'word' | 'pdf') => {
    setActionError(null);
    setDownloadingTarget({ id: file.id, format });
    try {
      if (format === 'pdf') {
        await onDownloadFilePdf(file);
      } else {
        await onDownloadFileWord(file);
      }
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : format === 'pdf'
            ? 'خطا در تولید فایل PDF'
            : 'خطا در تولید فایل Word'
      );
    } finally {
      setDownloadingTarget(null);
    }
  };

  if (!authReady) {
    return (
      <div className="py-12">
        <LoadingSpinner size="md" label="در حال بررسی وضعیت حساب کاربری..." />
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="space-y-5 pb-8">
        <section className="rounded-xl border border-slate-200 bg-slate-50/70 p-5 space-y-4 text-right">
          <div className="space-y-1.5">
            <h3 className="text-sm font-bold text-slate-900">پنل مدیریت صورت‌جلسات باز و بسته</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              با ورود از طریق حساب گوگل، تمام صورت‌جلسات ساخته‌شده توسط شما و صورت‌جلساتی که از طریق گروه‌ها با شما به اشتراک گذاشته شده‌اند در این پنل لیست می‌شوند و می‌توانید نظرات یا تاییدیه خود را ثبت کنید.
            </p>
          </div>

          <button
            type="button"
            disabled={isSigningIn}
            onClick={onSignIn}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors"
          >
            {isSigningIn ? (
              <LoadingSpinner size="sm" inline label="در حال اتصال به گوگل..." />
            ) : (
              <>
                <LogIn className="w-4 h-4" />
                ورود با حساب گوگل
              </>
            )}
          </button>
        </section>
      </div>
    );
  }

  const hasActiveSearch = searchQuery.trim().length > 0;

  return (
    <div className="space-y-5 pb-8">
      {/* Open / Closed Minutes Directory */}
      <section className="space-y-3">
        {actionError && (
          <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
            {actionError}
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">
            مدیریت صورت‌جلسات ({toPersianDigits(files.length)})
          </h3>
          {hasActiveSearch && (
            <span className="text-[11px] font-medium text-blue-700 tabular-nums">
              {toPersianDigits(filteredEntries.length)} مورد
            </span>
          )}
        </div>

        {/* Open vs Closed Segmented Control */}
        <div className="grid grid-cols-3 gap-1 p-0.5 rounded-md bg-slate-200/70 tabular-nums">
          {(
            [
              ['open', `باز (${toPersianDigits(statusCounts.open)})`],
              ['closed', `بسته (${toPersianDigits(statusCounts.closed)})`],
              ['all', `همه (${toPersianDigits(statusCounts.all)})`],
            ] as [StatusFilter, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              className={`py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                statusFilter === key
                  ? 'bg-white text-slate-900 shadow-sm font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {files.length > 0 && (
          <div className="space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => handlePersianDigitInput(e, setSearchQuery)}
                placeholder="جستجو بر اساس عنوان، نام گروه، رئیس، دبیر، مصوبات یا متن..."
                className="w-full rounded-md border border-slate-300 bg-white pr-8 pl-8 py-2 text-xs focus:border-blue-600 focus:outline-none"
              />
              {hasActiveSearch && (
                <button
                  type="button"
                  aria-label="پاک کردن جستجو"
                  onClick={() => setSearchQuery('')}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-0.5"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>


          </div>
        )}

        {filesLoading ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin text-blue-700" />
            <span>در حال بارگذاری صورت‌جلسات...</span>
          </div>
        ) : filteredEntries.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-300 p-6 text-center space-y-2">
            <div className="text-xs font-semibold text-slate-700">
              {files.length === 0
                ? 'هنوز صورت‌جلسه‌ای برای شما ثبت یا به اشتراک گذاشته نشده است'
                : 'صورت‌جلسه‌ای با این فیلتر یا عبارت جستجو پیدا نشد'}
            </div>
            <div className="text-[11px] text-slate-500">
              {files.length === 0
                ? 'با دکمه «ذخیره در حساب» در بالای صفحه صورت‌جلسه فعلی را ثبت کنید یا منتظر اشتراک‌گذاری توسط اعضای گروه باشید.'
                : 'وضعیت فیلتر یا عبارت جستجو را تغییر دهید.'}
            </div>
            {(hasActiveSearch || statusFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSearchScope('all');
                  setStatusFilter('all');
                }}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
              >
                نمایش همه صورت‌جلسات
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredEntries.map(({ file, match }) => {
              const isActive = file.id === activeFileId;
              const isEditing = editingId === file.id;
              const isConfirmDelete = confirmDeleteId === file.id;
              const isClosed = file.status === 'closed';
              const isCreator = file.creatorUid === currentUserUid;
              const isChair =
                Boolean(normalizedMyEmail) && file.chairpersonEmail === normalizedMyEmail;
              const canEditThis = !isClosed && (file.source === 'personal' || isCreator || isChair);
              const canDeleteThis = !isClosed && (file.source === 'personal' || isCreator);

              return (
                <div
                  key={file.id}
                  className={`rounded-lg border p-3 space-y-2.5 transition-colors ${
                    isActive
                      ? 'border-blue-700 bg-blue-50/40'
                      : isClosed
                        ? 'border-slate-200 bg-slate-50/50 hover:border-slate-300'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  {isEditing ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={editingName}
                        onChange={(e) => handlePersianDigitInput(e, setEditingName)}
                        className="flex-1 rounded-md border border-blue-500 bg-white px-2.5 py-1.5 text-xs focus:outline-none"
                        autoFocus
                      />
                      <button
                        type="button"
                        onClick={() => void handleRenameSubmit(file.id)}
                        className="p-1.5 rounded-md bg-blue-700 text-white hover:bg-blue-800"
                        aria-label="تایید نام جدید"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(null);
                          setEditingName('');
                        }}
                        className="p-1.5 rounded-md border border-slate-300 bg-white text-slate-600 hover:text-slate-900"
                        aria-label="انصراف"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex items-center gap-2">
                          <span className="text-xs font-bold text-slate-900 truncate">
                            {toPersianDigits(file.fileName)}
                          </span>
                          {isActive && (
                            <span className="text-[10px] font-semibold text-blue-700 shrink-0">
                              (باز در پیش‌نمایش)
                            </span>
                          )}
                        </div>

                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-semibold shrink-0 ${
                            isClosed ? 'text-slate-600' : 'text-emerald-700'
                          }`}
                        >
                          {isClosed ? (
                            <>
                              <Lock className="w-3 h-3" />
                              بسته (تایید رئیس)
                            </>
                          ) : (
                            <>
                              <Unlock className="w-3 h-3" />
                              باز
                            </>
                          )}
                        </span>
                      </div>

                      {/* Role & Group line (zero pills, middle-dot separators) */}
                      <div className="text-[11px] text-slate-600 leading-relaxed tabular-nums">
                        {[
                          file.groupName ? `گروه: ${toPersianDigits(file.groupName)}` : '',
                          file.creatorName ? `دبیر: ${toPersianDigits(file.creatorName)}` : '',
                          file.chairpersonName
                            ? `رئیس جلسه: ${toPersianDigits(file.chairpersonName)}${isChair ? ' (شما)' : ''}`
                            : '',
                          file.participantEmails.length > 1
                            ? `${toPersianDigits(file.participantEmails.length)} عضو`
                            : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>

                      {/* Dates: Created & Closed timestamps */}
                      <div className="text-[11px] text-slate-500 leading-relaxed tabular-nums">
                        {[
                          file.createdAtLabel
                            ? `تاریخ ایجاد: ${toPersianDigits(file.createdAtLabel)}`
                            : '',
                          file.closedAtLabel
                            ? `تاریخ بسته شدن: ${toPersianDigits(file.closedAtLabel)}`
                            : '',
                          !file.closedAtLabel && file.updatedAtLabel
                            ? `آخرین ویرایش: ${toPersianDigits(file.updatedAtLabel)}`
                            : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>

                      {hasActiveSearch && match.snippetText && (
                        <div className="mt-1 rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-700 leading-relaxed">
                          <span className="font-semibold text-slate-900">
                            {match.snippetLabel}:{' '}
                          </span>
                          <span>{match.snippetText}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {isConfirmDelete ? (
                    <div className="flex items-center justify-between gap-2 rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5">
                      <span className="text-[11px] font-medium text-red-800">
                        آیا از حذف دائمی این صورت‌جلسه مطمئن هستید؟
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleDeleteConfirm(file.id)}
                          className="rounded bg-red-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-800"
                        >
                          بله، حذف شود
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          انصراف
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenFile(file)}
                          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap"
                        >
                          {canEditThis ? (
                            <>
                              <FolderOpen className="w-3.5 h-3.5 text-blue-700" />
                              باز کردن و ویرایش
                            </>
                          ) : (
                            <>
                              <Eye className="w-3.5 h-3.5 text-slate-600" />
                              مشاهده و نظرات
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={downloadingTarget !== null}
                          onClick={() => void handleExportRow(file, 'pdf')}
                          className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50/70 px-2.5 py-1 text-xs font-medium text-blue-800 hover:bg-blue-100 disabled:opacity-50 transition-colors whitespace-nowrap"
                        >
                          {downloadingTarget?.id === file.id && downloadingTarget.format === 'pdf' ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          دانلود PDF
                        </button>
                        <button
                          type="button"
                          disabled={downloadingTarget !== null}
                          onClick={() => void handleExportRow(file, 'word')}
                          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap"
                        >
                          {downloadingTarget?.id === file.id && downloadingTarget.format === 'word' ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          دانلود Word
                        </button>
                      </div>

                      {(canEditThis || canDeleteThis) && (
                        <div className="flex items-center gap-1">
                          {canEditThis && (
                            <button
                              type="button"
                              aria-label="تغییر نام فایل"
                              onClick={() => {
                                setEditingId(file.id);
                                setEditingName(toPersianDigits(file.fileName));
                              }}
                              className="p-1.5 text-slate-400 hover:text-slate-800 transition-colors"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canDeleteThis && (
                            <button
                              type="button"
                              aria-label="حذف فایل"
                              onClick={() => setConfirmDeleteId(file.id)}
                              className="p-1.5 text-slate-400 hover:text-red-600 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
