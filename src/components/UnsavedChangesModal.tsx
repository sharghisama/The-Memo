import React, { useEffect } from 'react';
import { AlertTriangle, Loader2, Save, X } from 'lucide-react';

interface UnsavedChangesModalProps {
  isOpen: boolean;
  sectionLabel: string;
  customMessage?: string;
  isSaving: boolean;
  onSaveAndContinue: () => void;
  onDiscardAndContinue: () => void;
  onCancel: () => void;
}

export const UnsavedChangesModal: React.FC<UnsavedChangesModalProps> = ({
  isOpen,
  sectionLabel,
  customMessage,
  isSaving,
  onSaveAndContinue,
  onDiscardAndContinue,
  onCancel,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSaving, onCancel]);

  if (!isOpen) return null;

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="unsaved-changes-modal-title"
      onClick={() => {
        if (!isSaving) onCancel();
      }}
    >
      <div
        dir="rtl"
        className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 bg-slate-50">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-amber-700 shrink-0">
              <AlertTriangle className="w-4 h-4" />
            </div>
            <h2
              id="unsaved-changes-modal-title"
              className="text-sm font-bold text-slate-900"
            >
              ذخیره تغییرات
            </h2>
          </div>
          <button
            type="button"
            disabled={isSaving}
            onClick={onCancel}
            aria-label="بستن"
            className="rounded-md p-1 text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 disabled:opacity-50 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-2">
          <p className="text-xs sm:text-sm text-slate-800 leading-relaxed font-medium">
            {customMessage ||
              `تغییراتی در بخش «${sectionLabel}» انجام داده‌اید که هنوز ذخیره نشده‌اند. آیا می‌خواهید تغییرات را ذخیره کنید؟`}
          </p>
          <p className="text-[11px] text-slate-500 leading-relaxed">
            با انتخاب «ذخیره و ادامه»، آخرین تغییرات شما در حساب کاربری ذخیره می‌شود و با انتخاب «خروج بدون ذخیره»، تغییرات ذخیره‌نشده لغو شده و به آخرین حالت ذخیره‌شده بازمی‌گردد.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50/70 px-5 py-3">
          <button
            type="button"
            disabled={isSaving}
            onClick={onCancel}
            className="rounded-lg px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200/70 disabled:opacity-50 transition-colors"
          >
            انصراف
          </button>
          <button
            type="button"
            disabled={isSaving}
            onClick={onDiscardAndContinue}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition-colors"
          >
            خروج بدون ذخیره
          </button>
          <button
            type="button"
            disabled={isSaving}
            onClick={onSaveAndContinue}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 transition-colors shadow-xs"
          >
            {isSaving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Save className="w-3.5 h-3.5" />
            )}
            {isSaving ? 'در حال ذخیره...' : 'ذخیره و ادامه'}
          </button>
        </div>
      </div>
    </div>
  );
};
