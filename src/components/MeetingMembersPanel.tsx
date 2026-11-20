import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Lock,
  Plus,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { EditableSectionKey } from './DocumentPreview';
import { DEFAULT_TEMPLATE_CONFIG } from '../data/presets';
import type {
  MeetingGroup,
  MeetingMinutesData,
  ParticipantInfo,
  TemplateConfig,
} from '../types/minutes';
import { isValidEmailFormat, normalizeEmail } from '../firebase/schemas';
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
  groups: MeetingGroup[];
  collabSettings: MinutesCollabSettings;
  onCollabChange: (next: MinutesCollabSettings) => void;
  onApplyTemplateConfig?: (config: TemplateConfig) => void;
  isReadOnly?: boolean;
  isClosed?: boolean;
  closedAtLabel?: string;
  closedByName?: string;
  onNavigateToGroups?: () => void;
  externalJumpRequest?: { section: EditableSectionKey; nonce: number } | null;
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export const MeetingMembersPanel: React.FC<MeetingMembersPanelProps> = ({
  data,
  onChange,
  isAuthenticated,
  currentUserEmail,
  currentUserName,
  creatorEmail,
  groups,
  collabSettings,
  onCollabChange,
  onApplyTemplateConfig,
  isReadOnly = false,
  isClosed = false,
  closedAtLabel = '',
  closedByName = '',
  onNavigateToGroups,
  externalJumpRequest,
}) => {
  const [participantEmailInput, setParticipantEmailInput] = useState('');
  const [participantNameInput, setParticipantNameInput] = useState('');
  const [participantError, setParticipantError] = useState<string | null>(null);
  const [highlightedSection, setHighlightedSection] = useState<EditableSectionKey | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  const normalizedMyEmail = normalizeEmail(currentUserEmail);
  const normalizedCreatorEmail = normalizeEmail(creatorEmail || currentUserEmail);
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
    if (isReadOnly) return;
    onChange({ ...data, [key]: value });
  };

  const handleSelectGroup = (groupId: string) => {
    if (isReadOnly) return;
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

    onCollabChange({
      groupId: found.id,
      groupName: found.name,
      chairpersonEmail: '',
      chairpersonName: '',
      participants: found.members.map((m) => ({
        email: normalizeEmail(m.email),
        name: toPersianDigits(m.name || ''),
      })),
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
          role: em === normalizedCreatorEmail ? 'دبیر جلسه' : 'عضو جلسه',
          status: 'present',
          present: true,
          email: em,
        };
      });
    }
    if (Object.keys(nextMinutesPatch).length > 0) {
      onChange({
        ...data,
        ...nextMinutesPatch,
      });
    }

    if (onApplyTemplateConfig) {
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
    if (target === normalizedMyEmail || target === normalizedCreatorEmail) return;
    onCollabChange({
      ...collabSettings,
      participants: effectiveParticipants.filter((p) => p.email !== target),
    });
  };

  const handleSyncParticipantsToSignatoriesAndAttendees = () => {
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
        };
      }
      const isSec = Boolean(normalizedCreatorEmail && p.email === normalizedCreatorEmail);
      return {
        id: makeId('att'),
        name: displayName,
        role: isSec ? 'دبیر جلسه' : 'عضو جلسه',
        status: 'present' as const,
        present: true,
        email: p.email,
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
      const isSec = Boolean(normalizedCreatorEmail && p.email === normalizedCreatorEmail);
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
                : 'حالت مشاهده (ویرایش فقط برای دبیر جلسه)'}
            </span>
          </div>
          <p className="text-[11px] opacity-90">
            {isClosed
              ? toPersianDigits(
                  `توسط ${closedByName || 'دبیر جلسه'}${closedAtLabel ? ` در تاریخ ${closedAtLabel}` : ''} تایید و بسته شده و دیگر برای هیچ‌کس قابل ویرایش نیست.`
                )
              : 'شما می‌توانید در پیش‌نمایش سمت چپ روی تیترهای اصلی نظر بگذارید و در انتهای صفحه صورت‌جلسه را تایید کنید.'}
          </p>
        </div>
      )}

      {/* Group & Participants Assignment */}
      <section
        id="editor-section-group"
        className="border border-slate-200 bg-white rounded-lg p-4 space-y-3 scroll-mt-4"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-blue-700" />
            <h3 className="text-sm font-bold text-slate-900">
              اعضا گروه
            </h3>
          </div>
          {onNavigateToGroups && !isReadOnly && (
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
            disabled={isReadOnly}
            className={`space-y-3 ${isReadOnly ? 'opacity-75' : ''}`}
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
                {groups.map((grp) => (
                  <option key={grp.id} value={grp.id}>
                    {toPersianDigits(grp.name)} ({toPersianDigits(grp.members.length)} عضو)
                  </option>
                ))}
              </select>
              <p className="text-[10px] text-slate-500 mt-1 leading-relaxed">
                ایجادکننده صورت‌جلسه به‌عنوان دبیر جلسه، دسترسی دعوت اعضا، ویرایش و بستن نهایی (پس از رسیدن به حد نصاب تاییدیه‌ها) را دارد.
              </p>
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
                  const isCreator = Boolean(
                    normalizedCreatorEmail && p.email === normalizedCreatorEmail
                  );
                  const canRemove = !isReadOnly && !isMe && !isCreator;
                  return (
                    <div
                      key={p.email}
                      className="py-1 flex items-center justify-between gap-2 text-[11px]"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-medium text-slate-800 truncate">
                          {p.name || p.email}
                        </span>
                        {isCreator ? (
                          <span className="text-blue-700 font-semibold shrink-0">
                            {isMe ? '(دبیر جلسه / شما)' : '(دبیر جلسه)'}
                          </span>
                        ) : isMe ? (
                          <span className="text-slate-600 font-medium shrink-0">
                            (شما)
                          </span>
                        ) : null}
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

      {/* Attendees & Signatories */}
      <section
        id="editor-section-attendees"
        className={`rounded-lg border p-4 space-y-3 transition-all duration-300 scroll-mt-4 ${
          isAttendeesHighlighted
            ? 'border-blue-500 ring-2 ring-blue-500/30 bg-blue-50/25 shadow-sm'
            : 'border-slate-200 bg-white'
        }`}
      >
        <div id="editor-section-signatories" className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">
            حاضرین، غایبین، با تأخیر و امضاکنندگان نهایی
          </h3>
          {!isReadOnly && (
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
              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-900"
            >
              <Plus className="w-3.5 h-3.5" />
              افزودن فرد
            </button>
          )}
        </div>

        <fieldset
          disabled={isReadOnly}
          className={`space-y-2 ${isReadOnly ? 'opacity-75' : ''}`}
        >
          {data.attendees.map((att, idx) => {
            const currentStatus = att.status || (att.present !== false ? 'present' : 'absent');
            return (
              <div
                key={att.id}
                className="rounded-md border border-slate-200 bg-slate-50/60 p-2.5 space-y-2"
              >
                {!isReadOnly && effectiveParticipants.length > 0 && (
                  <div className="flex items-center justify-between gap-2 pb-1 border-b border-slate-200/60 text-[11px]">
                    <span className="text-slate-500 font-medium">همگام‌سازی سریع:</span>
                    <select
                      className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-700 focus:border-blue-600 focus:outline-none"
                      onChange={(e) => {
                        const selectedEmail = e.target.value;
                        if (!selectedEmail) return;
                        const p = effectiveParticipants.find(
                          (item) => item.email === selectedEmail
                        );
                        if (!p) return;
                        const isSec = Boolean(
                          normalizedCreatorEmail && p.email === normalizedCreatorEmail
                        );
                        const next = [...data.attendees];
                        next[idx] = {
                          ...att,
                          name: toPersianDigits(p.name || p.email),
                          email: p.email,
                          role: att.role || (isSec ? 'دبیر جلسه' : 'عضو جلسه'),
                        };
                        updateField('attendees', next);
                        e.target.value = '';
                      }}
                      defaultValue=""
                    >
                      <option value="" disabled>
                        انتخاب نام و ایمیل از اعضای گروه...
                      </option>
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
                        const next = [...data.attendees];
                        next[idx] = {
                          ...att,
                          name: val,
                          ...(matched ? { email: matched.email } : {}),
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
                  {!isReadOnly && (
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
        </fieldset>
      </section>
    </div>
  );
};
