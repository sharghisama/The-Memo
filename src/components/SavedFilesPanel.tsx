import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Check,
  Copy,
  Eye,
  FolderOpen,
  Loader2,
  Lock,
  LogIn,
  Pencil,
  Search,
  Trash2,
  Unlock,
  Users,
  X,
} from 'lucide-react';
import { isUserSecretaryOfFile, normalizeEmail } from '../firebase/schemas';
import type { MeetingGroup, SavedMinutesFile } from '../types/minutes';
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
    file.secretaryName || '',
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
  groups: MeetingGroup[];
  archivedFileIds: string[];
  filesLoading: boolean;
  activeFileId: string | null;
  onOpenFile: (file: SavedMinutesFile) => void;
  onPreviewFile: (file: SavedMinutesFile) => void;
  onDuplicateFile: (file: SavedMinutesFile) => Promise<void>;
  onRenameFile: (fileId: string, newName: string) => Promise<void>;
  onDeleteFile: (fileId: string) => Promise<void>;
  onArchiveFile: (fileId: string) => Promise<void>;
  onUnarchiveFile: (fileId: string) => Promise<void>;
  defaultFilterNonce?: number;
  defaultStatusFilter?: StatusFilter;
  defaultArchiveMode?: boolean;
}

export const SavedFilesPanel: React.FC<SavedFilesPanelProps> = ({
  isAuthenticated,
  authReady,
  isSigningIn,
  currentUserUid,
  currentUserEmail,
  onSignIn,
  files,
  groups,
  archivedFileIds,
  filesLoading,
  activeFileId,
  onOpenFile,
  onPreviewFile,
  onDuplicateFile,
  onRenameFile,
  onDeleteFile,
  onArchiveFile,
  onUnarchiveFile,
  defaultFilterNonce,
  defaultStatusFilter = 'open',
  defaultArchiveMode = false,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchScope, setSearchScope] = useState<SearchScope>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(defaultStatusFilter);
  const [selectedGroupFilter, setSelectedGroupFilter] = useState<string>('all');
  const [showArchiveMode, setShowArchiveMode] = useState(defaultArchiveMode);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmArchiveId, setConfirmArchiveId] = useState<string | null>(null);
  const [archivingId, setArchivingId] = useState<string | null>(null);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const normalizedUserEmail = normalizeEmail(currentUserEmail);

  useEffect(() => {
    if (defaultFilterNonce !== undefined) {
      setShowArchiveMode(defaultArchiveMode);
      setSelectedGroupFilter('all');
      setStatusFilter(defaultStatusFilter);
      setConfirmArchiveId(null);
      setConfirmDeleteId(null);
    }
  }, [defaultFilterNonce, defaultStatusFilter, defaultArchiveMode]);

  const archivedIdSet = useMemo(() => new Set(archivedFileIds), [archivedFileIds]);

  const archivedCount = useMemo(
    () => files.filter((f) => archivedIdSet.has(f.id)).length,
    [files, archivedIdSet]
  );

  const modeFiles = useMemo(
    () =>
      files.filter((file) =>
        showArchiveMode ? archivedIdSet.has(file.id) : !archivedIdSet.has(file.id)
      ),
    [files, showArchiveMode, archivedIdSet]
  );

  const groupOptions = useMemo(() => {
    const countsByGroupId = new Map<string, number>();
    let ungrouped = 0;
    for (const f of modeFiles) {
      if (f.groupId) {
        countsByGroupId.set(f.groupId, (countsByGroupId.get(f.groupId) || 0) + 1);
      } else {
        ungrouped += 1;
      }
    }

    const optionMap = new Map<string, { id: string; name: string; count: number }>();
    for (const grp of groups) {
      optionMap.set(grp.id, {
        id: grp.id,
        name: grp.name,
        count: countsByGroupId.get(grp.id) || 0,
      });
    }
    for (const f of files) {
      if (f.groupId && !optionMap.has(f.groupId)) {
        optionMap.set(f.groupId, {
          id: f.groupId,
          name: f.groupName || 'گروه',
          count: countsByGroupId.get(f.groupId) || 0,
        });
      }
    }

    return {
      list: Array.from(optionMap.values()),
      ungroupedCount: ungrouped,
    };
  }, [groups, files, modeFiles]);

  const groupFilteredFiles = useMemo(() => {
    if (selectedGroupFilter === 'all') return modeFiles;
    if (selectedGroupFilter === 'ungrouped') {
      return modeFiles.filter((f) => !f.groupId);
    }
    return modeFiles.filter((f) => f.groupId === selectedGroupFilter);
  }, [modeFiles, selectedGroupFilter]);

  const statusCounts = useMemo(() => {
    const openCount = groupFilteredFiles.filter((f) => f.status !== 'closed').length;
    const closedCount = groupFilteredFiles.filter((f) => f.status === 'closed').length;
    return { all: groupFilteredFiles.length, open: openCount, closed: closedCount };
  }, [groupFilteredFiles]);

  const filteredEntries = useMemo(() => {
    return groupFilteredFiles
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
  }, [groupFilteredFiles, statusFilter, searchQuery, searchScope]);

  const handleToggleArchiveMode = () => {
    const next = !showArchiveMode;
    setShowArchiveMode(next);
    setStatusFilter(next ? 'all' : 'open');
    setConfirmArchiveId(null);
    setConfirmDeleteId(null);
    setActionError(null);
  };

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

  const handleArchiveConfirm = async (fileId: string) => {
    setActionError(null);
    setArchivingId(fileId);
    try {
      await onArchiveFile(fileId);
      setConfirmArchiveId(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'خطا در انتقال به بایگانی');
    } finally {
      setArchivingId(null);
    }
  };

  const handleUnarchiveClick = async (fileId: string) => {
    setActionError(null);
    setArchivingId(fileId);
    try {
      await onUnarchiveFile(fileId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'خطا در خروج از بایگانی');
    } finally {
      setArchivingId(null);
    }
  };

  const handleDuplicateRow = async (file: SavedMinutesFile) => {
    setActionError(null);
    setDuplicatingId(file.id);
    try {
      await onDuplicateFile(file);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'خطا در کپی کردن صورت‌جلسه');
    } finally {
      setDuplicatingId(null);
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

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h3 className="text-sm font-bold text-slate-900 truncate">
              {showArchiveMode
                ? `بایگانی صورت‌جلسات (${toPersianDigits(groupFilteredFiles.length)})`
                : `مدیریت صورت‌جلسات (${toPersianDigits(groupFilteredFiles.length)})`}
            </h3>
            {hasActiveSearch && (
              <span className="text-[11px] font-medium text-blue-700 tabular-nums shrink-0">
                {toPersianDigits(filteredEntries.length)} مورد
              </span>
            )}
          </div>

          {/* Archive Mode Switch */}
          <button
            type="button"
            role="switch"
            aria-checked={showArchiveMode}
            onClick={handleToggleArchiveMode}
            className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              showArchiveMode
                ? 'border-amber-300 bg-amber-50 text-amber-900'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Archive
              className={`w-3.5 h-3.5 shrink-0 ${
                showArchiveMode ? 'text-amber-700' : 'text-slate-500'
              }`}
            />
            <span className="tabular-nums">بایگانی ({toPersianDigits(archivedCount)})</span>
            <span
              dir="ltr"
              aria-hidden="true"
              className={`inline-flex h-4 w-7 items-center rounded-full p-0.5 transition-colors ${
                showArchiveMode ? 'bg-amber-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`h-3 w-3 rounded-full bg-white shadow-sm transition-transform ${
                  showArchiveMode ? 'translate-x-3' : 'translate-x-0'
                }`}
              />
            </span>
          </button>
        </div>

        {/* Group Filter */}
        <div className="flex items-center gap-2">
          <label
            htmlFor="saved-files-group-filter"
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 whitespace-nowrap shrink-0"
          >
            <Users className="w-3.5 h-3.5 text-slate-500" />
            <span>گروه:</span>
          </label>
          <select
            id="saved-files-group-filter"
            value={selectedGroupFilter}
            onChange={(e) => setSelectedGroupFilter(e.target.value)}
            className="flex-1 min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none tabular-nums"
          >
            <option value="all">
              همه گروه‌ها ({toPersianDigits(modeFiles.length)})
            </option>
            {groupOptions.list.map((grp) => (
              <option key={grp.id} value={grp.id}>
                {toPersianDigits(grp.name)} ({toPersianDigits(grp.count)})
              </option>
            ))}
            {(groupOptions.ungroupedCount > 0 || selectedGroupFilter === 'ungrouped') && (
              <option value="ungrouped">
                صورت‌جلسات بدون گروه ({toPersianDigits(groupOptions.ungroupedCount)})
              </option>
            )}
          </select>
          {selectedGroupFilter !== 'all' && (
            <button
              type="button"
              onClick={() => setSelectedGroupFilter('all')}
              aria-label="حذف فیلتر گروه"
              title="نمایش همه گروه‌ها"
              className="p-1.5 rounded-md border border-slate-200 bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {showArchiveMode && (
          <div className="rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-950 leading-relaxed flex items-center justify-between gap-2">
            <span>
              حالت بایگانی روشن است. صورت‌جلسات بایگانی‌شده شما در این بخش نگهداری می‌شوند و می‌توانید هر زمان آن‌ها را از بایگانی خارج کنید.
            </span>
          </div>
        )}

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

        {modeFiles.length > 0 && (
          <div className="space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => handlePersianDigitInput(e, setSearchQuery)}
                placeholder={
                  showArchiveMode
                    ? 'جستجو در صورت‌جلسات بایگانی‌شده...'
                    : 'جستجو بر اساس عنوان، نام گروه، دبیر، مصوبات یا متن...'
                }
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
              {showArchiveMode
                ? modeFiles.length === 0
                  ? 'هنوز هیچ صورت‌جلسه‌ای در بایگانی شما قرار نگرفته است'
                  : 'صورت‌جلسه بایگانی‌شده‌ای با این فیلتر یا عبارت جستجو پیدا نشد'
                : modeFiles.length === 0
                  ? files.length === 0
                    ? 'هنوز صورت‌جلسه‌ای برای شما ثبت یا به اشتراک گذاشته نشده است'
                    : 'همه صورت‌جلسات شما در بخش بایگانی قرار دارند'
                  : 'صورت‌جلسه‌ای با این فیلتر یا عبارت جستجو پیدا نشد'}
            </div>
            <div className="text-[11px] text-slate-500">
              {showArchiveMode
                ? modeFiles.length === 0
                  ? 'در حالت معمولی، با کلیک روی آیکون بایگانی در کنار دکمه حذف هر صورت‌جلسه می‌توانید آن را به این بخش منتقل کنید.'
                  : 'وضعیت فیلتر یا عبارت جستجو را تغییر دهید.'
                : modeFiles.length === 0
                  ? files.length === 0
                    ? 'با دکمه «ذخیره در حساب» در بالای صفحه صورت‌جلسه فعلی را ثبت کنید یا منتظر اشتراک‌گذاری توسط اعضای گروه باشید.'
                    : 'برای مشاهده آن‌ها، سوییچ «بایگانی» در بالای این بخش را روشن کنید.'
                  : 'وضعیت فیلتر یا عبارت جستجو را تغییر دهید.'}
            </div>
            {showArchiveMode && modeFiles.length === 0 ? (
              <button
                type="button"
                onClick={handleToggleArchiveMode}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
              >
                بازگشت به حالت معمولی
              </button>
            ) : (hasActiveSearch || statusFilter !== 'all' || selectedGroupFilter !== 'all') &&
              modeFiles.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSearchScope('all');
                  setSelectedGroupFilter('all');
                  setStatusFilter('all');
                }}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
              >
                نمایش همه صورت‌جلسات
              </button>
            ) : null}
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredEntries.map(({ file, match }) => {
              const isActive = file.id === activeFileId;
              const isEditing = editingId === file.id;
              const isConfirmDelete = confirmDeleteId === file.id;
              const isConfirmArchive = confirmArchiveId === file.id;
              const isClosed = file.status === 'closed';
              const isSecretary = isUserSecretaryOfFile(file, currentUserUid, normalizedUserEmail);
              const isEditor =
                !isSecretary &&
                file.source === 'shared' &&
                Boolean(normalizedUserEmail && (file.editorEmails || []).includes(normalizedUserEmail));
              const canEditThis =
                !isClosed && (file.source === 'personal' || isSecretary || isEditor);
              const canDeleteThis = file.source === 'shared' || !isClosed;

              const secretaryDisplayName =
                file.source === 'shared'
                  ? file.secretaryName || file.secretaryEmail || file.creatorName
                  : file.creatorName;

              const otherParticipantEmails = (file.participantEmails || [])
                .map((em) => normalizeEmail(em))
                .filter((em) => em && em !== normalizedUserEmail);
              const remainingEditorEmails = (file.editorEmails || [])
                .map((em) => normalizeEmail(em))
                .filter((em) => em && em !== normalizedUserEmail && otherParticipantEmails.includes(em));
              const nextSecretaryEmail = remainingEditorEmails[0] || otherParticipantEmails[0] || '';
              const nextSecretaryParticipant = nextSecretaryEmail
                ? (file.participants || []).find(
                    (p) => normalizeEmail(p.email) === nextSecretaryEmail
                  )
                : undefined;
              const nextSecretaryLabel =
                nextSecretaryParticipant?.name || nextSecretaryEmail;
              const isNextFromEditors = Boolean(remainingEditorEmails[0]);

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
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => onPreviewFile(file)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onPreviewFile(file);
                        }
                      }}
                      title="کلیک برای نمایش در پیش‌نمایش زنده"
                      className="group space-y-1.5 cursor-pointer rounded-md -m-1.5 p-1.5 transition-colors hover:bg-slate-50/90 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex items-center gap-2">
                          <span className="text-xs font-bold text-slate-900 group-hover:text-blue-700 transition-colors truncate">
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
                              بسته (تایید دبیر)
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
                          secretaryDisplayName
                            ? `دبیر جلسه: ${toPersianDigits(secretaryDisplayName)}${isSecretary ? ' (شما)' : ''}`
                            : '',
                          isEditor ? 'نقش شما: ویرایشگر' : '',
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
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-md border border-red-200 bg-red-50 px-2.5 py-2">
                      <span className="text-[11px] font-medium text-red-900 leading-relaxed">
                        {file.source === 'personal'
                          ? 'آیا از حذف دائمی این صورت‌جلسه مطمئن هستید؟'
                          : isSecretary
                            ? nextSecretaryLabel
                              ? `فقط دسترسی شما از این صورت‌جلسه حذف می‌شود و تمام نظرات، تاییدیه‌ها و ویرایش‌ها حفظ می‌ماند. نقش دبیر به‌طور خودکار به ${toPersianDigits(nextSecretaryLabel)}${isNextFromEditors ? ' (اولین ویرایشگر)' : ' (عضو بعدی)'} منتقل خواهد شد.`
                              : 'فقط دسترسی شما از این صورت‌جلسه حذف می‌شود و سند و تمام نظرات و تاییدیه‌های ثبت‌شده حفظ می‌ماند. برای دسترسی مجدد باید از طریق لینک اشتراک‌گذاری دوباره عضو شوید.'
                            : 'فقط دسترسی شما از این صورت‌جلسه حذف می‌شود؛ نظرات، تاییدیه‌ها و ویرایش‌های شما برای سایر اعضا حفظ می‌ماند و برای بازگشت باید دوباره دعوت شوید یا از لینک اشتراک‌گذاری استفاده کنید.'}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                        <button
                          type="button"
                          onClick={() => void handleDeleteConfirm(file.id)}
                          className="rounded bg-red-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-800 whitespace-nowrap"
                        >
                          {file.source === 'personal' ? 'بله، حذف شود' : 'حذف از لیست من'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          انصراف
                        </button>
                      </div>
                    </div>
                  ) : isConfirmArchive ? (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-2">
                      <span className="text-[11px] font-medium text-amber-950 leading-relaxed">
                        آیا مطمئن هستید که این صورت‌جلسه به بایگانی منتقل شود؟ این کار فقط برای شما اعمال می‌شود و هر زمان بخواهید می‌توانید از بخش بایگانی آن را بازگردانید.
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                        <button
                          type="button"
                          disabled={archivingId === file.id}
                          onClick={() => void handleArchiveConfirm(file.id)}
                          className="inline-flex items-center gap-1 rounded bg-amber-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-800 disabled:opacity-50 whitespace-nowrap"
                        >
                          {archivingId === file.id && <Loader2 className="w-3 h-3 animate-spin" />}
                          بله، به بایگانی منتقل شود
                        </button>
                        <button
                          type="button"
                          disabled={archivingId === file.id}
                          onClick={() => setConfirmArchiveId(null)}
                          className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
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
                          onClick={() => (canEditThis ? onOpenFile(file) : onPreviewFile(file))}
                          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap"
                        >
                          {canEditThis ? (
                            <>
                              <FolderOpen className="w-3.5 h-3.5 text-blue-700" />
                              ویرایش
                            </>
                          ) : (
                            <>
                              <Eye className="w-3.5 h-3.5 text-slate-600" />
                              مشاهده
                            </>
                          )}
                        </button>
                        {showArchiveMode && (
                          <button
                            type="button"
                            disabled={archivingId !== null}
                            onClick={() => void handleUnarchiveClick(file.id)}
                            className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 transition-colors whitespace-nowrap"
                          >
                            {archivingId === file.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <ArchiveRestore className="w-3.5 h-3.5" />
                            )}
                            خروج از بایگانی
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={duplicatingId !== null}
                          onClick={() => void handleDuplicateRow(file)}
                          className="inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50/70 px-2.5 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 transition-colors whitespace-nowrap"
                        >
                          {duplicatingId === file.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          کپی
                        </button>
                      </div>

                      {(canEditThis || canDeleteThis || !showArchiveMode) && (
                        <div className="flex items-center gap-1 shrink-0">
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
                          {!showArchiveMode && (
                            <button
                              type="button"
                              aria-label="انتقال به بایگانی"
                              title="انتقال به بایگانی"
                              onClick={() => {
                                setConfirmDeleteId(null);
                                setConfirmArchiveId(file.id);
                              }}
                              className="p-1.5 text-slate-400 hover:text-amber-700 transition-colors"
                            >
                              <Archive className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canDeleteThis && (
                            <button
                              type="button"
                              aria-label={
                                file.source === 'shared'
                                  ? 'حذف دسترسی من از این صورت‌جلسه'
                                  : 'حذف فایل'
                              }
                              title={
                                file.source === 'shared'
                                  ? 'حذف از لیست من (بدون حذف برای سایر اعضا)'
                                  : 'حذف دائمی'
                              }
                              onClick={() => {
                                setConfirmArchiveId(null);
                                setConfirmDeleteId(file.id);
                              }}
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
