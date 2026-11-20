import React, { useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  Copy,
  Eye,
  Link2,
  Loader2,
  Mail,
  MessageSquarePlus,
  Pencil,
  Send,
  ShieldAlert,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { findLinkedAttendeeForEmail, isValidEmailFormat, normalizeEmail } from '../firebase/schemas';
import type {
  Attendee,
  InviteRole,
  MinutesInvite,
  ParticipantInfo,
} from '../types/minutes';
import { handlePersianDigitInput, toPersianDigits } from '../utils/persianNumbers';

interface ShareMinutesModalProps {
  isOpen: boolean;
  onClose: () => void;
  minutesId?: string | null;
  minutesTitle: string;
  isClosed: boolean;
  isAuthenticated: boolean;
  isSecretary: boolean;
  isUnsavedDraft: boolean;
  allowLinkInvites: boolean;
  activeInvites: MinutesInvite[];
  secretaryEmail: string;
  commenterEmails: string[];
  editorEmails: string[];
  participants: ParticipantInfo[];
  attendees: Attendee[];
  hasGmailToken?: boolean;
  onSignIn: () => void;
  onToggleAllowLinkInvites: (allow: boolean) => Promise<void>;
  onCreateInvite: (role: InviteRole, isAttendee: boolean) => Promise<MinutesInvite>;
  onRevokeInvite: (inviteToken: string) => Promise<void>;
  onInviteByEmail: (args: {
    email: string;
    name?: string;
    role: InviteRole;
    isAttendee: boolean;
    sendEmail: boolean;
  }) => Promise<{ emailSent: boolean; emailNotice?: string }>;
  onUpdateMemberRole: (targetEmail: string, role: InviteRole) => Promise<void>;
  onTransferSecretary?: (targetEmail: string) => Promise<void>;
}

function buildInviteUrl(token: string): string {
  if (typeof window === 'undefined') return `/?invite=${encodeURIComponent(token)}`;
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('invite', token);
  return url.toString();
}

function buildDirectMinutesUrl(minutesId: string, confirmAttendee = false): string {
  if (typeof window === 'undefined') {
    return `/?minutes=${encodeURIComponent(minutesId)}${confirmAttendee ? '&confirmAttendee=1' : ''}`;
  }
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('minutes', minutesId);
  if (confirmAttendee) {
    url.searchParams.set('confirmAttendee', '1');
  }
  return url.toString();
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

const ROLE_OPTIONS: Array<{
  value: InviteRole;
  label: string;
  shortLabel: string;
  description: string;
  Icon: React.FC<{ className?: string }>;
  iconClass: string;
}> = [
  {
    value: 'viewer',
    label: 'مشاهده‌گر',
    shortLabel: 'مشاهده‌گر',
    description: 'فقط مشاهده متن و اطلاعات صورت‌جلسه (بدون امکان ثبت نظر یا ویرایش).',
    Icon: Eye,
    iconClass: 'text-slate-600',
  },
  {
    value: 'commenter',
    label: 'امکان ثبت نظر',
    shortLabel: 'ثبت نظر',
    description: 'مشاهده صورت‌جلسه و ثبت دیدگاه روی بخش‌های مختلف سند.',
    Icon: MessageSquarePlus,
    iconClass: 'text-sky-700',
  },
  {
    value: 'editor',
    label: 'امکان ویرایش',
    shortLabel: 'ویرایشگر',
    description:
      'مشاهده، ثبت نظر و ویرایش محتوای صورت‌جلسه (تغییر وضعیت حضور و بستن سند فقط با دبیر است).',
    Icon: Pencil,
    iconClass: 'text-emerald-700',
  },
];

function getRoleLabel(role: InviteRole): string {
  if (role === 'editor') return 'امکان ویرایش';
  if (role === 'commenter') return 'امکان ثبت نظر';
  return 'مشاهده‌گر';
}

export const ShareMinutesModal: React.FC<ShareMinutesModalProps> = ({
  isOpen,
  onClose,
  minutesId,
  minutesTitle,
  isClosed,
  isAuthenticated,
  isSecretary,
  isUnsavedDraft,
  allowLinkInvites,
  activeInvites,
  secretaryEmail,
  commenterEmails,
  editorEmails,
  participants,
  attendees,
  hasGmailToken = false,
  onSignIn,
  onToggleAllowLinkInvites,
  onCreateInvite,
  onRevokeInvite,
  onInviteByEmail,
  onUpdateMemberRole,
  onTransferSecretary,
}) => {
  const [selectedRole, setSelectedRole] = useState<InviteRole>('viewer');
  const [inviteAsAttendee, setInviteAsAttendee] = useState(false);
  const [togglingMode, setTogglingMode] = useState(false);

  // Link creation states
  const [creating, setCreating] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [latestInvite, setLatestInvite] = useState<MinutesInvite | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Direct email invite states
  const [directEmail, setDirectEmail] = useState('');
  const [directName, setDirectName] = useState('');
  const [sendEmailWithInvite, setSendEmailWithInvite] = useState(true);
  const [invitingByEmail, setInvitingByEmail] = useState(false);
  const [directSuccess, setDirectSuccess] = useState<string | null>(null);
  const [lastDirectUrl, setLastDirectUrl] = useState<string | null>(null);

  // Member role & transfer states
  const [updatingRoleEmail, setUpdatingRoleEmail] = useState<string | null>(null);
  const [confirmTransferEmail, setConfirmTransferEmail] = useState<string | null>(null);
  const [transferringEmail, setTransferringEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const normalizedSecretaryEmail = normalizeEmail(secretaryEmail);
  const normalizedEditorSet = new Set(editorEmails.map((em) => normalizeEmail(em)).filter(Boolean));
  const normalizedCommenterSet = new Set(
    commenterEmails.map((em) => normalizeEmail(em)).filter(Boolean)
  );

  const otherJoinedMembers: ParticipantInfo[] = [];
  const seenEmails = new Set<string>();
  for (const p of participants) {
    const em = normalizeEmail(p.email);
    if (!em || em === normalizedSecretaryEmail || seenEmails.has(em)) continue;
    seenEmails.add(em);
    otherJoinedMembers.push({ email: em, name: p.name || em });
  }
  for (const em of [...normalizedEditorSet, ...normalizedCommenterSet]) {
    if (em === normalizedSecretaryEmail || seenEmails.has(em)) continue;
    seenEmails.add(em);
    otherJoinedMembers.push({ email: em, name: em });
  }

  const handleCopyText = async (key: string, text: string) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedId(key);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === key ? null : prev));
      }, 2200);
    }
  };

  const handleSwitchMode = async (nextAllowLink: boolean) => {
    if (nextAllowLink === allowLinkInvites) return;
    setError(null);
    setDirectSuccess(null);
    setTogglingMode(true);
    try {
      await onToggleAllowLinkInvites(nextAllowLink);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در تغییر روش اشتراک‌گذاری.');
    } finally {
      setTogglingMode(false);
    }
  };

  const handleGenerateLink = async () => {
    setError(null);
    setDirectSuccess(null);
    setCreating(true);
    try {
      const created = await onCreateInvite(selectedRole, inviteAsAttendee);
      setLatestInvite(created);
      await handleCopyText(created.id, buildInviteUrl(created.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ساخت لینک اشتراک‌گذاری.');
    } finally {
      setCreating(false);
    }
  };

  const handleDirectEmailInvite = async () => {
    setError(null);
    setDirectSuccess(null);
    const normEmail = normalizeEmail(directEmail);
    if (!normEmail || !isValidEmailFormat(normEmail)) {
      setError('لطفاً یک آدرس ایمیل معتبر وارد کنید.');
      return;
    }
    if (normEmail === normalizedSecretaryEmail) {
      setError('این ایمیل متعلق به دبیر فعلی جلسه است.');
      return;
    }
    setInvitingByEmail(true);
    try {
      const result = await onInviteByEmail({
        email: normEmail,
        name: directName.trim(),
        role: selectedRole,
        isAttendee: inviteAsAttendee,
        sendEmail: sendEmailWithInvite,
      });
      setDirectEmail('');
      setDirectName('');
      if (minutesId) {
        setLastDirectUrl(buildDirectMinutesUrl(minutesId, inviteAsAttendee));
      }
      setDirectSuccess(
        result.emailNotice ||
          (result.emailSent
            ? `عضو با ایمیل ${normEmail} اضافه شد و ایمیل دعوت ارسال گردید.`
            : `عضو با ایمیل ${normEmail} با دسترسی «${getRoleLabel(selectedRole)}» اضافه شد.`)
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در دعوت عضو با ایمیل.');
    } finally {
      setInvitingByEmail(false);
    }
  };

  const handleRevoke = async (token: string) => {
    setError(null);
    setRevokingId(token);
    try {
      await onRevokeInvite(token);
      if (latestInvite?.id === token) {
        setLatestInvite(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در لغو لینک دعوت.');
    } finally {
      setRevokingId(null);
    }
  };

  const handleRoleChange = async (email: string, nextRole: InviteRole) => {
    setError(null);
    setUpdatingRoleEmail(email);
    try {
      await onUpdateMemberRole(email, nextRole);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در تغییر سطح دسترسی عضو.');
    } finally {
      setUpdatingRoleEmail(null);
    }
  };

  const handleTransferSecretaryClick = async (email: string) => {
    if (!onTransferSecretary) return;
    setError(null);
    setTransferringEmail(email);
    try {
      await onTransferSecretary(email);
      setConfirmTransferEmail(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در انتقال نقش دبیر جلسه.');
    } finally {
      setTransferringEmail(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="اشتراک‌گذاری صورت‌جلسه"
      className="no-print fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4 font-vazirmatn"
      dir="rtl"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Modal Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Link2 className="w-4 h-4 text-blue-700 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 truncate">
                اشتراک‌گذاری و دعوت اعضا
              </h2>
              <p className="text-[11px] text-slate-500 truncate">
                {toPersianDigits(minutesTitle || 'صورت‌جلسه جدید')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن پنجره"
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {!isAuthenticated ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-center space-y-3">
              <p className="text-xs text-slate-700 leading-relaxed">
                برای اشتراک‌گذاری صورت‌جلسه و دعوت اعضا با لینک یا ایمیل، ابتدا با حساب گوگل خود وارد شوید.
              </p>
              <button
                type="button"
                onClick={onSignIn}
                className="inline-flex items-center justify-center rounded-md bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 transition-colors"
              >
                ورود با حساب گوگل
              </button>
            </div>
          ) : !isSecretary ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 flex items-start gap-2.5 text-xs text-amber-900 leading-relaxed">
              <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                فقط <strong>دبیر فعلی جلسه</strong> می‌تواند روش اشتراک‌گذاری را تعیین کند، لینک یا دعوت‌نامه ایمیلی بفرستد و دسترسی اعضا را مدیریت کند.
              </div>
            </div>
          ) : isClosed ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 flex items-start gap-2.5 text-xs text-slate-700 leading-relaxed">
              <ShieldAlert className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />
              <div>
                این صورت‌جلسه بسته و قفل شده است؛ امکان دعوت عضو جدید یا تغییر دسترسی‌ها وجود ندارد.
              </div>
            </div>
          ) : (
            <>
              {isUnsavedDraft && (
                <div className="rounded-md border border-blue-200 bg-blue-50/80 px-3 py-2 text-[11px] text-blue-900 leading-relaxed">
                  با اولین دعوت یا ساخت لینک، این صورت‌جلسه به‌طور خودکار در فضای ابری ذخیره می‌شود.
                </div>
              )}

              {/* Sharing Mode Selector: Link vs Direct Email Only */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-900">
                  روش دعوت به این صورت‌جلسه:
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={togglingMode}
                    onClick={() => void handleSwitchMode(true)}
                    className={`rounded-lg border p-2.5 text-right transition-colors flex items-start gap-2 ${
                      allowLinkInvites
                        ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <Link2
                      className={`w-4 h-4 mt-0.5 shrink-0 ${
                        allowLinkInvites ? 'text-blue-700' : 'text-slate-400'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900">
                        دعوت از طریق لینک
                      </div>
                      <p className="text-[10.5px] text-slate-600 mt-0.5 leading-snug">
                        تولید لینک دعوت قابل اشتراک‌گذاری
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={togglingMode}
                    onClick={() => void handleSwitchMode(false)}
                    className={`rounded-lg border p-2.5 text-right transition-colors flex items-start gap-2 ${
                      !allowLinkInvites
                        ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <Mail
                      className={`w-4 h-4 mt-0.5 shrink-0 ${
                        !allowLinkInvites ? 'text-blue-700' : 'text-slate-400'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900">
                        فقط از طریق ایمیل مستقیم
                      </div>
                      <p className="text-[10.5px] text-slate-600 mt-0.5 leading-snug">
                        دعوت اختصاصی با ایمیل (لینک‌ها غیرفعال)
                      </p>
                    </div>
                  </button>
                </div>
              </div>

              {/* 3-Tier Access Level Selection (Shared across Link & Direct Email modes) */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-900">
                  سطح دسترسی دعوت‌شده:
                </label>
                <div className="grid grid-cols-1 gap-2">
                  {ROLE_OPTIONS.map((opt) => {
                    const isSelected = selectedRole === opt.value;
                    const IconComp = opt.Icon;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setSelectedRole(opt.value)}
                        className={`w-full text-right rounded-lg border px-3 py-2.5 transition-colors flex items-start gap-2.5 ${
                          isSelected
                            ? 'border-blue-600 bg-blue-50/60 ring-1 ring-blue-600'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div
                          className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                            isSelected
                              ? 'border-blue-700 bg-blue-700'
                              : 'border-slate-300 bg-white'
                          }`}
                        >
                          {isSelected && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                        </div>
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                            <IconComp className={`w-3.5 h-3.5 ${opt.iconClass}`} />
                            <span>{opt.label}</span>
                          </div>
                          <p className="text-[10.5px] text-slate-600 leading-relaxed">
                            {opt.description}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Optional Attendee Toggle Checkbox */}
              <label
                className={`flex items-start gap-2.5 rounded-lg border p-3 cursor-pointer select-none transition-colors ${
                  inviteAsAttendee
                    ? 'border-emerald-400 bg-emerald-50/70'
                    : 'border-slate-200 bg-slate-50/70 hover:border-slate-300'
                }`}
              >
                <input
                  type="checkbox"
                  checked={inviteAsAttendee}
                  onChange={(e) => setInviteAsAttendee(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <div className="space-y-0.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                    <UserCheck className="w-3.5 h-3.5 text-emerald-700" />
                    <span>حضار جلسه (افزودن به‌عنوان حاضر در جلسه)</span>
                  </div>
                  <p className="text-[10.5px] text-slate-600 leading-relaxed">
                    {inviteAsAttendee
                      ? allowLinkInvites
                        ? 'با فعال بودن این تیک، هنگام باز کردن لینک از کاربر تایید گرفته می‌شود که ورود به منزله پذیرش حضور در جلسه است. اگر رد کند، فقط با سطح دسترسی بالا وارد می‌شود.'
                        : 'فرد در فهرست حضار ثبت می‌شود و برای تایید حضورش ایمیل تایید ارسال می‌گردد.'
                      : 'اگر غیرفعال باشد، فرد فقط با سطح دسترسی انتخاب‌شده عضو می‌شود و دبیر می‌تواند بعداً او را به ردیف حضار متصل کند.'}
                  </p>
                </div>
              </label>

              {error && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                  {error}
                </div>
              )}

              {directSuccess && (
                <div className="rounded-md border border-emerald-300 bg-emerald-50/80 px-3 py-2 space-y-1.5 text-xs text-emerald-900">
                  <div>{directSuccess}</div>
                  {lastDirectUrl && (
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span dir="ltr" className="text-[10.5px] font-mono text-slate-700 truncate">
                        {lastDirectUrl}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyText('direct-url', lastDirectUrl)}
                        className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2 py-0.5 text-[10.5px] font-semibold text-white hover:bg-emerald-800 shrink-0"
                      >
                        {copiedId === 'direct-url' ? (
                          <>
                            <Check className="w-3 h-3" />
                            کپی شد
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            کپی آدرس ورود
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Action Block based on chosen mode */}
              {allowLinkInvites ? (
                <div className="space-y-3">
                  <button
                    type="button"
                    disabled={creating}
                    onClick={() => void handleGenerateLink()}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors"
                  >
                    {creating ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        در حال ساخت لینک...
                      </>
                    ) : (
                      <>
                        <Link2 className="w-4 h-4" />
                        ساخت لینک دعوت ({getRoleLabel(selectedRole)}
                        {inviteAsAttendee ? ' + حضار جلسه' : ''})
                      </>
                    )}
                  </button>

                  {latestInvite && (
                    <div className="rounded-lg border border-emerald-300 bg-emerald-50/70 p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2 text-xs font-bold text-emerald-900">
                        <span>
                          لینک «{getRoleLabel(latestInvite.role)}»
                          {latestInvite.isAttendee ? ' (حضار جلسه)' : ''} آماده است
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyText(latestInvite.id, buildInviteUrl(latestInvite.id))
                          }
                          className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800 transition-colors"
                        >
                          {copiedId === latestInvite.id ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              کپی شد
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              کپی لینک
                            </>
                          )}
                        </button>
                      </div>
                      <div
                        dir="ltr"
                        className="rounded border border-emerald-200 bg-white px-2.5 py-1.5 text-[11px] font-mono text-slate-700 break-all select-all"
                      >
                        {buildInviteUrl(latestInvite.id)}
                      </div>
                    </div>
                  )}

                  {activeInvites.length > 0 && (
                    <div className="border-t border-slate-200 pt-3 space-y-2">
                      <h3 className="text-xs font-bold text-slate-800">
                        لینک‌های فعال این صورت‌جلسه ({toPersianDigits(activeInvites.length)})
                      </h3>
                      <div className="space-y-1.5 max-h-40 overflow-y-auto">
                        {activeInvites.map((inv) => {
                          const isCopied = copiedId === inv.id;
                          const isRevoking = revokingId === inv.id;
                          return (
                            <div
                              key={inv.id}
                              className="rounded-md border border-slate-200 bg-slate-50/70 px-3 py-2 flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-900">
                                  {inv.role === 'editor' ? (
                                    <Pencil className="w-3 h-3 text-emerald-700 shrink-0" />
                                  ) : inv.role === 'commenter' ? (
                                    <MessageSquarePlus className="w-3 h-3 text-sky-700 shrink-0" />
                                  ) : (
                                    <Eye className="w-3 h-3 text-slate-600 shrink-0" />
                                  )}
                                  <span>{getRoleLabel(inv.role)}</span>
                                  {inv.isAttendee && (
                                    <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                                      حضار جلسه
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] text-slate-500 tabular-nums">
                                  ایجاد شده: {inv.createdAtLabel || 'هم‌اکنون'}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleCopyText(inv.id, buildInviteUrl(inv.id))
                                  }
                                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                                >
                                  {isCopied ? (
                                    <>
                                      <Check className="w-3 h-3 text-emerald-700" />
                                      کپی شد
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3 h-3" />
                                      کپی
                                    </>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  disabled={isRevoking}
                                  onClick={() => void handleRevoke(inv.id)}
                                  title="لغو و حذف لینک"
                                  className="inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                                >
                                  {isRevoking ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Trash2 className="w-3 h-3" />
                                  )}
                                  لغو
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
                  <div className="text-xs font-bold text-slate-900">
                    دعوت مستقیم با ایمیل
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="email"
                      dir="ltr"
                      value={directEmail}
                      onChange={(e) => setDirectEmail(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleDirectEmailInvite();
                        }
                      }}
                      placeholder="member@gmail.com"
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-left focus:border-blue-600 focus:outline-none"
                    />
                    <input
                      type="text"
                      value={directName}
                      onChange={(e) => handlePersianDigitInput(e, setDirectName)}
                      placeholder="نام فرد (اختیاری)"
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={sendEmailWithInvite}
                      onChange={(e) => setSendEmailWithInvite(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>
                      ارسال ایمیل دعوت‌نامه از طریق Gmail
                      {!hasGmailToken ? ' (در صورت نیاز پنجره اجازه جیمیل باز می‌شود)' : ''}
                    </span>
                  </label>
                  <button
                    type="button"
                    disabled={invitingByEmail || !directEmail.trim()}
                    onClick={() => void handleDirectEmailInvite()}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors"
                  >
                    {invitingByEmail ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        در حال ثبت دعوت...
                      </>
                    ) : (
                      <>
                        <Send className="w-3.5 h-3.5" />
                        افزودن و دعوت با ایمیل ({getRoleLabel(selectedRole)}
                        {inviteAsAttendee ? ' + حضار جلسه' : ''})
                      </>
                    )}
                  </button>
                </div>
              )}

              {/* Joined Members & 3-Tier Role Management + Transfer Secretary */}
              {!isUnsavedDraft && otherJoinedMembers.length > 0 && (
                <div className="border-t border-slate-200 pt-3.5 space-y-2">
                  <div className="space-y-0.5">
                    <h3 className="text-xs font-bold text-slate-800">
                      اعضای دارای دسترسی و مدیریت نقش‌ها ({toPersianDigits(otherJoinedMembers.length)} نفر)
                    </h3>
                    <p className="text-[10.5px] text-slate-500">
                      می‌توانید سطح دسترسی هر عضو را تغییر دهید یا نقش دبیر جلسه را منتقل کنید.
                    </p>
                  </div>
                  <div className="divide-y divide-slate-100 rounded-md border border-slate-200 bg-white max-h-60 overflow-y-auto">
                    {otherJoinedMembers.map((member) => {
                      const currentMemberRole: InviteRole = normalizedEditorSet.has(member.email)
                        ? 'editor'
                        : normalizedCommenterSet.has(member.email)
                          ? 'commenter'
                          : 'viewer';
                      const linkedAtt = findLinkedAttendeeForEmail(attendees, member.email);
                      const isConfirming = confirmTransferEmail === member.email;
                      const isTransferring = transferringEmail === member.email;
                      const isUpdatingRole = updatingRoleEmail === member.email;
                      return (
                        <div key={member.email} className="px-3 py-2 space-y-2 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-medium text-slate-900 truncate">
                                  {toPersianDigits(member.name)}
                                </span>
                                {linkedAtt && (
                                  <span
                                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold shrink-0 ${
                                      linkedAtt.attendanceConfirmed === false
                                        ? 'bg-amber-100 text-amber-800'
                                        : 'bg-emerald-100 text-emerald-800'
                                    }`}
                                  >
                                    {linkedAtt.attendanceConfirmed === false
                                      ? 'حضار (در انتظار تایید)'
                                      : 'حضار تاییدشده'}
                                  </span>
                                )}
                              </div>
                              <div
                                dir="ltr"
                                className="text-[10px] text-slate-500 text-right truncate"
                              >
                                {member.email}
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <select
                                aria-label={`سطح دسترسی ${member.email}`}
                                disabled={isUpdatingRole || transferringEmail !== null}
                                value={currentMemberRole}
                                onChange={(e) =>
                                  void handleRoleChange(member.email, e.target.value as InviteRole)
                                }
                                className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 focus:border-blue-600 focus:outline-none disabled:opacity-50"
                              >
                                <option value="viewer">مشاهده‌گر</option>
                                <option value="commenter">امکان ثبت نظر</option>
                                <option value="editor">امکان ویرایش</option>
                              </select>

                              {onTransferSecretary && !isConfirming && (
                                <button
                                  type="button"
                                  disabled={transferringEmail !== null || isUpdatingRole}
                                  onClick={() => {
                                    setError(null);
                                    setConfirmTransferEmail(member.email);
                                  }}
                                  className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50/70 px-2 py-1 text-[11px] font-medium text-blue-800 hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap"
                                >
                                  <ArrowLeftRight className="w-3 h-3" />
                                  انتقال دبیر
                                </button>
                              )}
                            </div>
                          </div>

                          {isConfirming && (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-blue-200 bg-blue-50/70 px-2.5 py-1.5">
                              <span className="text-[11px] text-blue-950 leading-relaxed">
                                نقش دبیر جلسه به «{toPersianDigits(member.name)}» منتقل شود؟ پس از انتقال، بستن صورت‌جلسه و مدیریت دسترسی‌ها در اختیار ایشان قرار می‌گیرد.
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={isTransferring}
                                  onClick={() => void handleTransferSecretaryClick(member.email)}
                                  className="inline-flex items-center gap-1 rounded bg-blue-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                                >
                                  {isTransferring && <Loader2 className="w-3 h-3 animate-spin" />}
                                  تایید انتقال
                                </button>
                                <button
                                  type="button"
                                  disabled={isTransferring}
                                  onClick={() => setConfirmTransferEmail(null)}
                                  className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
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
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
