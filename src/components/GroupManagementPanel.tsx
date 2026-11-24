import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  CheckSquare,
  Copy,
  ExternalLink,
  FilePlus2,
  FileText,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  MailPlus,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  Square,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  GroupMember,
  LayoutPresetId,
  MeetingGroup,
  SavedMinutesFile,
  SavedTemplateProfile,
  TemplateConfig,
} from '../types/minutes';
import { DEFAULT_TEMPLATE_CONFIG, LAYOUT_PRESETS } from '../data/presets';
import {
  DEFAULT_GROUP_TEMPLATE_ID,
  DEFAULT_GROUP_TEMPLATE_NAME,
  isValidEmailFormat,
  normalizeEmail,
} from '../firebase/schemas';
import {
  type AnalysisMessage,
  type CitationItem,
  QUICK_CHAT_PROMPTS,
  type SearchMatchMode,
  type SearchTargetFilter,
  computeAdvancedSearchResults,
  renderHighlightedText,
} from './AnalysisWorkspace';
import { LoadingSpinner } from './LoadingSpinner';
import { readApiJson } from '../utils/apiResponse';
import { formatJalaliDisplay, getCurrentJalaliToday } from '../utils/jalali';
import { handlePersianDigitInput, toPersianDigits } from '../utils/persianNumbers';

interface GroupManagementPanelProps {
  isAuthenticated: boolean;
  authReady: boolean;
  isSigningIn: boolean;
  currentUserEmail: string;
  currentUserName: string;
  currentUserUid: string;
  onSignIn: () => void;
  groups: MeetingGroup[];
  groupsLoading: boolean;
  sharedFiles: SavedMinutesFile[];
  templates: SavedTemplateProfile[];
  onCreateGroup: (args: {
    name: string;
    description: string;
    defaultChairpersonEmail: string;
    defaultTemplateId: string;
    defaultTemplateName: string;
    defaultTemplateConfig: TemplateConfig;
    members: GroupMember[];
  }) => Promise<string>;
  onUpdateGroup: (
    groupId: string,
    args: {
      name: string;
      description: string;
      defaultChairpersonEmail: string;
      defaultTemplateId: string;
      defaultTemplateName: string;
      defaultTemplateConfig: TemplateConfig;
      members: GroupMember[];
    }
  ) => Promise<void>;
  onLeaveGroup: (groupId: string) => Promise<void>;
  onDeleteGroup: (groupId: string) => Promise<void>;
  onStartMinutesForGroup: (group: MeetingGroup) => void;
  onOpenGroupAnalysis: (group: MeetingGroup) => void;
  onOpenMinutes: (file: SavedMinutesFile) => void;
  initialSelectedGroupId?: string | null;
}

export const GroupManagementPanel: React.FC<GroupManagementPanelProps> = ({
  isAuthenticated,
  authReady,
  isSigningIn,
  currentUserEmail,
  currentUserName,
  currentUserUid,
  onSignIn,
  groups,
  groupsLoading,
  sharedFiles,
  templates,
  onCreateGroup,
  onUpdateGroup,
  onLeaveGroup,
  onDeleteGroup,
  onStartMinutesForGroup,
  onOpenGroupAnalysis,
  onOpenMinutes,
  initialSelectedGroupId,
}) => {
  const normalizedMyEmail = normalizeEmail(currentUserEmail);
  const myDisplayName = toPersianDigits(currentUserName || currentUserEmail || 'خودم');

  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(
    () => initialSelectedGroupId || null
  );
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [isDesktopLayout, setIsDesktopLayout] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true
  );

  // Form state (create or owner edit)
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [groupName, setGroupName] = useState('');
  const [groupDesc, setGroupDesc] = useState('');
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(DEFAULT_GROUP_TEMPLATE_ID);
  const [preservedGroupTemplate, setPreservedGroupTemplate] = useState<{
    id: string;
    name: string;
    config: TemplateConfig;
  } | null>(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [formSuccessTarget, setFormSuccessTarget] = useState<'create' | 'edit' | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Confirmations
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmLeaveId, setConfirmLeaveId] = useState<string | null>(null);
  const [leaveLoading, setLeaveLoading] = useState(false);
  const [leaveError, setLeaveError] = useState<string | null>(null);

  // Per-group analysis & advanced text search state
  const [selectedMinutesByGroup, setSelectedMinutesByGroup] = useState<Record<string, string[]>>(
    {}
  );
  const initializedGroupsRef = useRef<Set<string>>(new Set());
  const knownMinuteIdsByGroupRef = useRef<Record<string, Set<string>>>({});
  const [messagesByGroup, setMessagesByGroup] = useState<Record<string, AnalysisMessage[]>>({});
  const [questionInput, setQuestionInput] = useState('');
  const questionInputRef = useRef<HTMLTextAreaElement | null>(null);
  const analysisBoxRef = useRef<HTMLDivElement | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [workspaceMode, setWorkspaceMode] = useState<'chat' | 'search'>('chat');
  const [advancedQuery, setAdvancedQuery] = useState('');
  const [searchTarget, setSearchTarget] = useState<SearchTargetFilter>('all');
  const [searchMatchMode, setSearchMatchMode] = useState<SearchMatchMode>('allTerms');
  const [copiedSearchResults, setCopiedSearchResults] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mql = window.matchMedia('(min-width: 1024px)');
    const handleChange = () => setIsDesktopLayout(mql.matches);
    handleChange();
    mql.addEventListener('change', handleChange);
    return () => mql.removeEventListener('change', handleChange);
  }, []);

  // Auto-select first available group when list loads/changes
  useEffect(() => {
    if (groups.length === 0) {
      setSelectedGroupId(null);
      return;
    }
    if (!selectedGroupId || !groups.some((g) => g.id === selectedGroupId)) {
      setSelectedGroupId(groups[0].id);
    }
  }, [groups, selectedGroupId]);

  const selectedGroup = useMemo(
    () => groups.find((g) => g.id === selectedGroupId) || null,
    [groups, selectedGroupId]
  );

  // Reset per-group UI controls when switching selected group
  useEffect(() => {
    setConfirmDeleteId(null);
    setConfirmLeaveId(null);
    setLeaveError(null);
    setChatError(null);
    setCopiedSearchResults(false);
    if (editingGroupId && editingGroupId !== selectedGroupId) {
      setEditingGroupId(null);
      setFormError(null);
    }
  }, [selectedGroupId, editingGroupId]);

  const ownerMember: GroupMember = {
    email: normalizedMyEmail,
    name: myDisplayName,
  };

  const effectiveMembers: GroupMember[] = useMemo(() => {
    const map = new Map<string, GroupMember>();
    if (ownerMember.email) {
      map.set(ownerMember.email, ownerMember);
    }
    for (const m of members) {
      const em = normalizeEmail(m.email);
      if (!em) continue;
      const existing = map.get(em);
      if (!existing || (!existing.name && m.name)) {
        map.set(em, { email: em, name: toPersianDigits(m.name || '') });
      }
    }
    return Array.from(map.values());
  }, [members, ownerMember.email, ownerMember.name]);

  const selectedGroupMinutes = useMemo(() => {
    if (!selectedGroup) return [];
    return sharedFiles.filter((f) => f.groupId === selectedGroup.id);
  }, [sharedFiles, selectedGroup]);

  // Keep selected analysis minutes for the active group initialized (all checked by default) and synced when new minutes are added
  useEffect(() => {
    if (!selectedGroup) return;
    const gid = selectedGroup.id;
    const currentIds = selectedGroupMinutes.map((f) => f.id);
    const currentIdSet = new Set(currentIds);
    const prevKnown = knownMinuteIdsByGroupRef.current[gid] || new Set<string>();

    setSelectedMinutesByGroup((prev) => {
      if (!initializedGroupsRef.current.has(gid)) {
        initializedGroupsRef.current.add(gid);
        knownMinuteIdsByGroupRef.current[gid] = currentIdSet;
        return { ...prev, [gid]: currentIds };
      }
      const existingSelected = prev[gid] || [];
      const kept = existingSelected.filter((id) => currentIdSet.has(id));
      const newlyAdded = currentIds.filter((id) => !prevKnown.has(id) && !kept.includes(id));
      knownMinuteIdsByGroupRef.current[gid] = currentIdSet;
      const nextList = [...kept, ...newlyAdded];
      if (
        nextList.length === existingSelected.length &&
        nextList.every((id, idx) => id === existingSelected[idx])
      ) {
        return prev;
      }
      return { ...prev, [gid]: nextList };
    });
  }, [selectedGroup, selectedGroupMinutes]);

  const selectedIds = useMemo(() => {
    if (!selectedGroup) return [];
    const raw = selectedMinutesByGroup[selectedGroup.id];
    if (!raw) return selectedGroupMinutes.map((f) => f.id);
    const validSet = new Set(selectedGroupMinutes.map((f) => f.id));
    return raw.filter((id) => validSet.has(id));
  }, [selectedGroup, selectedMinutesByGroup, selectedGroupMinutes]);

  const selectedFiles = useMemo(() => {
    const set = new Set(selectedIds);
    return selectedGroupMinutes.filter((f) => set.has(f.id));
  }, [selectedGroupMinutes, selectedIds]);

  const selectedScopeLabel = useMemo(
    () => (selectedGroup ? `گروه «${toPersianDigits(selectedGroup.name)}»` : 'گروه انتخاب‌شده'),
    [selectedGroup]
  );

  const fileMap = useMemo(
    () => new Map(sharedFiles.map((f) => [f.id, f])),
    [sharedFiles]
  );

  const messages = useMemo(
    () => (selectedGroup ? messagesByGroup[selectedGroup.id] || [] : []),
    [selectedGroup, messagesByGroup]
  );

  const setActiveScopeMessages = (
    updater: AnalysisMessage[] | ((prev: AnalysisMessage[]) => AnalysisMessage[])
  ) => {
    if (!selectedGroup) return;
    const gid = selectedGroup.id;
    setMessagesByGroup((prev) => {
      const current = prev[gid] || [];
      const next = typeof updater === 'function' ? updater(current) : updater;
      return {
        ...prev,
        [gid]: next,
      };
    });
  };

  const handleToggleOneMinute = (id: string) => {
    if (!selectedGroup) return;
    const gid = selectedGroup.id;
    setSelectedMinutesByGroup((prev) => {
      const current = prev[gid] ?? selectedGroupMinutes.map((f) => f.id);
      const next = current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id];
      return { ...prev, [gid]: next };
    });
  };

  const handleSelectAllMinutes = () => {
    if (!selectedGroup) return;
    setSelectedMinutesByGroup((prev) => ({
      ...prev,
      [selectedGroup.id]: selectedGroupMinutes.map((f) => f.id),
    }));
    setChatError(null);
  };

  const handleClearAllMinutes = () => {
    if (!selectedGroup) return;
    setSelectedMinutesByGroup((prev) => ({
      ...prev,
      [selectedGroup.id]: [],
    }));
    setChatError(null);
  };

  const advancedSearchResults = useMemo(
    () =>
      computeAdvancedSearchResults(
        selectedFiles,
        advancedQuery,
        searchTarget,
        searchMatchMode
      ),
    [selectedFiles, advancedQuery, searchTarget, searchMatchMode]
  );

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

  const handleSendQuestion = async (overrideQuestion?: string) => {
    if (!selectedGroup) return;
    const q = (overrideQuestion ?? questionInput).trim();
    if (!q) return;

    if (selectedFiles.length === 0) {
      setChatError('ابتدا حداقل یک صورت‌جلسه را از لیست صورت‌جلسات گروه در پایین تیک بزنید.');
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
          sources: selectedFiles.map((f) => ({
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

  const builtInPresetOptions = useMemo(
    () =>
      (['modern', 'minimal', 'classic'] as LayoutPresetId[]).map((presetId) => ({
        id: `preset_${presetId}`,
        name: LAYOUT_PRESETS[presetId].name,
        config: {
          ...DEFAULT_TEMPLATE_CONFIG,
          ...LAYOUT_PRESETS[presetId].patch,
        } as TemplateConfig,
      })),
    []
  );

  const resolveSelectedTemplate = () => {
    if (selectedTemplateId === DEFAULT_GROUP_TEMPLATE_ID) {
      return {
        defaultTemplateId: DEFAULT_GROUP_TEMPLATE_ID,
        defaultTemplateName: DEFAULT_GROUP_TEMPLATE_NAME,
        defaultTemplateConfig: DEFAULT_TEMPLATE_CONFIG,
      };
    }
    const builtInMatch = builtInPresetOptions.find((opt) => opt.id === selectedTemplateId);
    if (builtInMatch) {
      return {
        defaultTemplateId: builtInMatch.id,
        defaultTemplateName: builtInMatch.name,
        defaultTemplateConfig: builtInMatch.config,
      };
    }
    const savedMatch = templates.find((tpl) => `saved_${tpl.id}` === selectedTemplateId);
    if (savedMatch) {
      return {
        defaultTemplateId: `saved_${savedMatch.id}`,
        defaultTemplateName: toPersianDigits(savedMatch.name),
        defaultTemplateConfig: savedMatch.config,
      };
    }
    if (preservedGroupTemplate && preservedGroupTemplate.id === selectedTemplateId) {
      return {
        defaultTemplateId: preservedGroupTemplate.id,
        defaultTemplateName: preservedGroupTemplate.name,
        defaultTemplateConfig: preservedGroupTemplate.config,
      };
    }
    return {
      defaultTemplateId: DEFAULT_GROUP_TEMPLATE_ID,
      defaultTemplateName: DEFAULT_GROUP_TEMPLATE_NAME,
      defaultTemplateConfig: DEFAULT_TEMPLATE_CONFIG,
    };
  };

  const resetForm = () => {
    setEditingGroupId(null);
    setGroupName('');
    setGroupDesc('');
    setMembers([]);
    setSelectedTemplateId(DEFAULT_GROUP_TEMPLATE_ID);
    setPreservedGroupTemplate(null);
    setInviteEmail('');
    setInviteName('');
    setFormError(null);
    setShowCreateForm(false);
  };

  const handleStartCreateNew = () => {
    setEditingGroupId(null);
    setGroupName('');
    setGroupDesc('');
    setMembers([]);
    setSelectedTemplateId(DEFAULT_GROUP_TEMPLATE_ID);
    setPreservedGroupTemplate(null);
    setInviteEmail('');
    setInviteName('');
    setFormError(null);
    setFormSuccess(null);
    setFormSuccessTarget(null);
    setShowCreateForm(true);
  };

  const handleStartEdit = (group: MeetingGroup) => {
    setShowCreateForm(false);
    setConfirmDeleteId(null);
    setConfirmLeaveId(null);
    setEditingGroupId(group.id);
    setGroupName(toPersianDigits(group.name));
    setGroupDesc(toPersianDigits(group.description));
    setMembers(group.members.filter((m) => normalizeEmail(m.email) !== ownerMember.email));
    const currentTplId = group.defaultTemplateId || DEFAULT_GROUP_TEMPLATE_ID;
    setSelectedTemplateId(currentTplId);
    const isKnownOption =
      currentTplId === DEFAULT_GROUP_TEMPLATE_ID ||
      builtInPresetOptions.some((opt) => opt.id === currentTplId) ||
      templates.some((tpl) => `saved_${tpl.id}` === currentTplId);
    if (!isKnownOption && group.defaultTemplateConfig) {
      setPreservedGroupTemplate({
        id: currentTplId,
        name: toPersianDigits(group.defaultTemplateName || 'قالب فعلی گروه'),
        config: group.defaultTemplateConfig,
      });
    } else {
      setPreservedGroupTemplate(null);
    }
    setInviteEmail('');
    setInviteName('');
    setFormError(null);
    setFormSuccess(null);
    setFormSuccessTarget(null);
  };

  const handleAddMemberToForm = () => {
    setFormError(null);
    const email = normalizeEmail(inviteEmail);
    if (!email || !isValidEmailFormat(email)) {
      setFormError('لطفاً یک نشانی ایمیل معتبر وارد کنید.');
      return;
    }
    if (effectiveMembers.some((m) => m.email === email)) {
      setFormError('این ایمیل قبلاً در فهرست اعضای گروه وجود دارد.');
      return;
    }
    if (effectiveMembers.length >= 50) {
      setFormError('حداکثر ۵۰ عضو برای هر گروه مجاز است.');
      return;
    }
    setMembers((prev) => [...prev, { email, name: toPersianDigits(inviteName.trim()) }]);
    setInviteEmail('');
    setInviteName('');
  };

  const handleRemoveMemberFromForm = (emailToRemove: string) => {
    const normalized = normalizeEmail(emailToRemove);
    if (normalized === ownerMember.email) return;
    setMembers((prev) => prev.filter((m) => normalizeEmail(m.email) !== normalized));
  };

  const handleSubmitGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    if (!groupName.trim()) {
      setFormError('لطفاً نام گروه را وارد کنید.');
      return;
    }

    const resolvedTemplate = resolveSelectedTemplate();

    setIsSubmitting(true);
    try {
      if (editingGroupId) {
        await onUpdateGroup(editingGroupId, {
          name: groupName.trim(),
          description: groupDesc.trim(),
          defaultChairpersonEmail: '',
          defaultTemplateId: resolvedTemplate.defaultTemplateId,
          defaultTemplateName: resolvedTemplate.defaultTemplateName,
          defaultTemplateConfig: resolvedTemplate.defaultTemplateConfig,
          members: effectiveMembers,
        });
        setFormSuccess('اطلاعات، قالب و اعضای گروه با موفقیت به‌روزرسانی شد.');
        setFormSuccessTarget('edit');
        setSelectedGroupId(editingGroupId);
      } else {
        const newId = await onCreateGroup({
          name: groupName.trim(),
          description: groupDesc.trim(),
          defaultChairpersonEmail: '',
          defaultTemplateId: resolvedTemplate.defaultTemplateId,
          defaultTemplateName: resolvedTemplate.defaultTemplateName,
          defaultTemplateConfig: resolvedTemplate.defaultTemplateConfig,
          members: effectiveMembers,
        });
        setFormSuccess('گروه جدید ایجاد شد و برای اعضای دعوت‌شده فعال است.');
        setFormSuccessTarget('create');
        setSelectedGroupId(newId);
      }
      resetForm();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'خطا در ذخیره گروه');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmLeave = async (groupId: string) => {
    setLeaveError(null);
    setLeaveLoading(true);
    try {
      await onLeaveGroup(groupId);
      setConfirmLeaveId(null);
    } catch (err) {
      setLeaveError(err instanceof Error ? err.message : 'خطا در خروج از گروه');
    } finally {
      setLeaveLoading(false);
    }
  };

  if (!authReady) {
    return (
      <div className="flex-1 min-h-0 overflow-y-auto flex items-center justify-center p-10">
        <LoadingSpinner size="md" label="در حال بررسی وضعیت حساب کاربری..." />
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="flex-1 min-h-0 overflow-y-auto flex items-center justify-center p-6 lg:p-12">
        <section className="max-w-md w-full rounded-xl border border-slate-200 bg-white p-6 space-y-4 text-right shadow-sm">
          <div className="space-y-1.5">
            <h2 className="text-base font-bold text-slate-900">مدیریت گروه‌ها</h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              با ورود از طریق حساب گوگل می‌توانید گروه‌های کاری بسازید، اعضا را با ایمیل دعوت کنید و صورت‌جلسات مشترک گروه را مدیریت نمایید.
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

  const selectedIsOwner = Boolean(selectedGroup && selectedGroup.ownerId === currentUserUid);
  const canLeaveSelectedGroup = Boolean(selectedGroup && !selectedIsOwner);

  const shouldShowFormInTopPanel = showCreateForm || Boolean(editingGroupId && isDesktopLayout);

  const renderGroupForm = () => (
    <form
      onSubmit={handleSubmitGroup}
      className="rounded-lg border border-blue-200 bg-blue-50/40 p-3.5 space-y-3"
    >
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-bold text-slate-900">
          {editingGroupId ? 'ویرایش گروه و اعضا' : 'ایجاد گروه جدید'}
        </h3>
        <button
          type="button"
          onClick={resetForm}
          className="text-[11px] text-slate-500 hover:text-slate-800"
        >
          انصراف
        </button>
      </div>

      <div>
        <label className="block text-[11px] font-medium text-slate-700 mb-1">
          نام گروه
        </label>
        <input
          type="text"
          value={groupName}
          onChange={(e) => handlePersianDigitInput(e, setGroupName)}
          placeholder="مثلاً: شورای فنی، هیئت‌مدیره..."
          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
        />
      </div>

      <div>
        <label className="block text-[11px] font-medium text-slate-700 mb-1">
          توضیحات (اختیاری)
        </label>
        <input
          type="text"
          value={groupDesc}
          onChange={(e) => handlePersianDigitInput(e, setGroupDesc)}
          placeholder="حوزه فعالیت یا شرح کوتاه..."
          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
        />
      </div>

      <div className="rounded-md border border-slate-200 bg-white p-2.5 space-y-2">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-bold text-slate-800">دعوت اعضا با ایمیل</span>
          <span className="text-slate-500 tabular-nums">
            {toPersianDigits(effectiveMembers.length)} نفر
          </span>
        </div>
        <input
          type="text"
          value={inviteName}
          onChange={(e) => handlePersianDigitInput(e, setInviteName)}
          placeholder="نام همکار"
          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
        />
        <div className="flex items-center gap-1.5">
          <input
            type="email"
            dir="ltr"
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddMemberToForm();
              }
            }}
            placeholder="colleague@gmail.com"
            className="flex-1 min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-left focus:border-blue-600 focus:outline-none"
          />
          <button
            type="button"
            onClick={handleAddMemberToForm}
            className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 shrink-0"
          >
            <UserPlus className="w-3.5 h-3.5" />
            دعوت
          </button>
        </div>

        <div className="divide-y divide-slate-100 max-h-36 overflow-y-auto">
          {effectiveMembers.map((member) => {
            const isSelf = member.email === ownerMember.email;
            return (
              <div
                key={member.email}
                className="py-1.5 flex items-center justify-between gap-2 text-[11px]"
              >
                <div className="min-w-0">
                  <span className="font-semibold text-slate-800">
                    {member.name || 'عضو دعوت‌شده'}
                  </span>
                  {isSelf && (
                    <span className="text-blue-700 font-medium mr-1">(سازنده)</span>
                  )}
                  <div dir="ltr" className="text-slate-400 text-right truncate">
                    {member.email}
                  </div>
                </div>
                {!isSelf && (
                  <button
                    type="button"
                    onClick={() => handleRemoveMemberFromForm(member.email)}
                    className="p-1 text-slate-400 hover:text-red-600"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div>
        <label className="block text-[11px] font-medium text-slate-700 mb-1">
          انتخاب قالب پیش‌فرض صورت‌جلسات
        </label>
        <select
          value={selectedTemplateId}
          onChange={(e) => setSelectedTemplateId(e.target.value)}
          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
        >
          <option value={DEFAULT_GROUP_TEMPLATE_ID}>
            {DEFAULT_GROUP_TEMPLATE_NAME}
          </option>
          <optgroup label="قالب‌های آماده چیدمان">
            {builtInPresetOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.name}
              </option>
            ))}
          </optgroup>
          {templates.length > 0 && (
            <optgroup label="قالب‌های ذخیره‌شده من">
              {templates.map((tpl) => (
                <option key={tpl.id} value={`saved_${tpl.id}`}>
                  {toPersianDigits(tpl.name)}
                </option>
              ))}
            </optgroup>
          )}
          {preservedGroupTemplate && (
            <option value={preservedGroupTemplate.id}>
              {toPersianDigits(preservedGroupTemplate.name)} (قالب فعلی گروه)
            </option>
          )}
        </select>
        <p className="text-[10px] text-slate-500 mt-1 leading-relaxed">
          تمامی صورت‌جلسات این گروه به صورت پیش‌فرض با این قالب تنظیم می‌شوند و هر زمان قابل تغییر است.
        </p>
      </div>

      {formError && (
        <div className="rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-800">
          {formError}
        </div>
      )}

      <button
        type="submit"
        disabled={isSubmitting}
        className="w-full inline-flex items-center justify-center gap-1.5 rounded-md bg-blue-700 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
      >
        {isSubmitting ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : (
          <MailPlus className="w-4 h-4" />
        )}
        {editingGroupId ? 'ذخیره تغییرات گروه' : 'ایجاد گروه'}
      </button>
    </form>
  );

  return (
    <section
      dir="rtl"
      className="flex-1 min-h-0 min-w-0 w-full lg:h-full flex flex-col lg:flex-row bg-slate-100 lg:overflow-hidden"
    >
      {/* Right Column: Groups Directory & Create/Edit Toggle */}
      <div className="w-full lg:w-[340px] xl:w-[380px] lg:h-full min-h-0 bg-white border-b lg:border-b-0 lg:border-l border-slate-200 flex flex-col lg:overflow-hidden shrink-0">
        <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              گروه‌های من ({toPersianDigits(groups.length)})
            </h2>
            <p className="text-[11px] text-slate-500">
              برای مشاهده جزئیات و صورت‌جلسات، یک گروه را انتخاب کنید
            </p>
          </div>
          <button
            type="button"
            onClick={() => (shouldShowFormInTopPanel ? resetForm() : handleStartCreateNew())}
            className="inline-flex items-center gap-1 rounded-md bg-blue-700 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
          >
            {shouldShowFormInTopPanel ? (
              <>
                <X className="w-3.5 h-3.5" />
                بستن فرم
              </>
            ) : (
              <>
                <Plus className="w-3.5 h-3.5" />
                گروه جدید
              </>
            )}
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
          {formSuccess &&
            !shouldShowFormInTopPanel &&
            (formSuccessTarget === 'create' || isDesktopLayout) && (
              <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                <Check className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>{formSuccess}</span>
              </div>
            )}

          {shouldShowFormInTopPanel && renderGroupForm()}

          {groupsLoading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-blue-700" />
              <span>در حال بارگذاری گروه‌ها...</span>
            </div>
          ) : groups.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 p-6 text-center space-y-2">
              <Users className="w-6 h-6 text-slate-400 mx-auto" />
              <div className="text-xs font-semibold text-slate-700">
                هنوز عضوی از هیچ گروهی نیستید
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                از دکمه «گروه جدید» استفاده کنید و ایمیل همکاران خود را اضافه کنید تا صورت‌جلسات به صورت مشترک در اختیار اعضای گروه قرار گیرد.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {groups.map((group) => {
                const isSelected = selectedGroup?.id === group.id;
                const isOwner = group.ownerId === currentUserUid;
                const roleLabel = isOwner ? 'سازنده گروه' : 'عضو دعوت‌شده';
                const groupMinutesCount = sharedFiles.filter((f) => f.groupId === group.id).length;

                return (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => setSelectedGroupId(group.id)}
                    className={`w-full text-right rounded-lg border p-3 transition-colors space-y-1.5 ${
                      isSelected
                        ? 'border-blue-600 bg-blue-50/70'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 truncate">
                        {toPersianDigits(group.name)}
                      </span>
                      <span
                        className={`text-[11px] font-semibold shrink-0 ${
                          isOwner ? 'text-blue-700' : 'text-slate-500'
                        }`}
                      >
                        {roleLabel}
                      </span>
                    </div>
                    {group.description && (
                      <p className="text-[11px] text-slate-600 line-clamp-1">
                        {toPersianDigits(group.description)}
                      </p>
                    )}
                    <div className="text-[11px] text-slate-500 tabular-nums">
                      {toPersianDigits(group.members.length)} عضو ·{' '}
                      {groupMinutesCount > 0
                        ? `${toPersianDigits(groupMinutesCount)} صورت‌جلسه`
                        : 'بدون صورت‌جلسه'}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Left/Main Workspace: Selected Group Overview & Group Minutes */}
      <div className="flex-1 min-h-0 min-w-0 lg:h-full overflow-y-auto p-5 lg:p-7 space-y-6">
        {!selectedGroup ? (
          <div className="h-full min-h-[320px] flex flex-col items-center justify-center text-center space-y-2 text-slate-500">
            <Users className="w-9 h-9 text-slate-300" />
            <div className="text-sm font-bold text-slate-700">یک گروه را انتخاب یا ایجاد کنید</div>
            <p className="text-xs max-w-md leading-relaxed">
              با انتخاب هر گروه از فهرست سمت راست، اطلاعات گروه و صورت‌جلسات ثبت‌شده آن نمایش داده می‌شود. برای مدیریت اعضا می‌توانید از دکمه «ویرایش گروه» استفاده کنید.
            </p>
          </div>
        ) : (
          <div className="max-w-5xl mx-auto space-y-6">
            {/* Group Header Card */}
            <header className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h1 className="text-lg font-extrabold text-slate-900">
                      {toPersianDigits(selectedGroup.name)}
                    </h1>
                    <span className="text-xs font-semibold text-slate-500">
                      · {selectedIsOwner ? 'نقش شما: سازنده' : 'نقش شما: عضو دعوت‌شده'}
                    </span>
                  </div>
                  {selectedGroup.description && (
                    <p className="text-xs text-slate-600 leading-relaxed">
                      {toPersianDigits(selectedGroup.description)}
                    </p>
                  )}
                  <div className="text-xs text-slate-500 tabular-nums flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span>
                      سازنده: {toPersianDigits(selectedGroup.ownerName || selectedGroup.ownerEmail)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      قالب پیش‌فرض:{' '}
                      {toPersianDigits(
                        selectedGroup.defaultTemplateName || DEFAULT_GROUP_TEMPLATE_NAME
                      )}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {toPersianDigits(selectedGroup.members.length)} عضو
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {toPersianDigits(selectedGroupMinutes.length)} صورت‌جلسه ثبت‌شده
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onStartMinutesForGroup(selectedGroup)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors"
                  >
                    <FilePlus2 className="w-3.5 h-3.5" />
                    ایجاد صورت‌جلسه جدید
                  </button>

                  <button
                    type="button"
                    onClick={() => onOpenGroupAnalysis(selectedGroup)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100 transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    تحلیل
                  </button>

                  {selectedIsOwner && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          editingGroupId === selectedGroup.id
                            ? resetForm()
                            : handleStartEdit(selectedGroup)
                        }
                        className={`inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                          editingGroupId === selectedGroup.id
                            ? 'border-blue-600 bg-blue-50 text-blue-800'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {editingGroupId === selectedGroup.id ? (
                          <>
                            <X className="w-3.5 h-3.5" />
                            بستن ویرایش
                          </>
                        ) : (
                          <>
                            <Pencil className="w-3.5 h-3.5" />
                            ویرایش گروه
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (editingGroupId === selectedGroup.id) {
                            setEditingGroupId(null);
                          }
                          setConfirmDeleteId(selectedGroup.id);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        حذف
                      </button>
                    </>
                  )}

                  {canLeaveSelectedGroup && (
                    <button
                      type="button"
                      onClick={() => setConfirmLeaveId(selectedGroup.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      خروج از گروه
                    </button>
                  )}
                </div>
              </div>

              {leaveError && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                  {leaveError}
                </div>
              )}

              {confirmDeleteId === selectedGroup.id && (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5">
                  <span className="text-xs font-medium text-red-900">
                    آیا از حذف کامل این گروه مطمئن هستید؟
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        void onDeleteGroup(selectedGroup.id).then(() => setConfirmDeleteId(null));
                      }}
                      className="rounded-md bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800"
                    >
                      تایید حذف گروه
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
                    >
                      انصراف
                    </button>
                  </div>
                </div>
              )}

              {confirmLeaveId === selectedGroup.id && (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5">
                  <span className="text-xs font-medium text-red-900">
                    با خروج از این گروه، دسترسی شما به گروه قطع می‌شود. آیا مطمئن هستید؟
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={leaveLoading}
                      onClick={() => void handleConfirmLeave(selectedGroup.id)}
                      className="inline-flex items-center gap-1 rounded-md bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-60"
                    >
                      {leaveLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      تایید خروج
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmLeaveId(null)}
                      className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
                    >
                      انصراف
                    </button>
                  </div>
                </div>
              )}

              {formSuccess &&
                !isDesktopLayout &&
                formSuccessTarget === 'edit' &&
                editingGroupId !== selectedGroup.id && (
                  <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                    <Check className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>{formSuccess}</span>
                  </div>
                )}

              {!isDesktopLayout && editingGroupId === selectedGroup.id && renderGroupForm()}
            </header>

            {/* Group Document Analysis & Advanced Text Search Box (3 Sections: Toolbar, Feed/Search, Composer) */}
            <div
              ref={analysisBoxRef}
              className="rounded-xl border border-slate-200 bg-slate-50 overflow-hidden flex flex-col"
            >
              {/* Section 1: Toolbar with 2-Mode Segmented Switcher */}
              <div className="bg-white border-b border-slate-200 px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  {workspaceMode === 'chat' ? (
                    <Sparkles className="w-4 h-4 text-blue-700 shrink-0" />
                  ) : (
                    <Search className="w-4 h-4 text-blue-700 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 truncate">
                      {workspaceMode === 'chat'
                        ? `دستیار تحلیل مستند · ${selectedScopeLabel}`
                        : `جستجوی متنی پیشرفته · ${selectedScopeLabel}`}
                    </div>
                    <div className="text-[11px] text-slate-500 tabular-nums truncate">
                      {workspaceMode === 'chat'
                        ? `پاسخ‌دهی صرفاً محدود به ${toPersianDigits(selectedFiles.length)} منبع انتخاب‌شده از ${selectedScopeLabel} بدون تولید اطلاعات خارج از متن`
                        : `جستجوی کلیدواژه یا نام افراد در بین ${toPersianDigits(selectedFiles.length)} صورت‌جلسه انتخاب‌شده از ${selectedScopeLabel}`}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {/* Segmented Mode Toggle */}
                  <div
                    role="tablist"
                    aria-label="حالت پنل تحلیل"
                    className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={workspaceMode === 'chat'}
                      onClick={() => setWorkspaceMode('chat')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        workspaceMode === 'chat'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Bot className="w-3.5 h-3.5" />
                      چت تحلیلی
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={workspaceMode === 'search'}
                      onClick={() => setWorkspaceMode('search')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        workspaceMode === 'search'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Search className="w-3.5 h-3.5" />
                      جستجوی متنی پیشرفته
                    </button>
                  </div>

                  {workspaceMode === 'chat' && messages.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveScopeMessages([]);
                        setChatError(null);
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      گفت‌وگوی جدید
                    </button>
                  )}

                  {workspaceMode === 'search' &&
                    advancedSearchResults.hasQuery &&
                    advancedSearchResults.documents.length > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleCopySearchResults()}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                      >
                        {copiedSearchResults ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-700" />
                            <span className="text-emerald-800">نتایج کپی شد</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>کپی نتایج متنی</span>
                          </>
                        )}
                      </button>
                    )}
                </div>
              </div>

              {workspaceMode === 'chat' ? (
                <>
                  {/* Section 2: Messages Feed */}
                  <div className="max-h-[420px] overflow-y-auto p-5 lg:p-6 space-y-5">
                    {messages.length === 0 ? (
                      <div className="max-w-2xl mx-auto py-2">
                        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-2 text-right">
                          <div className="flex items-center gap-2 text-blue-800 font-bold text-sm">
                            <Bot className="w-5 h-5" />
                            <span>پرسش از صورت‌جلسات انتخاب‌شده</span>
                          </div>
                          <p className="text-xs text-slate-600 leading-relaxed">
                            صورت‌جلسات مورد نظر خود را از لیست صورت‌جلسات این گروه در پایین تیک بزنید و هر پرسشی درباره مصوبات، تصمیمات، موضوعات مالی، مسئولین پیگیری یا بازه‌های زمانی (مانند دو ماه اخیر) بپرسید. پاسخ‌ها فقط و دقیقاً بر پایه متن اسناد انتخاب‌شده با ذکر منبع ارائه می‌شوند.
                          </p>
                        </div>
                      </div>
                    ) : (
                      <div className="max-w-3xl mx-auto space-y-4">
                        {messages.map((msg) => (
                          <div
                            key={msg.id}
                            className={`flex ${msg.role === 'user' ? 'justify-start' : 'justify-end'}`}
                          >
                            {msg.role === 'user' ? (
                              <div className="max-w-[85%] rounded-xl rounded-tr-xs bg-slate-900 text-white px-4 py-3 text-xs leading-relaxed">
                                {msg.text}
                              </div>
                            ) : (
                              <div className="w-full rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3 shadow-xs">
                                {msg.foundInSources === false && (
                                  <div className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-semibold text-amber-900">
                                    <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                                    <span>در منابع انتخاب‌شده اطلاعات مستقیمی برای این پرسش یافت نشد</span>
                                  </div>
                                )}

                                <div className="text-xs sm:text-[13px] text-slate-800 leading-relaxed whitespace-pre-line">
                                  {msg.text}
                                </div>

                                {msg.citations && msg.citations.length > 0 && (
                                  <div className="border-t border-slate-100 pt-3 space-y-2">
                                    <div className="text-[11px] font-bold text-slate-600">
                                      منابع استنادشده ({toPersianDigits(msg.citations.length)}):
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                      {msg.citations.map((cit, idx) => {
                                        const matchedFile = fileMap.get(cit.minutesId);
                                        return (
                                          <div
                                            key={`${cit.minutesId}-${idx}`}
                                            className="rounded-md border border-slate-200 bg-slate-50/70 p-2.5 space-y-1 text-[11px]"
                                          >
                                            <div className="flex items-center justify-between gap-2">
                                              <span className="font-bold text-slate-900 truncate">
                                                {cit.title}
                                                {cit.date ? ` (${cit.date})` : ''}
                                              </span>
                                              {matchedFile && (
                                                <button
                                                  type="button"
                                                  onClick={() => onOpenMinutes(matchedFile)}
                                                  className="inline-flex items-center gap-0.5 text-blue-700 hover:text-blue-900 font-semibold shrink-0"
                                                >
                                                  مشاهده
                                                  <ExternalLink className="w-3 h-3" />
                                                </button>
                                              )}
                                            </div>
                                            {cit.excerpt && (
                                              <p className="text-slate-600 leading-relaxed line-clamp-2">
                                                «{cit.excerpt}»
                                              </p>
                                            )}
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        ))}

                        {isAnalyzing && (
                          <div className="rounded-xl border border-slate-200 bg-white p-4 flex items-center gap-2.5 text-xs text-slate-600">
                            <Loader2 className="w-4 h-4 animate-spin text-blue-700 shrink-0" />
                            <span>
                              در حال بررسی دقیق {toPersianDigits(selectedFiles.length)} صورت‌جلسه انتخاب‌شده...
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Section 3: Input Composer */}
                  <div className="bg-white border-t border-slate-200 p-4 shrink-0">
                    <div className="max-w-3xl mx-auto space-y-2">
                      {chatError && (
                        <div className="rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-xs text-red-800">
                          {chatError}
                        </div>
                      )}

                      {selectedFiles.length === 0 && (
                        <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-900 flex items-center justify-between gap-2">
                          <span>
                            {selectedGroupMinutes.length === 0
                              ? 'در این گروه هنوز صورت‌جلسه‌ای ثبت نشده است.'
                              : 'هیچ صورت‌جلسه‌ای به عنوان مبنای تحلیل انتخاب نشده است. حداقل یک صورت‌جلسه را از لیست پایین تیک بزنید.'}
                          </span>
                          {selectedGroupMinutes.length > 0 && (
                            <button
                              type="button"
                              onClick={handleSelectAllMinutes}
                              className="font-bold text-blue-800 hover:underline shrink-0"
                            >
                              انتخاب همه
                            </button>
                          )}
                        </div>
                      )}

                      {/* Quick-Question Prompt Buttons */}
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-semibold text-slate-500">
                          پرسش‌های آماده (درج در کادر پرسش برای بررسی و ارسال روی{' '}
                          {toPersianDigits(selectedFiles.length)} صورت‌جلسه انتخاب‌شده):
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {QUICK_CHAT_PROMPTS.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              disabled={isAnalyzing}
                              onClick={() => {
                                setChatError(null);
                                setQuestionInput(item.prompt);
                                requestAnimationFrame(() => {
                                  const el = questionInputRef.current;
                                  if (el) {
                                    el.focus();
                                    el.setSelectionRange(el.value.length, el.value.length);
                                  }
                                });
                              }}
                              title={item.prompt}
                              className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:border-blue-400 hover:bg-blue-50/70 hover:text-blue-900 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                            >
                              {item.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleSendQuestion();
                        }}
                        className="flex items-end gap-2"
                      >
                        <textarea
                          ref={questionInputRef}
                          rows={3}
                          value={questionInput}
                          onChange={(e) => handlePersianDigitInput(e, setQuestionInput)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault();
                              void handleSendQuestion();
                            }
                          }}
                          placeholder="پرسش خود را درباره صورت‌جلسات انتخاب‌شده این گروه بنویسید (مثلاً: در دو ماه اخیر چند مصوبه درباره تامین مالی داشتیم؟)..."
                          className="flex-1 rounded-lg border border-slate-300 bg-slate-50/60 px-3.5 py-2.5 text-xs leading-relaxed text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none resize-none"
                        />
                        <button
                          type="submit"
                          disabled={
                            isAnalyzing || !questionInput.trim() || selectedFiles.length === 0
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-45 transition-colors shrink-0 h-[42px]"
                        >
                          {isAnalyzing ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Send className="w-4 h-4" />
                          )}
                          ارسال
                        </button>
                      </form>
                    </div>
                  </div>
                </>
              ) : (
                /* Advanced Text Search Mode */
                <div className="flex flex-col min-h-0">
                  <div className="bg-white border-b border-slate-200 px-4 sm:px-5 py-3.5 space-y-3 shrink-0">
                    <div className="max-w-4xl mx-auto space-y-2.5">
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                        <div className="relative flex-1">
                          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            value={advancedQuery}
                            onChange={(e) => {
                              setCopiedSearchResults(false);
                              handlePersianDigitInput(e, setAdvancedQuery);
                            }}
                            placeholder="عبارت کلیدی یا نام شخص را در بین صورت‌جلسات انتخاب‌شده این گروه جستجو کنید..."
                            className="w-full rounded-lg border border-slate-300 bg-slate-50/70 pr-9 pl-9 py-2 text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                          />
                          {advancedQuery && (
                            <button
                              type="button"
                              onClick={() => {
                                setAdvancedQuery('');
                                setCopiedSearchResults(false);
                              }}
                              aria-label="پاک کردن عبارت جستجو"
                              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-0.5 rounded"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        <div
                          role="group"
                          aria-label="نحوه تطابق عبارت"
                          className="grid grid-cols-2 rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px] shrink-0"
                        >
                          <button
                            type="button"
                            onClick={() => setSearchMatchMode('allTerms')}
                            className={`px-3 py-1.5 rounded-md font-semibold transition-colors whitespace-nowrap ${
                              searchMatchMode === 'allTerms'
                                ? 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            همه کلمات
                          </button>
                          <button
                            type="button"
                            onClick={() => setSearchMatchMode('exact')}
                            className={`px-3 py-1.5 rounded-md font-semibold transition-colors whitespace-nowrap ${
                              searchMatchMode === 'exact'
                                ? 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            عبارت دقیق
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
                          {(
                            [
                              { id: 'all', label: 'همه بخش‌ها' },
                              { id: 'people', label: 'نام افراد و مسئولین' },
                              { id: 'resolutions', label: 'مصوبات' },
                              { id: 'decisions', label: 'پیگیری اقدامات' },
                              { id: 'summary', label: 'شرح مذاکرات' },
                              { id: 'agenda', label: 'دستور جلسه' },
                            ] as const
                          ).map((tab) => (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() => setSearchTarget(tab.id)}
                              className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                                searchTarget === tab.id
                                  ? 'bg-white text-slate-900 shadow-xs'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              {tab.label}
                            </button>
                          ))}
                        </div>

                        {advancedSearchResults.hasQuery && selectedFiles.length > 0 && (
                          <div className="text-[11px] text-slate-600 tabular-nums">
                            <strong className="text-slate-900">
                              {toPersianDigits(advancedSearchResults.totalHits)}
                            </strong>{' '}
                            مورد در{' '}
                            <strong className="text-slate-900">
                              {toPersianDigits(advancedSearchResults.documents.length)}
                            </strong>{' '}
                            صورت‌جلسه (از {toPersianDigits(selectedFiles.length)} منبع انتخابی)
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="max-h-[420px] overflow-y-auto p-4 sm:p-6">
                    <div className="max-w-4xl mx-auto space-y-4">
                      {selectedFiles.length === 0 ? (
                        <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-3">
                          <div className="space-y-1">
                            <div className="font-bold">
                              هیچ صورت‌جلسه‌ای به عنوان مبنای تحلیل و جستجو انتخاب نشده است
                            </div>
                            <p className="text-amber-800">
                              برای جستجوی متنی، حداقل یک صورت‌جلسه را از لیست «صورت‌جلسات این گروه» در پایین تیک بزنید.
                            </p>
                          </div>
                          {selectedGroupMinutes.length > 0 && (
                            <button
                              type="button"
                              onClick={handleSelectAllMinutes}
                              className="rounded-lg bg-slate-900 px-3.5 py-2 text-[11px] font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                            >
                              انتخاب همه منابع ({toPersianDigits(selectedGroupMinutes.length)})
                            </button>
                          )}
                        </div>
                      ) : !advancedSearchResults.hasQuery ? (
                        <div className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-2.5">
                          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                            <Search className="w-4 h-4 text-blue-700 shrink-0" />
                            <span>جستجوی دقیق در متن صورت‌جلسات انتخاب‌شده</span>
                          </div>
                          <p className="text-xs text-slate-600 leading-relaxed">
                            عبارت کلیدی، موضوع جلسه، شماره سند یا نام یک شخص (رئیس، دبیر، حاضرین، امضاکنندگان یا مسئول پیگیری) را وارد کنید تا تمام بخش‌های منطبق از{' '}
                            <span className="font-semibold text-slate-900 tabular-nums">
                              {toPersianDigits(selectedFiles.length)}
                            </span>{' '}
                            صورت‌جلسه انتخاب‌شده به صورت متنی و با هایلایت دقیق نمایش داده شوند.
                          </p>
                        </div>
                      ) : advancedSearchResults.documents.length === 0 ? (
                        <div className="rounded-xl border border-slate-200 bg-white p-6 text-center space-y-2.5">
                          <Search className="w-5 h-5 text-slate-400 mx-auto" />
                          <div className="text-xs font-bold text-slate-900">
                            موردی برای «{toPersianDigits(advancedQuery.trim())}» یافت نشد
                          </div>
                          <p className="text-[11px] text-slate-500 leading-relaxed max-w-md mx-auto">
                            در {toPersianDigits(selectedFiles.length)} صورت‌جلسه انتخاب‌شده و بخش انتخابی فعلی نتیجه‌ای وجود نداشت. می‌توانید فیلتر بخش را روی «همه بخش‌ها» بگذارید یا صورت‌جلسات بیشتری را از لیست پایین تیک بزنید.
                          </p>
                          {(searchTarget !== 'all' || searchMatchMode === 'exact') && (
                            <div className="pt-1 flex items-center justify-center gap-2">
                              {searchTarget !== 'all' && (
                                <button
                                  type="button"
                                  onClick={() => setSearchTarget('all')}
                                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                                >
                                  جستجو در همه بخش‌ها
                                </button>
                              )}
                              {searchMatchMode === 'exact' && (
                                <button
                                  type="button"
                                  onClick={() => setSearchMatchMode('allTerms')}
                                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                                >
                                  تغییر به تطابق همه کلمات
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-3">
                          {advancedSearchResults.documents.map(({ file, hits }) => {
                            const docTitle = toPersianDigits(
                              file.fileName || file.title || 'صورت‌جلسه'
                            );
                            return (
                              <article
                                key={file.id}
                                className="rounded-lg border border-slate-200 bg-white overflow-hidden"
                              >
                                <div className="px-4 py-3 bg-slate-50/70 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                                  <div className="min-w-0 space-y-0.5">
                                    <h3 className="text-xs font-bold text-slate-900 leading-snug">
                                      {docTitle}
                                    </h3>
                                    <div className="text-[11px] text-slate-500 tabular-nums flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                                      {file.meetingDate && (
                                        <span>{toPersianDigits(file.meetingDate)}</span>
                                      )}
                                      {file.groupName && (
                                        <>
                                          <span aria-hidden="true">·</span>
                                          <span>{toPersianDigits(file.groupName)}</span>
                                        </>
                                      )}
                                      <span aria-hidden="true">·</span>
                                      <span
                                        className={
                                          file.status === 'closed'
                                            ? 'text-emerald-700 font-semibold'
                                            : 'text-amber-700 font-semibold'
                                        }
                                      >
                                        {file.status === 'closed' ? 'بسته' : 'باز'}
                                      </span>
                                      <span aria-hidden="true">·</span>
                                      <span className="text-blue-800 font-semibold">
                                        {toPersianDigits(hits.length)} تطابق متنی
                                      </span>
                                    </div>
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() => onOpenMinutes(file)}
                                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-50 hover:border-blue-300 whitespace-nowrap shrink-0"
                                  >
                                    مشاهده صورت‌جلسه
                                    <ExternalLink className="w-3 h-3" />
                                  </button>
                                </div>

                                <div className="divide-y divide-slate-100">
                                  {hits.map((hit) => (
                                    <div key={hit.id} className="px-4 py-2.5 space-y-1">
                                      <div className="text-[11px] font-semibold text-blue-800">
                                        {hit.sectionLabel}
                                      </div>
                                      <p className="text-xs text-slate-800 leading-relaxed whitespace-pre-line">
                                        {renderHighlightedText(hit.excerpt, hit.ranges)}
                                      </p>
                                    </div>
                                  ))}
                                </div>
                              </article>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Group Minutes List (with Analysis Source Checkboxes) */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <FileText className="w-4 h-4 text-blue-700 shrink-0" />
                    <h2 className="text-sm font-bold text-slate-900">
                      صورت‌جلسات این گروه ({toPersianDigits(selectedGroupMinutes.length)})
                    </h2>
                  </div>
                  {selectedGroupMinutes.length > 0 && (
                    <p className="text-[11px] text-slate-500 tabular-nums">
                      صورت‌جلسات دارای تیک، مبنای تحلیل و جستجو در باکس بالا هستند (
                      <strong className="text-blue-800">
                        {toPersianDigits(selectedFiles.length)}
                      </strong>{' '}
                      از {toPersianDigits(selectedGroupMinutes.length)} صورت‌جلسه انتخاب‌شده)
                    </p>
                  )}
                </div>

                {selectedGroupMinutes.length > 0 && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={selectedFiles.length === selectedGroupMinutes.length}
                      onClick={handleSelectAllMinutes}
                      className="rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-45 whitespace-nowrap shrink-0"
                    >
                      انتخاب همه
                    </button>
                    <button
                      type="button"
                      disabled={selectedFiles.length === 0}
                      onClick={handleClearAllMinutes}
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap shrink-0"
                    >
                      پاکسازی انتخاب
                    </button>
                  </div>
                )}
              </div>

              {selectedGroupMinutes.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/50 p-6 text-center space-y-2">
                  <div className="text-xs font-semibold text-slate-700">
                    هنوز صورت‌جلسه‌ای برای این گروه ثبت نشده است
                  </div>
                  <p className="text-[11px] text-slate-500">
                    از دکمه «ایجاد صورت‌جلسه جدید» در بالا استفاده کنید تا اولین صورت‌جلسه این گروه را تدوین نمایید.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 overflow-hidden">
                  {selectedGroupMinutes.map((file) => {
                    const isClosed = file.status === 'closed';
                    const isCheckedForAnalysis = selectedIds.includes(file.id);
                    return (
                      <div
                        key={file.id}
                        onClick={() => handleToggleOneMinute(file.id)}
                        role="checkbox"
                        aria-checked={isCheckedForAnalysis}
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === ' ' || e.key === 'Enter') {
                            e.preventDefault();
                            handleToggleOneMinute(file.id);
                          }
                        }}
                        className={`cursor-pointer px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                          isCheckedForAnalysis
                            ? 'bg-blue-50/40 hover:bg-blue-50/70'
                            : 'bg-white hover:bg-slate-50/70'
                        }`}
                      >
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          <span
                            className="mt-0.5 text-blue-700 shrink-0"
                            title={
                              isCheckedForAnalysis
                                ? 'انتخاب‌شده به عنوان مبنای تحلیل'
                                : 'برای افزودن به مبنای تحلیل کلیک کنید'
                            }
                          >
                            {isCheckedForAnalysis ? (
                              <CheckSquare className="w-4 h-4 text-blue-700" />
                            ) : (
                              <Square className="w-4 h-4 text-slate-400" />
                            )}
                          </span>

                          <div className="min-w-0 space-y-1 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-bold text-slate-900 truncate">
                                {toPersianDigits(file.fileName || file.title)}
                              </span>
                              {isClosed ? (
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600">
                                  <Lock className="w-3 h-3" />
                                  بسته
                                </span>
                              ) : (
                                <span className="text-[11px] font-semibold text-emerald-700">
                                  باز
                                </span>
                              )}
                              {isCheckedForAnalysis && (
                                <span className="inline-flex items-center gap-1 rounded bg-blue-100/80 px-1.5 py-0.5 text-[10px] font-semibold text-blue-800">
                                  <Check className="w-2.5 h-2.5" />
                                  مبنای تحلیل
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 tabular-nums flex flex-wrap items-center gap-x-2">
                              {file.meetingDate && (
                                <span>تاریخ: {toPersianDigits(file.meetingDate)}</span>
                              )}
                              {(file.secretaryName || file.creatorName) && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>
                                    دبیر جلسه:{' '}
                                    {toPersianDigits(file.secretaryName || file.creatorName)}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenMinutes(file);
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 hover:border-blue-300 transition-colors whitespace-nowrap shrink-0 self-start sm:self-center"
                        >
                          <span>مشاهده صورت‌جلسه</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </section>
  );
};
