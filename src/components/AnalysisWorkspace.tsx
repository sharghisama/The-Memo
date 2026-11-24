import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Bot,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Copy,
  ExternalLink,
  FileText,
  FolderOpen,
  ListChecks,
  Loader2,
  Lock,
  LogIn,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  Square,
  Users,
  X,
} from 'lucide-react';
import type { MeetingGroup, SavedMinutesFile } from '../types/minutes';
import {
  PERSIAN_MONTH_NAMES,
  formatJalaliDisplay,
  getCurrentJalaliToday,
  gregorianToJalali,
  parseActionDeadlineToJalali,
} from '../utils/jalali';
import { handlePersianDigitInput, toPersianDigits } from '../utils/persianNumbers';
import { readApiJson } from '../utils/apiResponse';
import { LoadingSpinner } from './LoadingSpinner';

export interface CitationItem {
  minutesId: string;
  title: string;
  date: string;
  excerpt: string;
}

export interface AnalysisMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  foundInSources?: boolean;
  citations?: CitationItem[];
}

interface AnalysisWorkspaceProps {
  isAuthenticated: boolean;
  authReady: boolean;
  isSigningIn: boolean;
  onSignIn: () => void;
  groups: MeetingGroup[];
  groupsLoading: boolean;
  files: SavedMinutesFile[];
  filesLoading: boolean;
  onOpenMinutes: (file: SavedMinutesFile) => void;
  onBack?: (currentGroupId?: string | null) => void;
  initialGroupScopeRequest?: { groupId: string; nonce: number } | null;
}

export type SearchTargetFilter =
  | 'all'
  | 'people'
  | 'resolutions'
  | 'decisions'
  | 'summary'
  | 'agenda';
export type SearchMatchMode = 'allTerms' | 'exact';

export interface SearchFieldEntry {
  category: Exclude<SearchTargetFilter, 'all'> | 'meta';
  sectionLabel: string;
  text: string;
}

export interface SearchMatchHit {
  id: string;
  category: Exclude<SearchTargetFilter, 'all'> | 'meta';
  sectionLabel: string;
  excerpt: string;
  ranges: Array<[number, number]>;
}

export interface DocumentSearchResult {
  file: SavedMinutesFile;
  hits: SearchMatchHit[];
}

const ARABIC_CHAR_MAP: Record<string, string> = {
  ي: 'ی',
  ى: 'ی',
  ئ: 'ی',
  ك: 'ک',
  ة: 'ه',
  ۀ: 'ه',
  أ: 'ا',
  إ: 'ا',
  ٱ: 'ا',
  ؤ: 'و',
  آ: 'ا',
};

function buildNormalizedTextMap(raw: string): {
  normalized: string;
  ranges: Array<[number, number]>;
} {
  let normalized = '';
  const ranges: Array<[number, number]> = [];
  let prevWasSpace = true;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    const code = ch.charCodeAt(0);

    if ((code >= 0x064b && code <= 0x065f) || code === 0x0670 || code === 0x0640) {
      continue;
    }

    if (ch === '\u200c' || ch === '\u00a0' || /\s/.test(ch)) {
      if (!prevWasSpace) {
        normalized += ' ';
        ranges.push([i, i + 1]);
        prevWasSpace = true;
      }
      continue;
    }

    prevWasSpace = false;
    const mapped = toPersianDigits(ARABIC_CHAR_MAP[ch] ?? ch).toLowerCase();
    for (const outCh of mapped) {
      normalized += outCh;
      ranges.push([i, i + 1]);
    }
  }

  if (normalized.endsWith(' ')) {
    normalized = normalized.slice(0, -1);
    ranges.pop();
  }

  return { normalized, ranges };
}

function mergeMatchRanges(intervals: Array<[number, number]>): Array<[number, number]> {
  if (intervals.length === 0) return [];
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [sorted[0]];
  for (let i = 1; i < sorted.length; i += 1) {
    const [start, end] = sorted[i];
    const last = merged[merged.length - 1];
    if (start <= last[1]) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

function findMatchedRanges(
  raw: string,
  normalizedQuery: string,
  normalizedTerms: string[],
  matchMode: SearchMatchMode
): Array<[number, number]> {
  if (!raw.trim() || !normalizedQuery) return [];
  const { normalized, ranges } = buildNormalizedTextMap(raw);
  if (!normalized) return [];

  const needles =
    matchMode === 'exact' ? [normalizedQuery] : normalizedTerms;
  if (needles.length === 0) return [];

  const foundIntervals: Array<[number, number]> = [];

  for (const needle of needles) {
    if (!needle) continue;
    let searchFrom = 0;
    let matchedThisNeedle = false;
    while (searchFrom < normalized.length) {
      const idx = normalized.indexOf(needle, searchFrom);
      if (idx === -1) break;
      matchedThisNeedle = true;
      const startOrig = ranges[idx]?.[0];
      const endOrig = ranges[idx + needle.length - 1]?.[1];
      if (startOrig !== undefined && endOrig !== undefined && endOrig > startOrig) {
        foundIntervals.push([startOrig, endOrig]);
      }
      searchFrom = idx + needle.length;
    }
    if (!matchedThisNeedle) {
      return [];
    }
  }

  return mergeMatchRanges(foundIntervals);
}

function extractWindowedSnippets(
  raw: string,
  normalizedQuery: string,
  normalizedTerms: string[],
  matchMode: SearchMatchMode
): Array<{ excerpt: string; ranges: Array<[number, number]> }> {
  const fullRanges = findMatchedRanges(raw, normalizedQuery, normalizedTerms, matchMode);
  if (fullRanges.length === 0) return [];

  if (raw.length <= 280) {
    return [{ excerpt: raw, ranges: fullRanges }];
  }

  // Build windowed snippets around matched regions for long texts (e.g. summary)
  const rawWindows: Array<[number, number]> = [];
  for (const [mStart, mEnd] of fullRanges) {
    let wStart = Math.max(0, mStart - 95);
    let wEnd = Math.min(raw.length, mEnd + 95);

    if (wStart > 0) {
      const nextSpace = raw.indexOf(' ', wStart);
      if (nextSpace !== -1 && nextSpace < mStart) {
        wStart = nextSpace + 1;
      }
    }
    if (wEnd < raw.length) {
      const prevSpace = raw.lastIndexOf(' ', wEnd);
      if (prevSpace > mEnd) {
        wEnd = prevSpace;
      }
    }

    const last = rawWindows[rawWindows.length - 1];
    if (last && wStart <= last[1] + 24) {
      last[1] = Math.max(last[1], wEnd);
    } else {
      rawWindows.push([wStart, wEnd]);
    }
  }

  return rawWindows.slice(0, 3).map(([wStart, wEnd]) => {
    const prefix = wStart > 0 ? '... ' : '';
    const suffix = wEnd < raw.length ? ' ...' : '';
    const slice = raw.slice(wStart, wEnd);
    const shiftedRanges: Array<[number, number]> = fullRanges
      .filter(([s, e]) => s >= wStart && e <= wEnd)
      .map(([s, e]) => [s - wStart + prefix.length, e - wStart + prefix.length]);
    return {
      excerpt: `${prefix}${slice}${suffix}`,
      ranges: shiftedRanges,
    };
  });
}

export function renderHighlightedText(
  text: string,
  ranges: Array<[number, number]>
): React.ReactNode {
  if (ranges.length === 0) return text;
  const nodes: React.ReactNode[] = [];
  let cursor = 0;

  ranges.forEach(([start, end], idx) => {
    if (start > cursor) {
      nodes.push(text.slice(cursor, start));
    }
    nodes.push(
      <mark
        key={`m-${idx}-${start}`}
        className="bg-amber-200/80 text-slate-950 rounded-xs px-0.5 font-semibold"
      >
        {text.slice(start, end)}
      </mark>
    );
    cursor = end;
  });

  if (cursor < text.length) {
    nodes.push(text.slice(cursor));
  }

  return nodes;
}

export const QUICK_CHAT_PROMPTS: Array<{ id: string; label: string; prompt: string }> = [
  {
    id: 'open-resolutions-month',
    label: 'لیست مصوبات باز این ماه',
    prompt:
      'لیست کامل مصوبات صورت‌جلسات «باز» در ماه جاری شمسی را به تفکیک عنوان صورت‌جلسه، تاریخ و متن هر مصوبه استخراج و ارائه کن.',
  },
  {
    id: 'overdue-followups',
    label: 'پیگیری‌های معوق',
    prompt:
      'تمامی پیگیری‌ها و اقدامات اجرایی معوق یا با مهلت گذشته (و همچنین موارد در حال پیگیری یا نیازمند بررسی) را بر اساس تاریخ امروز، با ذکر مسئول پیگیری، مهلت مقرر و نام صورت‌جلسه فهرست کن.',
  },
  {
    id: 'contradictions',
    label: 'پیدا کردن تناقضات در صورت‌جلسات',
    prompt:
      'تمامی صورت‌جلسات انتخاب‌شده را از نظر وجود تناقض، تعارض یا مغایرت بین مصوبات، مهلت‌ها، مسئولین یا آمارهای اعلام‌شده بررسی کن و موارد متعارض را با ذکر دقیق منابع مقایسه کن.',
  },
  {
    id: 'owners-summary',
    label: 'تفکیک اقدامات بر اساس مسئول',
    prompt:
      'تمامی اقدامات اجرایی و مصوبات صورت‌جلسات انتخاب‌شده را به تفکیک هر مسئول پیگیری و وضعیت انجام آن‌ها دسته‌بندی و خلاصه کن.',
  },
  {
    id: 'recent-resolutions',
    label: 'مصوبات دو ماه اخیر',
    prompt:
      'در دو ماه اخیر چند مصوبه در صورت‌جلسات انتخاب‌شده ثبت شده است؟ موارد را با ذکر موضوع و تاریخ فهرست کن.',
  },
];

export function computeAdvancedSearchResults(
  selectedFiles: SavedMinutesFile[],
  advancedQuery: string,
  searchTarget: SearchTargetFilter,
  searchMatchMode: SearchMatchMode
): {
  hasQuery: boolean;
  documents: DocumentSearchResult[];
  totalHits: number;
} {
  const normalizedQuery = buildNormalizedTextMap(advancedQuery).normalized;
  const normalizedTerms = Array.from(
    new Set(normalizedQuery.split(' ').filter((t) => t.length > 0))
  );

  if (!normalizedQuery) {
    return {
      hasQuery: false,
      documents: [] as DocumentSearchResult[],
      totalHits: 0,
    };
  }

  const documents: DocumentSearchResult[] = [];
  let totalHits = 0;

  for (const file of selectedFiles) {
    const md = file.minutesData;
    const entries: SearchFieldEntry[] = [];

    if (searchTarget === 'all') {
      const docTitle = (file.title || md?.title || file.fileName || '').trim();
      if (docTitle) {
        entries.push({
          category: 'meta',
          sectionLabel: 'عنوان صورت‌جلسه',
          text: toPersianDigits(docTitle),
        });
      }
      if (file.fileName && file.fileName.trim() && file.fileName.trim() !== docTitle) {
        entries.push({
          category: 'meta',
          sectionLabel: 'نام فایل',
          text: toPersianDigits(file.fileName.trim()),
        });
      }
      const metaParts = [
        md?.documentNumber ? `شماره: ${md.documentNumber}` : '',
        file.meetingDate || md?.date ? `تاریخ: ${file.meetingDate || md?.date}` : '',
        file.groupName ? `گروه: ${file.groupName}` : '',
        md?.location ? `محل: ${md.location}` : '',
        md?.nextMeeting ? `جلسه بعد: ${md.nextMeeting}` : '',
      ].filter(Boolean);
      if (metaParts.length > 0) {
        entries.push({
          category: 'meta',
          sectionLabel: 'مشخصات جلسه',
          text: toPersianDigits(metaParts.join(' · ')),
        });
      }
    }

    if (searchTarget === 'all' || searchTarget === 'people') {
      const chair = (file.chairpersonName || md?.chairperson || '').trim();
      if (chair) {
        entries.push({
          category: 'people',
          sectionLabel: 'رئیس جلسه',
          text: toPersianDigits(chair),
        });
      }

      const sec = (file.secretaryName || file.creatorName || md?.secretary || '').trim();
      if (sec) {
        entries.push({
          category: 'people',
          sectionLabel: 'دبیر / تنظیم‌کننده',
          text: toPersianDigits(sec),
        });
      }

      for (const att of md?.attendees || []) {
        if (!att.name?.trim() && !att.role?.trim()) continue;
        const label = `${att.name?.trim() || ''}${att.role?.trim() ? ` (${att.role.trim()})` : ''} — ${
          att.present ? 'حاضر' : 'غایب'
        }`;
        entries.push({
          category: 'people',
          sectionLabel: 'حاضرین و مدعوین',
          text: toPersianDigits(label),
        });
      }

      for (const sig of md?.signatories || []) {
        if (!sig.name?.trim()) continue;
        const label = `${sig.name.trim()}${sig.role?.trim() ? ` (${sig.role.trim()})` : ''}`;
        entries.push({
          category: 'people',
          sectionLabel: 'امضاکنندگان',
          text: toPersianDigits(label),
        });
      }

      if (searchTarget === 'people') {
        for (const d of md?.decisions || []) {
          if (!d.owner?.trim()) continue;
          const ownerLine = `${d.owner.trim()}${d.title?.trim() ? ` — اقدام: ${d.title.trim()}` : ''} (${d.status}${
            d.deadline?.trim() ? ` · مهلت: ${d.deadline.trim()}` : ''
          })`;
          entries.push({
            category: 'people',
            sectionLabel: 'مسئول پیگیری',
            text: toPersianDigits(ownerLine),
          });
        }
      }

      for (const part of file.participants || []) {
        if (!part.name?.trim() && !part.email?.trim()) continue;
        const label = `${part.name?.trim() || ''}${part.email?.trim() ? ` (${part.email.trim()})` : ''}`;
        entries.push({
          category: 'people',
          sectionLabel: 'اعضای دارای دسترسی',
          text: toPersianDigits(label),
        });
      }
    }

    if (searchTarget === 'all' || searchTarget === 'agenda') {
      (md?.agendaItems || []).forEach((item, idx) => {
        if (!item.text?.trim()) return;
        entries.push({
          category: 'agenda',
          sectionLabel: `دستور جلسه (${toPersianDigits(idx + 1)})`,
          text: toPersianDigits(item.text.trim()),
        });
      });
    }

    if (searchTarget === 'all' || searchTarget === 'resolutions') {
      (md?.resolutions || []).forEach((res, idx) => {
        if (!res.text?.trim()) return;
        entries.push({
          category: 'resolutions',
          sectionLabel: `مصوبه ${toPersianDigits(idx + 1)}`,
          text: toPersianDigits(res.text.trim()),
        });
      });
    }

    if (searchTarget === 'all' || searchTarget === 'decisions') {
      (md?.decisions || []).forEach((d, idx) => {
        if (!d.title?.trim() && !d.owner?.trim()) return;
        const parts = [
          d.title?.trim() || '',
          d.owner?.trim() ? `مسئول: ${d.owner.trim()}` : '',
          d.deadline?.trim() ? `مهلت: ${d.deadline.trim()}` : '',
          `وضعیت: ${d.status}`,
        ].filter(Boolean);
        entries.push({
          category: 'decisions',
          sectionLabel: `پیگیری اقدام ${toPersianDigits(idx + 1)}`,
          text: toPersianDigits(parts.join(' · ')),
        });
      });
    }

    if (searchTarget === 'all' || searchTarget === 'summary') {
      const rawSummary = toPersianDigits((md?.summary || '').trim());
      if (rawSummary) {
        const lines = rawSummary
          .split(/\n+/)
          .map((l) => l.trim())
          .filter(Boolean);
        lines.forEach((line) => {
          entries.push({
            category: 'summary',
            sectionLabel: 'شرح مذاکرات و گزارش‌ها',
            text: line,
          });
        });
      }
    }

    const hits: SearchMatchHit[] = [];
    let hitSeq = 0;

    for (const entry of entries) {
      if (entry.category === 'summary') {
        const snippets = extractWindowedSnippets(
          entry.text,
          normalizedQuery,
          normalizedTerms,
          searchMatchMode
        );
        for (const snippet of snippets) {
          hitSeq += 1;
          hits.push({
            id: `${file.id}-hit-${hitSeq}`,
            category: entry.category,
            sectionLabel: entry.sectionLabel,
            excerpt: snippet.excerpt,
            ranges: snippet.ranges,
          });
        }
      } else {
        const matchedRanges = findMatchedRanges(
          entry.text,
          normalizedQuery,
          normalizedTerms,
          searchMatchMode
        );
        if (matchedRanges.length > 0) {
          hitSeq += 1;
          hits.push({
            id: `${file.id}-hit-${hitSeq}`,
            category: entry.category,
            sectionLabel: entry.sectionLabel,
            excerpt: entry.text,
            ranges: matchedRanges,
          });
        }
      }
    }

    if (hits.length > 0) {
      totalHits += hits.length;
      documents.push({ file, hits });
    }
  }

  return {
    hasQuery: true,
    documents,
    totalHits,
  };
}

export const AnalysisWorkspace: React.FC<AnalysisWorkspaceProps> = ({
  isAuthenticated,
  authReady,
  isSigningIn,
  onSignIn,
  groups,
  groupsLoading,
  files,
  filesLoading,
  onOpenMinutes,
  onBack,
  initialGroupScopeRequest,
}) => {
  // Mandatory scope choice ("تحلیل کجا؟"): null by default so groups never mix automatically
  const [selectedScope, setSelectedScope] = useState<string | null>(
    () => initialGroupScopeRequest?.groupId || null
  );
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    initialGroupScopeRequest?.groupId
      ? files.filter((f) => f.groupId === initialGroupScopeRequest.groupId).map((f) => f.id)
      : []
  );
  const lastAppliedScopeNonceRef = useRef<number | null>(
    initialGroupScopeRequest?.nonce ?? null
  );
  const [searchText, setSearchText] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'closed'>('all');
  const [groupFilter, setGroupFilter] = useState<string>('all');

  const [messagesByScope, setMessagesByScope] = useState<Record<string, AnalysisMessage[]>>({});
  const [questionInput, setQuestionInput] = useState('');
  const questionInputRef = useRef<HTMLTextAreaElement | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [showTrendChart, setShowTrendChart] = useState(true);
  const [chartScope, setChartScope] = useState<'all' | 'selected'>('all');
  const [activeMonthKey, setActiveMonthKey] = useState<number | null>(null);

  // Advanced Text Search states (strictly over selectedFiles)
  const [workspaceMode, setWorkspaceMode] = useState<'chat' | 'search'>('chat');
  const [advancedQuery, setAdvancedQuery] = useState('');
  const [searchTarget, setSearchTarget] = useState<SearchTargetFilter>('all');
  const [searchMatchMode, setSearchMatchMode] = useState<SearchMatchMode>('allTerms');
  const [copiedSearchResults, setCopiedSearchResults] = useState(false);

  // Reset scope when user signs out
  useEffect(() => {
    if (!isAuthenticated) {
      setSelectedScope(null);
      setSelectedIds([]);
      setChatError(null);
      setAdvancedQuery('');
      setWorkspaceMode('chat');
      setCopiedSearchResults(false);
    }
  }, [isAuthenticated]);

  const registeredGroupIds = useMemo(() => new Set(groups.map((g) => g.id)), [groups]);

  const groupMinuteCounts = useMemo(() => {
    const counts = new Map<string, number>();
    let ungrouped = 0;
    for (const f of files) {
      if (f.groupId && registeredGroupIds.has(f.groupId)) {
        counts.set(f.groupId, (counts.get(f.groupId) || 0) + 1);
      } else {
        ungrouped += 1;
      }
    }
    return { counts, ungrouped };
  }, [files, registeredGroupIds]);

  const getFilesForScope = (scope: string | null): SavedMinutesFile[] => {
    if (!scope) return [];
    if (scope === 'all') return files;
    if (scope === 'ungrouped') {
      return files.filter((f) => !f.groupId || !registeredGroupIds.has(f.groupId));
    }
    return files.filter((f) => f.groupId === scope);
  };

  const scopedFiles = useMemo(() => {
    if (!selectedScope) return [];
    if (selectedScope === 'all') return files;
    if (selectedScope === 'ungrouped') {
      return files.filter((f) => !f.groupId || !registeredGroupIds.has(f.groupId));
    }
    return files.filter((f) => f.groupId === selectedScope);
  }, [selectedScope, files, registeredGroupIds]);

  const selectedScopeLabel = useMemo(() => {
    if (!selectedScope) return '';
    if (selectedScope === 'all') return 'همه گروه‌ها و صورت‌جلسات';
    if (selectedScope === 'ungrouped') return 'صورت‌جلسات شخصی / بدون گروه';
    const grp = groups.find((g) => g.id === selectedScope);
    return grp ? `گروه «${toPersianDigits(grp.name)}»` : 'گروه انتخاب‌شده';
  }, [selectedScope, groups]);

  const handleSelectScope = (scope: string) => {
    const nextScoped = getFilesForScope(scope);
    setSelectedScope(scope);
    setSelectedIds(nextScoped.map((f) => f.id));
    setSearchText('');
    setStatusFilter('all');
    setGroupFilter('all');
    setActiveMonthKey(null);
    setChartScope('all');
    setChatError(null);
    setCopiedSearchResults(false);
  };

  useEffect(() => {
    if (!isAuthenticated || !initialGroupScopeRequest?.groupId) return;
    if (lastAppliedScopeNonceRef.current === initialGroupScopeRequest.nonce) return;
    lastAppliedScopeNonceRef.current = initialGroupScopeRequest.nonce;
    handleSelectScope(initialGroupScopeRequest.groupId);
  }, [initialGroupScopeRequest, isAuthenticated]);

  const handleResetScope = () => {
    setSelectedScope(null);
    setSelectedIds([]);
    setSearchText('');
    setStatusFilter('all');
    setGroupFilter('all');
    setActiveMonthKey(null);
    setChartScope('all');
    setChatError(null);
    setAdvancedQuery('');
    setSearchTarget('all');
    setCopiedSearchResults(false);
  };

  // Keep selectedIds pruned to still-accessible files in the active scope
  useEffect(() => {
    if (!selectedScope) {
      setSelectedIds([]);
      return;
    }
    const validSet = new Set(scopedFiles.map((f) => f.id));
    setSelectedIds((prev) => prev.filter((id) => validSet.has(id)));
  }, [selectedScope, scopedFiles]);

  const groupOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of scopedFiles) {
      if (f.groupId && f.groupName) {
        map.set(f.groupId, toPersianDigits(f.groupName));
      }
    }
    return Array.from(map.entries());
  }, [scopedFiles]);

  const filteredFiles = useMemo(() => {
    const q = toPersianDigits(searchText.trim().toLowerCase());
    return scopedFiles.filter((f) => {
      if (statusFilter !== 'all' && f.status !== statusFilter) return false;
      if (selectedScope === 'all' && groupFilter !== 'all' && f.groupId !== groupFilter) {
        return false;
      }
      if (!q) return true;
      const haystack = [
        f.fileName,
        f.title,
        f.meetingDate,
        f.groupName,
        f.minutesData.summary,
        ...f.minutesData.resolutions.map((r) => r.text),
        ...f.minutesData.decisions.map((d) => `${d.title} ${d.owner}`),
      ]
        .join(' ')
        .toLowerCase();
      return toPersianDigits(haystack).includes(q);
    });
  }, [scopedFiles, searchText, statusFilter, groupFilter, selectedScope]);

  const selectedFiles = useMemo(() => {
    const set = new Set(selectedIds);
    return scopedFiles.filter((f) => set.has(f.id));
  }, [scopedFiles, selectedIds]);

  const advancedSearchResults = useMemo(() => {
    const normalizedQuery = buildNormalizedTextMap(advancedQuery).normalized;
    const normalizedTerms = Array.from(
      new Set(normalizedQuery.split(' ').filter((t) => t.length > 0))
    );

    if (!normalizedQuery) {
      return {
        hasQuery: false,
        documents: [] as DocumentSearchResult[],
        totalHits: 0,
      };
    }

    const documents: DocumentSearchResult[] = [];
    let totalHits = 0;

    for (const file of selectedFiles) {
      const md = file.minutesData;
      const entries: SearchFieldEntry[] = [];

      // 1. Metadata & document identifiers (included when searching 'all')
      if (searchTarget === 'all') {
        const docTitle = (file.title || md?.title || file.fileName || '').trim();
        if (docTitle) {
          entries.push({
            category: 'meta',
            sectionLabel: 'عنوان صورت‌جلسه',
            text: toPersianDigits(docTitle),
          });
        }
        if (file.fileName && file.fileName.trim() && file.fileName.trim() !== docTitle) {
          entries.push({
            category: 'meta',
            sectionLabel: 'نام فایل',
            text: toPersianDigits(file.fileName.trim()),
          });
        }
        const metaParts = [
          md?.documentNumber ? `شماره: ${md.documentNumber}` : '',
          file.meetingDate || md?.date ? `تاریخ: ${file.meetingDate || md?.date}` : '',
          file.groupName ? `گروه: ${file.groupName}` : '',
          md?.location ? `محل: ${md.location}` : '',
          md?.nextMeeting ? `جلسه بعد: ${md.nextMeeting}` : '',
        ].filter(Boolean);
        if (metaParts.length > 0) {
          entries.push({
            category: 'meta',
            sectionLabel: 'مشخصات جلسه',
            text: toPersianDigits(metaParts.join(' · ')),
          });
        }
      }

      // 2. People & Roles
      if (searchTarget === 'all' || searchTarget === 'people') {
        const chair = (file.chairpersonName || md?.chairperson || '').trim();
        if (chair) {
          entries.push({
            category: 'people',
            sectionLabel: 'رئیس جلسه',
            text: toPersianDigits(chair),
          });
        }

        const sec = (file.secretaryName || file.creatorName || md?.secretary || '').trim();
        if (sec) {
          entries.push({
            category: 'people',
            sectionLabel: 'دبیر / تنظیم‌کننده',
            text: toPersianDigits(sec),
          });
        }

        for (const att of md?.attendees || []) {
          if (!att.name?.trim() && !att.role?.trim()) continue;
          const label = `${att.name?.trim() || ''}${att.role?.trim() ? ` (${att.role.trim()})` : ''} — ${
            att.present ? 'حاضر' : 'غایب'
          }`;
          entries.push({
            category: 'people',
            sectionLabel: 'حاضرین و مدعوین',
            text: toPersianDigits(label),
          });
        }

        for (const sig of md?.signatories || []) {
          if (!sig.name?.trim()) continue;
          const label = `${sig.name.trim()}${sig.role?.trim() ? ` (${sig.role.trim()})` : ''}`;
          entries.push({
            category: 'people',
            sectionLabel: 'امضاکنندگان',
            text: toPersianDigits(label),
          });
        }

        if (searchTarget === 'people') {
          for (const d of md?.decisions || []) {
            if (!d.owner?.trim()) continue;
            const ownerLine = `${d.owner.trim()}${d.title?.trim() ? ` — اقدام: ${d.title.trim()}` : ''} (${d.status}${
              d.deadline?.trim() ? ` · مهلت: ${d.deadline.trim()}` : ''
            })`;
            entries.push({
              category: 'people',
              sectionLabel: 'مسئول پیگیری',
              text: toPersianDigits(ownerLine),
            });
          }
        }

        for (const part of file.participants || []) {
          if (!part.name?.trim() && !part.email?.trim()) continue;
          const label = `${part.name?.trim() || ''}${part.email?.trim() ? ` (${part.email.trim()})` : ''}`;
          entries.push({
            category: 'people',
            sectionLabel: 'اعضای دارای دسترسی',
            text: toPersianDigits(label),
          });
        }
      }

      // 3. Agenda Items
      if (searchTarget === 'all' || searchTarget === 'agenda') {
        (md?.agendaItems || []).forEach((item, idx) => {
          if (!item.text?.trim()) return;
          entries.push({
            category: 'agenda',
            sectionLabel: `دستور جلسه (${toPersianDigits(idx + 1)})`,
            text: toPersianDigits(item.text.trim()),
          });
        });
      }

      // 4. Resolutions
      if (searchTarget === 'all' || searchTarget === 'resolutions') {
        (md?.resolutions || []).forEach((res, idx) => {
          if (!res.text?.trim()) return;
          entries.push({
            category: 'resolutions',
            sectionLabel: `مصوبه ${toPersianDigits(idx + 1)}`,
            text: toPersianDigits(res.text.trim()),
          });
        });
      }

      // 5. Follow-up Decisions
      if (searchTarget === 'all' || searchTarget === 'decisions') {
        (md?.decisions || []).forEach((d, idx) => {
          if (!d.title?.trim() && !d.owner?.trim()) return;
          const parts = [
            d.title?.trim() || '',
            d.owner?.trim() ? `مسئول: ${d.owner.trim()}` : '',
            d.deadline?.trim() ? `مهلت: ${d.deadline.trim()}` : '',
            `وضعیت: ${d.status}`,
          ].filter(Boolean);
          entries.push({
            category: 'decisions',
            sectionLabel: `پیگیری اقدام ${toPersianDigits(idx + 1)}`,
            text: toPersianDigits(parts.join(' · ')),
          });
        });
      }

      // 6. Summary / Discussion text
      if (searchTarget === 'all' || searchTarget === 'summary') {
        const rawSummary = toPersianDigits((md?.summary || '').trim());
        if (rawSummary) {
          const lines = rawSummary
            .split(/\n+/)
            .map((l) => l.trim())
            .filter(Boolean);
          lines.forEach((line) => {
            entries.push({
              category: 'summary',
              sectionLabel: 'شرح مذاکرات و گزارش‌ها',
              text: line,
            });
          });
        }
      }

      const hits: SearchMatchHit[] = [];
      let hitSeq = 0;

      for (const entry of entries) {
        if (entry.category === 'summary') {
          const snippets = extractWindowedSnippets(
            entry.text,
            normalizedQuery,
            normalizedTerms,
            searchMatchMode
          );
          for (const snippet of snippets) {
            hitSeq += 1;
            hits.push({
              id: `${file.id}-hit-${hitSeq}`,
              category: entry.category,
              sectionLabel: entry.sectionLabel,
              excerpt: snippet.excerpt,
              ranges: snippet.ranges,
            });
          }
        } else {
          const matchedRanges = findMatchedRanges(
            entry.text,
            normalizedQuery,
            normalizedTerms,
            searchMatchMode
          );
          if (matchedRanges.length > 0) {
            hitSeq += 1;
            hits.push({
              id: `${file.id}-hit-${hitSeq}`,
              category: entry.category,
              sectionLabel: entry.sectionLabel,
              excerpt: entry.text,
              ranges: matchedRanges,
            });
          }
        }
      }

      // If matchMode is 'allTerms' and multiple terms exist, also support cross-field document match
      // only if no single-field match hit? No — single-field hits give accurate textual excerpts;
      // keeping single-field matches prevents misleading highlights.
      if (hits.length > 0) {
        totalHits += hits.length;
        documents.push({ file, hits });
      }
    }

    return {
      hasQuery: true,
      documents,
      totalHits,
    };
  }, [selectedFiles, advancedQuery, searchTarget, searchMatchMode]);

  const handleCopySearchResults = async () => {
    if (!advancedSearchResults.hasQuery || advancedSearchResults.documents.length === 0) return;

    const header = `نتایج جستجوی متنی برای «${toPersianDigits(
      advancedQuery.trim()
    )}» در ${selectedScopeLabel} (${toPersianDigits(
      advancedSearchResults.totalHits
    )} مورد در ${toPersianDigits(advancedSearchResults.documents.length)} صورت‌جلسه از ${toPersianDigits(
      selectedFiles.length
    )} منبع انتخاب‌شده):`;

    const body = advancedSearchResults.documents
      .map((doc, idx) => {
        const title = toPersianDigits(doc.file.fileName || doc.file.title || 'صورت‌جلسه');
        const meta = [
          doc.file.meetingDate ? `تاریخ: ${toPersianDigits(doc.file.meetingDate)}` : '',
          doc.file.groupName ? `گروه: ${toPersianDigits(doc.file.groupName)}` : '',
          doc.file.status === 'closed' ? 'بسته' : 'باز',
        ]
          .filter(Boolean)
          .join(' · ');

        const lines = doc.hits.map((h) => `  - [${h.sectionLabel}] ${h.excerpt}`);
        return `${toPersianDigits(idx + 1)}. ${title}${meta ? ` (${meta})` : ''}\n${lines.join('\n')}`;
      })
      .join('\n\n');

    try {
      await navigator.clipboard.writeText(`${header}\n\n${body}`);
      setCopiedSearchResults(true);
      setTimeout(() => setCopiedSearchResults(false), 2000);
    } catch {
      // Clipboard blocked in unsupported context
    }
  };

  const messages = useMemo(
    () => (selectedScope ? messagesByScope[selectedScope] || [] : []),
    [selectedScope, messagesByScope]
  );

  const setActiveScopeMessages = (
    updater: AnalysisMessage[] | ((prev: AnalysisMessage[]) => AnalysisMessage[])
  ) => {
    if (!selectedScope) return;
    setMessagesByScope((prev) => {
      const current = prev[selectedScope] || [];
      const next = typeof updater === 'function' ? updater(current) : updater;
      return {
        ...prev,
        [selectedScope]: next,
      };
    });
  };

  const dashboardStats = useMemo(() => {
    let openCount = 0;
    let closedCount = 0;
    let totalResolutions = 0;
    let totalFollowUps = 0;
    let approvedFollowUps = 0;
    let inProgressFollowUps = 0;
    let reviewFollowUps = 0;

    for (const f of scopedFiles) {
      if (f.status === 'closed') {
        closedCount += 1;
      } else {
        openCount += 1;
      }
      const resolutions = f.minutesData?.resolutions || [];
      for (const r of resolutions) {
        if (r.text?.trim()) totalResolutions += 1;
      }
      const decisions = f.minutesData?.decisions || [];
      for (const d of decisions) {
        if (d.title?.trim() || d.owner?.trim()) {
          totalFollowUps += 1;
          if (d.status === 'در حال پیگیری') {
            inProgressFollowUps += 1;
          } else if (d.status === 'نیاز به بررسی') {
            reviewFollowUps += 1;
          } else {
            approvedFollowUps += 1;
          }
        }
      }
    }

    let selectedOpenCount = 0;
    let selectedClosedCount = 0;
    let selectedResolutions = 0;
    let selectedFollowUps = 0;

    for (const f of selectedFiles) {
      if (f.status === 'closed') {
        selectedClosedCount += 1;
      } else {
        selectedOpenCount += 1;
      }
      for (const r of f.minutesData?.resolutions || []) {
        if (r.text?.trim()) selectedResolutions += 1;
      }
      for (const d of f.minutesData?.decisions || []) {
        if (d.title?.trim() || d.owner?.trim()) selectedFollowUps += 1;
      }
    }

    const totalMinutes = scopedFiles.length;
    const openPct = totalMinutes > 0 ? Math.round((openCount / totalMinutes) * 100) : 0;
    const closedPct = totalMinutes > 0 ? Math.round((closedCount / totalMinutes) * 100) : 0;

    return {
      totalMinutes,
      openCount,
      closedCount,
      openPct,
      closedPct,
      totalResolutions,
      totalFollowUps,
      approvedFollowUps,
      inProgressFollowUps,
      reviewFollowUps,
      selectedOpenCount,
      selectedClosedCount,
      selectedResolutions,
      selectedFollowUps,
    };
  }, [scopedFiles, selectedFiles]);

  const monthlyTrend = useMemo(() => {
    const isSubset = selectedFiles.length !== scopedFiles.length;
    const sourceList = chartScope === 'selected' && isSubset ? selectedFiles : scopedFiles;
    const today = getCurrentJalaliToday();
    const todayMonthKey = today.jy * 12 + (today.jm - 1);

    interface MonthBucket {
      monthKey: number;
      jy: number;
      jm: number;
      monthName: string;
      yearLabel: string;
      shortLabel: string;
      minutesCount: number;
      resolutionsCount: number;
      followUpsCount: number;
      approvedCount: number;
      inProgressCount: number;
      reviewCount: number;
    }

    const bucketMap = new Map<number, MonthBucket>();

    const ensureBucket = (monthKey: number): MonthBucket => {
      const existing = bucketMap.get(monthKey);
      if (existing) return existing;
      const jy = Math.floor(monthKey / 12);
      const jm = (monthKey % 12) + 1;
      const monthName = PERSIAN_MONTH_NAMES[jm - 1] || '';
      const yearLabel = toPersianDigits(jy);
      const bucket: MonthBucket = {
        monthKey,
        jy,
        jm,
        monthName,
        yearLabel,
        shortLabel: `${monthName} ${toPersianDigits(String(jy).slice(-2))}`,
        minutesCount: 0,
        resolutionsCount: 0,
        followUpsCount: 0,
        approvedCount: 0,
        inProgressCount: 0,
        reviewCount: 0,
      };
      bucketMap.set(monthKey, bucket);
      return bucket;
    };

    for (const f of sourceList) {
      const parsed =
        parseActionDeadlineToJalali(f.meetingDate || f.minutesData?.date || '', today) ||
        gregorianToJalali(new Date(f.createdAtMs || Date.now()));
      const mKey = parsed.jy * 12 + (parsed.jm - 1);
      const bucket = ensureBucket(mKey);
      bucket.minutesCount += 1;

      for (const r of f.minutesData?.resolutions || []) {
        if (r.text?.trim()) {
          bucket.resolutionsCount += 1;
        }
      }
      for (const d of f.minutesData?.decisions || []) {
        if (d.title?.trim() || d.owner?.trim()) {
          bucket.followUpsCount += 1;
          if (d.status === 'در حال پیگیری') {
            bucket.inProgressCount += 1;
          } else if (d.status === 'نیاز به بررسی') {
            bucket.reviewCount += 1;
          } else {
            bucket.approvedCount += 1;
          }
        }
      }
    }

    let months: MonthBucket[] = [];
    if (bucketMap.size === 0) {
      for (let offset = 5; offset >= 0; offset -= 1) {
        months.push(ensureBucket(todayMonthKey - offset));
      }
    } else {
      const keys = Array.from(bucketMap.keys()).sort((a, b) => a - b);
      const minKey = keys[0];
      const maxKey = keys[keys.length - 1];
      const span = maxKey - minKey;

      if (span < 6) {
        const endKey =
          todayMonthKey >= minKey && todayMonthKey - minKey < 6
            ? Math.max(maxKey, todayMonthKey)
            : minKey + 5;
        const startKey = Math.min(minKey, endKey - 5);
        for (let k = startKey; k <= endKey; k += 1) {
          months.push(ensureBucket(k));
        }
      } else if (span <= 11) {
        for (let k = minKey; k <= maxKey; k += 1) {
          months.push(ensureBucket(k));
        }
      } else {
        // Long multi-year history: show up to the latest 12 active months chronologically
        months = keys.slice(-12).map((k) => ensureBucket(k));
      }
    }

    const rawMax = months.reduce(
      (acc, m) => Math.max(acc, m.resolutionsCount, m.followUpsCount),
      0
    );
    const yMax = rawMax <= 4 ? 4 : Math.ceil(rawMax / 2) * 2;
    const yMid = Math.round(yMax / 2);

    return {
      months,
      rawMax,
      yMax,
      yMid,
      usingSelectedScope: chartScope === 'selected' && isSubset,
    };
  }, [scopedFiles, selectedFiles, chartScope]);

  const fileMap = useMemo(() => new Map(files.map((f) => [f.id, f])), [files]);

  const handleToggleOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSelectAll = () => {
    const targetList = filteredFiles.length > 0 ? filteredFiles : scopedFiles;
    const merged = new Set([...selectedIds, ...targetList.map((f) => f.id)]);
    setSelectedIds(Array.from(merged));
    setChatError(null);
  };

  const handleClearAll = () => {
    setSelectedIds([]);
    setChatError(null);
  };

  const handleSendQuestion = async (overrideQuestion?: string) => {
    if (!selectedScope) return;
    const q = (overrideQuestion ?? questionInput).trim();
    if (!q) return;

    const restrictedSelectedFiles =
      selectedScope === 'all'
        ? selectedFiles
        : selectedScope === 'ungrouped'
        ? selectedFiles.filter((f) => !f.groupId || !registeredGroupIds.has(f.groupId))
        : selectedFiles.filter((f) => f.groupId === selectedScope);

    if (restrictedSelectedFiles.length === 0) {
      setChatError('ابتدا حداقل یک صورت‌جلسه از گروه انتخاب‌شده را از ستون منابع انتخاب کنید.');
      return;
    }

    setChatError(null);
    const userMsg: AnalysisMessage = {
      id: `usr-${Date.now()}`,
      role: 'user',
      text: toPersianDigits(q),
    };
    const nextHistory = [...messages, userMsg];
    setActiveScopeMessages(nextHistory);
    if (!overrideQuestion) {
      setQuestionInput('');
    }
    setIsAnalyzing(true);

    try {
      const today = getCurrentJalaliToday();
      const currentJalaliDate = formatJalaliDisplay(today.jy, today.jm, today.jd);
      const currentIsoDate = new Date().toISOString().slice(0, 10);

      const res = await fetch('/api/analyze-minutes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: q,
          currentJalaliDate,
          currentIsoDate,
          history: messages.slice(-6).map((m) => ({
            role: m.role,
            text: m.text,
          })),
          sources: restrictedSelectedFiles.map((f) => ({
            id: f.id,
            title: f.title || f.fileName,
            date: f.meetingDate || f.minutesData.date,
            status: f.status,
            groupName: f.groupName,
            chairperson: f.chairpersonName || f.minutesData.chairperson,
            secretary: f.secretaryName || f.creatorName || f.minutesData.secretary,
            createdAtLabel: f.createdAtLabel,
            closedAtLabel: f.closedAtLabel,
            attendees: (f.minutesData.attendees || []).map(
              (a) => `${a.name}${a.role ? ` (${a.role})` : ''} - ${a.present ? 'حاضر' : 'غایب'}`
            ),
            agendaItems: (f.minutesData.agendaItems || []).map((a) => a.text).filter(Boolean),
            summary: f.minutesData.summary || '',
            resolutions: (f.minutesData.resolutions || []).map((r) => r.text).filter(Boolean),
            decisions: (f.minutesData.decisions || []).map((d) => ({
              title: d.title,
              owner: d.owner,
              deadline: d.deadline,
              status: d.status,
            })),
          })),
        }),
      });

      const payload = await readApiJson<{
        answer?: string;
        foundInSources?: boolean;
        citations?: CitationItem[];
        error?: string;
      }>(res, 'خطا در دریافت پاسخ تحلیل‌گر');

      const modelMsg: AnalysisMessage = {
        id: `mod-${Date.now()}`,
        role: 'model',
        text: toPersianDigits(
          payload.answer || 'در صورت‌جلسات انتخاب‌شده اطلاعاتی درباره این موضوع یافت نشد.'
        ),
        foundInSources: payload.foundInSources !== false,
        citations: Array.isArray(payload.citations) ? payload.citations : [],
      };
      setActiveScopeMessages((prev) => [...prev, modelMsg]);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'خطا در تحلیل صورت‌جلسات');
    } finally {
      setIsAnalyzing(false);
    }
  };

  if (!authReady) {
    return (
      <div className="flex-1 min-h-0 overflow-y-auto flex items-center justify-center p-10">
        <LoadingSpinner size="md" label="در حال آماده‌سازی بخش تحلیل..." />
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="flex-1 min-h-0 overflow-y-auto flex items-center justify-center p-6 lg:p-12">
        <section className="max-w-md w-full rounded-xl border border-slate-200 bg-white p-6 space-y-4 text-right shadow-sm">
          <div className="space-y-1.5">
            <h2 className="text-base font-bold text-slate-900">بخش تحلیل هوشمند صورت‌جلسات</h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              پس از ورود با حساب گوگل می‌توانید تمامی صورت‌جلسات خود و گروه‌هایتان را به عنوان منبع انتخاب کنید و پرسش‌های تحلیلی خود را مستند و بدون خطا بپرسید.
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

  const followUpBreakdown = [
    dashboardStats.approvedFollowUps > 0
      ? `${toPersianDigits(dashboardStats.approvedFollowUps)} مصوب`
      : null,
    dashboardStats.inProgressFollowUps > 0
      ? `${toPersianDigits(dashboardStats.inProgressFollowUps)} در حال پیگیری`
      : null,
    dashboardStats.reviewFollowUps > 0
      ? `${toPersianDigits(dashboardStats.reviewFollowUps)} نیازمند بررسی`
      : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const isFilteredSubset = selectedFiles.length !== scopedFiles.length;

  return (
    <section
      dir="rtl"
      className="flex-1 min-h-0 min-w-0 w-full lg:h-full flex flex-col bg-slate-100 lg:overflow-hidden"
    >
      {/* Group Dropdown Bar with Select All & Clear Controls */}
      <div
        aria-label="انتخاب گروه برای تحلیل"
        className="shrink-0 border-b border-slate-200 bg-slate-50 px-4 lg:px-5 py-2.5 flex flex-wrap items-center justify-between gap-3"
      >
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={() =>
                onBack(
                  selectedScope && selectedScope !== 'all' && selectedScope !== 'ungrouped'
                    ? selectedScope
                    : initialGroupScopeRequest?.groupId || null
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-slate-400 hover:bg-slate-100 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowRight className="w-3.5 h-3.5 shrink-0" />
              <span>بازگشت</span>
            </button>
          )}
          <label
            htmlFor="analysis-group-select"
            className="flex items-center gap-1.5 text-xs font-bold text-slate-900 shrink-0"
          >
            <Users className="w-4 h-4 text-blue-700 shrink-0" />
            <span>گروه تحلیل:</span>
          </label>

          {groupsLoading ? (
            <LoadingSpinner size="sm" inline label="در حال بارگذاری گروه‌ها..." />
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[220px] sm:min-w-[280px]">
                <select
                  id="analysis-group-select"
                  value={selectedScope ?? ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (!val) {
                      handleResetScope();
                    } else {
                      handleSelectScope(val);
                    }
                  }}
                  aria-label="انتخاب گروه برای محدودسازی چت‌بات و منابع"
                  className="w-full appearance-none rounded-lg border border-slate-300 bg-white pr-3 pl-8 py-1.5 text-xs font-semibold text-slate-900 hover:border-blue-400 focus:border-blue-600 focus:outline-none tabular-nums transition-colors"
                >
                  <option value="">انتخاب گروه...</option>
                  {groups.map((grp) => {
                    const count = groupMinuteCounts.counts.get(grp.id) || 0;
                    return (
                      <option key={grp.id} value={grp.id}>
                        {toPersianDigits(grp.name)} ({toPersianDigits(count)} صورت‌جلسه)
                      </option>
                    );
                  })}
                  {groupMinuteCounts.ungrouped > 0 && (
                    <option value="ungrouped">
                      شخصی / بدون گروه ({toPersianDigits(groupMinuteCounts.ungrouped)} صورت‌جلسه)
                    </option>
                  )}
                  <option value="all">
                    همه گروه‌ها ({toPersianDigits(files.length)} صورت‌جلسه)
                  </option>
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            </div>
          )}
        </div>

        {selectedScope !== null && (
          <div className="flex items-center gap-3 text-[11px] text-slate-600 tabular-nums shrink-0">
            <span>
              محدوده فعال چت‌بات:{' '}
              <strong className="text-slate-900">{selectedScopeLabel}</strong> (
              {toPersianDigits(selectedFiles.length)} از {toPersianDigits(scopedFiles.length)} منبع)
            </span>
            <button
              type="button"
              onClick={handleResetScope}
              className="font-semibold text-slate-600 hover:text-slate-900 hover:underline whitespace-nowrap shrink-0"
            >
              لغو انتخاب
            </button>
          </div>
        )}
      </div>

      {selectedScope === null ? (
        <div className="flex-1 min-h-0 overflow-y-auto p-6 lg:p-10 flex flex-col">
          <div className="my-auto mx-auto max-w-2xl w-full rounded-xl border border-slate-200 bg-white p-6 sm:p-7 space-y-5 text-right shadow-xs">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-blue-800 font-bold text-sm">
                <Users className="w-4 h-4 shrink-0" />
                <h2>انتخاب محدوده تحلیل (تحلیل کجا انجام شود؟)</h2>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                برای اینکه صورت‌جلسات گروه‌های مختلف با هم ترکیب نشوند، تحلیل به صورت پیش‌فرض غیرفعال است. لطفاً مشخص کنید داشبورد و دستیار تحلیل روی کدام گروه کار کند یا گزینه «همه» را انتخاب نمایید.
              </p>
            </div>

            {groupsLoading || filesLoading ? (
              <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin text-blue-700" />
                <span>در حال بارگذاری لیست گروه‌های ثبت‌شده...</span>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="text-xs font-bold text-slate-700">
                  گروه‌های ثبت‌شده ({toPersianDigits(groups.length)}):
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {groups.map((grp) => {
                    const count = groupMinuteCounts.counts.get(grp.id) || 0;
                    return (
                      <button
                        key={grp.id}
                        type="button"
                        onClick={() => handleSelectScope(grp.id)}
                        className="text-right rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 hover:border-blue-500 hover:bg-blue-50/40 transition-colors space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900 truncate">
                            {toPersianDigits(grp.name)}
                          </span>
                          <span className="text-[11px] font-semibold text-blue-700 tabular-nums shrink-0">
                            {toPersianDigits(count)} صورت‌جلسه
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 tabular-nums truncate">
                          {toPersianDigits(grp.members.length)} عضو
                          {grp.description ? ` · ${toPersianDigits(grp.description)}` : ''}
                        </div>
                      </button>
                    );
                  })}

                  {groupMinuteCounts.ungrouped > 0 && (
                    <button
                      type="button"
                      onClick={() => handleSelectScope('ungrouped')}
                      className="text-right rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 hover:border-blue-500 hover:bg-blue-50/40 transition-colors space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900">
                          صورت‌جلسات شخصی / بدون گروه
                        </span>
                        <span className="text-[11px] font-semibold text-blue-700 tabular-nums shrink-0">
                          {toPersianDigits(groupMinuteCounts.ungrouped)} صورت‌جلسه
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        فایل‌های ثبت‌شده خارج از گروه‌ها
                      </div>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => handleSelectScope('all')}
                    className="text-right rounded-lg border border-slate-300 bg-white p-3.5 hover:border-slate-900 hover:bg-slate-50 transition-colors space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900">
                        همه گروه‌ها و صورت‌جلسات
                      </span>
                      <span className="text-[11px] font-semibold text-slate-700 tabular-nums shrink-0">
                        {toPersianDigits(files.length)} صورت‌جلسه
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      تحلیل تجمیعی روی تمامی گروه‌ها و اسناد قابل دسترس
                    </div>
                  </button>
                </div>

                {groups.length === 0 && files.length === 0 && (
                  <p className="text-[11px] text-slate-500 pt-1">
                    هنوز گروه یا صورت‌جلسه‌ای ثبت نشده است. می‌توانید ابتدا از بخش «مدیریت گروه‌ها» یک گروه بسازید یا گزینه «همه» را انتخاب کنید.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 min-w-0 overflow-y-auto flex flex-col">
      {/* Top Status Summary Dashboard (داشبورد وضعیت) */}
      <div
        aria-label="داشبورد وضعیت صورت‌جلسات"
        className="shrink-0 border-b border-slate-200 bg-white px-4 lg:px-5 py-3 space-y-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <BarChart3 className="w-4 h-4 text-blue-700 shrink-0" />
            <h2 className="text-xs font-bold text-slate-900">داشبورد وضعیت</h2>
            <span className="text-[11px] text-slate-500 tabular-nums">
              · {selectedScopeLabel} · {toPersianDigits(dashboardStats.totalMinutes)} صورت‌جلسه
            </span>
          </div>

          <div className="flex items-center gap-3 text-[11px] text-slate-500 tabular-nums">
            {isFilteredSubset && (
              <span>
                منابع انتخاب‌شده در تحلیل: {toPersianDigits(selectedFiles.length)} از{' '}
                {toPersianDigits(scopedFiles.length)}
              </span>
            )}
            {statusFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                className="font-semibold text-blue-700 hover:text-blue-900 hover:underline"
              >
                نمایش همه وضعیت‌ها
              </button>
            )}
          </div>
        </div>

        {filesLoading ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 space-y-2"
              >
                <div className="h-3 w-24 rounded bg-slate-200/80" />
                <div className="h-6 w-12 rounded bg-slate-200/80" />
                <div className="h-2.5 w-28 rounded bg-slate-200/60" />
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            {/* Open Minutes */}
            <button
              type="button"
              onClick={() =>
                setStatusFilter((prev) => (prev === 'open' ? 'all' : 'open'))
              }
              title="فیلتر لیست منابع به صورت‌جلسات باز"
              className={`text-right rounded-lg border px-3.5 py-2.5 transition-colors flex flex-col justify-between gap-1 ${
                statusFilter === 'open'
                  ? 'border-blue-600 bg-blue-50/40'
                  : 'border-slate-200 bg-slate-50/40 hover:border-slate-300 hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-slate-600">
                <span>صورت‌جلسات باز</span>
                <FolderOpen className="w-3.5 h-3.5 text-amber-700 shrink-0" />
              </div>
              <div className="text-xl font-bold text-slate-900 tabular-nums leading-tight">
                {toPersianDigits(dashboardStats.openCount)}
              </div>
              <div className="text-[11px] text-slate-500 tabular-nums truncate">
                {isFilteredSubset
                  ? `در منابع انتخابی: ${toPersianDigits(dashboardStats.selectedOpenCount)}`
                  : dashboardStats.totalMinutes > 0
                    ? `${toPersianDigits(dashboardStats.openPct)}٪ از کل · فیلتر با کلیک`
                    : 'هنوز صورت‌جلسه‌ای ثبت نشده'}
              </div>
            </button>

            {/* Closed Minutes */}
            <button
              type="button"
              onClick={() =>
                setStatusFilter((prev) => (prev === 'closed' ? 'all' : 'closed'))
              }
              title="فیلتر لیست منابع به صورت‌جلسات بسته"
              className={`text-right rounded-lg border px-3.5 py-2.5 transition-colors flex flex-col justify-between gap-1 ${
                statusFilter === 'closed'
                  ? 'border-blue-600 bg-blue-50/40'
                  : 'border-slate-200 bg-slate-50/40 hover:border-slate-300 hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-slate-600">
                <span>صورت‌جلسات بسته</span>
                <Lock className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
              </div>
              <div className="text-xl font-bold text-slate-900 tabular-nums leading-tight">
                {toPersianDigits(dashboardStats.closedCount)}
              </div>
              <div className="text-[11px] text-slate-500 tabular-nums truncate">
                {isFilteredSubset
                  ? `در منابع انتخابی: ${toPersianDigits(dashboardStats.selectedClosedCount)}`
                  : dashboardStats.totalMinutes > 0
                    ? `${toPersianDigits(dashboardStats.closedPct)}٪ نهایی‌شده · فیلتر با کلیک`
                    : 'تایید و بسته توسط دبیر'}
              </div>
            </button>

            {/* Total Resolutions */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/40 px-3.5 py-2.5 flex flex-col justify-between gap-1">
              <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-slate-600">
                <span>مجموع مصوبات</span>
                <ClipboardCheck className="w-3.5 h-3.5 text-blue-700 shrink-0" />
              </div>
              <div className="text-xl font-bold text-slate-900 tabular-nums leading-tight">
                {toPersianDigits(dashboardStats.totalResolutions)}
              </div>
              <div className="text-[11px] text-slate-500 tabular-nums truncate">
                {isFilteredSubset
                  ? `در منابع انتخابی: ${toPersianDigits(dashboardStats.selectedResolutions)} مصوبه`
                  : `ثبت‌شده در ${toPersianDigits(dashboardStats.totalMinutes)} صورت‌جلسه`}
              </div>
            </div>

            {/* Follow-up Actions */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/40 px-3.5 py-2.5 flex flex-col justify-between gap-1">
              <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-slate-600">
                <span>پیگیری‌های انجام‌شده</span>
                <ListChecks className="w-3.5 h-3.5 text-slate-700 shrink-0" />
              </div>
              <div className="text-xl font-bold text-slate-900 tabular-nums leading-tight">
                {toPersianDigits(dashboardStats.totalFollowUps)}
              </div>
              <div className="text-[11px] text-slate-500 tabular-nums truncate">
                {dashboardStats.totalFollowUps === 0
                  ? 'موردی در پیگیری اقدامات ثبت نشده'
                  : isFilteredSubset
                    ? `در منابع انتخابی: ${toPersianDigits(dashboardStats.selectedFollowUps)} پیگیری`
                    : followUpBreakdown || 'ثبت‌شده در بخش پیگیری اقدامات'}
              </div>
            </div>
          </div>
        )}

        {/* Monthly Resolutions & Follow-ups Bar Chart */}
        {!filesLoading && (
          <div className="rounded-lg border border-slate-200 bg-slate-50/40 px-3.5 py-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                <span className="font-bold text-slate-800">
                  روند ماهانه ثبت مصوبات و پیگیری‌ها
                </span>
                <div className="flex items-center gap-3 text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-[2px] bg-blue-700 inline-block shrink-0" />
                    <span>مصوبات</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-[2px] bg-emerald-600 inline-block shrink-0" />
                    <span>پیگیری‌ها</span>
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2.5 text-[11px]">
                {activeMonthKey !== null &&
                  (() => {
                    const m = monthlyTrend.months.find((x) => x.monthKey === activeMonthKey);
                    if (!m) return null;
                    return (
                      <span className="hidden sm:inline text-slate-600 tabular-nums">
                        {m.monthName} {m.yearLabel}:{' '}
                        <strong className="text-blue-800">
                          {toPersianDigits(m.resolutionsCount)}
                        </strong>{' '}
                        مصوبه ·{' '}
                        <strong className="text-emerald-700">
                          {toPersianDigits(m.followUpsCount)}
                        </strong>{' '}
                        پیگیری ({toPersianDigits(m.minutesCount)} صورت‌جلسه)
                      </span>
                    );
                  })()}

                {isFilteredSubset && (
                  <button
                    type="button"
                    onClick={() =>
                      setChartScope((prev) => (prev === 'all' ? 'selected' : 'all'))
                    }
                    className="text-blue-700 hover:text-blue-900 font-semibold hover:underline"
                  >
                    {monthlyTrend.usingSelectedScope
                      ? 'نمایش کل صورت‌جلسات'
                      : 'فقط منابع انتخاب‌شده'}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setShowTrendChart((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 font-medium"
                >
                  <span>{showTrendChart ? 'بستن نمودار' : 'نمایش نمودار'}</span>
                  {showTrendChart ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            {showTrendChart && (
              <div className="pt-1">
                {monthlyTrend.rawMax === 0 ? (
                  <div className="py-4 text-center text-[11px] text-slate-500">
                    هنوز مصوبه یا پیگیری دارای تاریخ برای نمایش روند ماهانه ثبت نشده است.
                  </div>
                ) : (
                  <div className="flex items-stretch gap-2">
                    {/* Y-Axis Scale (aligned to 76px plot area under 20px label headroom) */}
                    <div className="flex flex-col justify-between pt-5 pb-6 text-[10px] text-slate-400 tabular-nums select-none w-6 text-left shrink-0">
                      <span className="leading-none">{toPersianDigits(monthlyTrend.yMax)}</span>
                      <span className="leading-none">{toPersianDigits(monthlyTrend.yMid)}</span>
                      <span className="leading-none">۰</span>
                    </div>

                    {/* Bars Area */}
                    <div className="flex-1 min-w-0 overflow-x-auto">
                      <div className="relative min-w-[320px]">
                        {/* Subtle horizontal reference lines aligned with Y-axis */}
                        <div
                          aria-hidden="true"
                          className="absolute inset-x-0 top-5 bottom-6 flex flex-col justify-between pointer-events-none"
                        >
                          <div className="border-t border-dashed border-slate-200" />
                          <div className="border-t border-dashed border-slate-200" />
                          <div className="border-t border-slate-200" />
                        </div>

                        <div
                          className="relative grid gap-2 items-end"
                          style={{
                            gridTemplateColumns: `repeat(${monthlyTrend.months.length}, minmax(44px, 1fr))`,
                          }}
                        >
                          {monthlyTrend.months.map((m) => {
                            const maxBarPx = 76;
                            const resPx =
                              m.resolutionsCount > 0
                                ? Math.max(6, Math.round((m.resolutionsCount / monthlyTrend.yMax) * maxBarPx))
                                : 2;
                            const folPx =
                              m.followUpsCount > 0
                                ? Math.max(6, Math.round((m.followUpsCount / monthlyTrend.yMax) * maxBarPx))
                                : 2;
                            const isActive = activeMonthKey === m.monthKey;

                            return (
                              <button
                                key={m.monthKey}
                                type="button"
                                onMouseEnter={() => setActiveMonthKey(m.monthKey)}
                                onMouseLeave={() =>
                                  setActiveMonthKey((prev) =>
                                    prev === m.monthKey ? null : prev
                                  )
                                }
                                onFocus={() => setActiveMonthKey(m.monthKey)}
                                onClick={() =>
                                  setActiveMonthKey((prev) =>
                                    prev === m.monthKey ? null : m.monthKey
                                  )
                                }
                                className={`flex flex-col items-center cursor-pointer rounded px-1 transition-colors focus:outline-none ${
                                  isActive ? 'bg-white/90' : 'hover:bg-white/60'
                                }`}
                                title={`${m.monthName} ${m.yearLabel}: ${toPersianDigits(
                                  m.resolutionsCount
                                )} مصوبه و ${toPersianDigits(
                                  m.followUpsCount
                                )} پیگیری (${toPersianDigits(m.minutesCount)} صورت‌جلسه)`}
                              >
                                <div className="h-24 w-full flex items-end justify-center gap-1.5">
                                  {/* Resolutions Bar */}
                                  <div className="flex flex-col items-center justify-end h-full">
                                    {m.resolutionsCount > 0 && (
                                      <span className="text-[10px] font-semibold text-blue-800 tabular-nums leading-none mb-1">
                                        {toPersianDigits(m.resolutionsCount)}
                                      </span>
                                    )}
                                    <div
                                      className="w-3 sm:w-3.5 rounded-t-[3px] bg-blue-700 hover:bg-blue-800 transition-all"
                                      style={{
                                        height: `${resPx}px`,
                                        opacity: m.resolutionsCount > 0 ? 1 : 0.25,
                                      }}
                                    />
                                  </div>

                                  {/* Follow-ups Bar */}
                                  <div className="flex flex-col items-center justify-end h-full">
                                    {m.followUpsCount > 0 && (
                                      <span className="text-[10px] font-semibold text-emerald-700 tabular-nums leading-none mb-1">
                                        {toPersianDigits(m.followUpsCount)}
                                      </span>
                                    )}
                                    <div
                                      className="w-3 sm:w-3.5 rounded-t-[3px] bg-emerald-600 hover:bg-emerald-700 transition-all"
                                      style={{
                                        height: `${folPx}px`,
                                        opacity: m.followUpsCount > 0 ? 1 : 0.25,
                                      }}
                                    />
                                  </div>
                                </div>

                                <div className="h-6 flex items-center justify-center text-[10px] font-medium text-slate-600 tabular-nums whitespace-nowrap">
                                  {m.shortLabel}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Mobile selected-month summary */}
                {activeMonthKey !== null &&
                  (() => {
                    const m = monthlyTrend.months.find((x) => x.monthKey === activeMonthKey);
                    if (!m) return null;
                    return (
                      <div className="sm:hidden mt-1.5 pt-1.5 border-t border-slate-200 text-[11px] text-slate-600 tabular-nums text-center">
                        {m.monthName} {m.yearLabel}:{' '}
                        <strong className="text-blue-800">
                          {toPersianDigits(m.resolutionsCount)}
                        </strong>{' '}
                        مصوبه ·{' '}
                        <strong className="text-emerald-700">
                          {toPersianDigits(m.followUpsCount)}
                        </strong>{' '}
                        پیگیری ({toPersianDigits(m.minutesCount)} صورت‌جلسه)
                      </div>
                    );
                  })()}
              </div>
            )}
          </div>
        )}
      </div>

        </div>
      )}
    </section>
  );
};
