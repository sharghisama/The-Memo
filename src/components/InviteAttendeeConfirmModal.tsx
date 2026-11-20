import React from 'react';
import { UserCheck, ShieldCheck, Eye, MessageSquarePlus, Pencil, X, Loader2 } from 'lucide-react';
import type { InviteRole } from '../types/minutes';
import type { InvitePreviewInfo } from '../firebase/FirebaseProvider';
import { toPersianDigits } from '../utils/persianNumbers';

interface InviteAttendeeConfirmModalProps {
  inviteInfo: InvitePreviewInfo | null;
  busy: boolean;
  onConfirm: (acceptAsAttendee: boolean) => void;
  onCancel: () => void;
}

const ROLE_META: Record<
  InviteRole,
  { label: string; description: string; badgeClass: string; Icon: React.FC<{ className?: string }> }
> = {
  viewer: {
    label: 'مشاهده‌گر',
    description: 'مشاهده متن کامل صورت‌جلسه و پیوست‌ها',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
    Icon: Eye,
  },
  commenter: {
    label: 'امکان ثبت نظر',
    description: 'مشاهده صورت‌جلسه و ثبت نظر روی بخش‌ها',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
    Icon: MessageSquarePlus,
  },
  editor: {
    label: 'امکان ویرایش',
    description: 'مشاهده، ثبت نظر و ویرایش فیلدهای صورت‌جلسه',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    Icon: Pencil,
  },
};

export const InviteAttendeeConfirmModal: React.FC<InviteAttendeeConfirmModalProps> = ({
  inviteInfo,
  busy,
  onConfirm,
  onCancel,
}) => {
  if (!inviteInfo) return null;

  const meta = ROLE_META[inviteInfo.role];
  const RoleIcon = meta.Icon;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]"
      dir="rtl"
    >
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 bg-emerald-50/60 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-sm">
              <UserCheck className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">تایید حضور در جلسه</h2>
              <p className="text-[11px] text-slate-600">
                دعوت از طرف {toPersianDigits(inviteInfo.createdByName || 'دبیر جلسه')}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white hover:text-slate-700 disabled:opacity-50"
            title="بستن"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5">
            <div className="text-[11px] text-slate-500">صورت‌جلسه:</div>
            <div className="mt-0.5 text-sm font-bold text-slate-900">
              {toPersianDigits(inviteInfo.minutesTitle || 'صورت‌جلسه')}
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold ${meta.badgeClass}`}
              >
                <RoleIcon className="h-3.5 w-3.5" />
                سطح دسترسی: {meta.label}
              </span>
              <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-800">
                <UserCheck className="h-3.5 w-3.5" />
                شامل نقش حضار جلسه
              </span>
            </div>
          </div>

          <div className="rounded-xl border border-amber-200 bg-amber-50/75 p-3.5 text-xs leading-relaxed text-amber-950">
            <div className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div className="space-y-1.5">
                <p className="font-bold">
                  ورود شما به این لینک به منزله پذیرش حضور در جلسه است.
                </p>
                <p className="text-[11px] text-amber-900">
                  در صورت پذیرش، نام و ایمیل شما به فهرست حضار جلسه اضافه می‌شود و می‌توانید نام و سمت خود را ویرایش کرده و صورت‌جلسه را تایید و امضا کنید. تا پیش از بسته شدن صورت‌جلسه، هر زمان بخواهید می‌توانید از نقش حضار خارج شوید.
                </p>
                <p className="text-[11px] text-amber-800">
                  اگر گزینه «خیر» را بزنید، فقط با دسترسی <strong>{meta.label}</strong> ({meta.description}) وارد می‌شوید و به‌عنوان حضار ثبت نخواهید شد.
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => onConfirm(true)}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-60"
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <UserCheck className="h-4 w-4" />
              )}
              <span>بله، پذیرش حضور و ورود به صورت‌جلسه</span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => onConfirm(false)}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
            >
              <RoleIcon className="h-3.5 w-3.5 text-slate-500" />
              <span>خیر، فقط با دسترسی «{meta.label}» وارد شو</span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={onCancel}
              className="w-full rounded-xl px-4 py-2 text-[11px] font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-60"
            >
              انصراف
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
