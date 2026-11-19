import React, { useEffect, useState } from 'react';
import {
  Download,
  Info,
  Loader2,
  Printer,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { MeetingMinutesData, TemplateConfig } from '../types/minutes';
import { toPersianDigits } from '../utils/persianNumbers';
import {
  DocumentPreview,
  type DocumentCollaborationContext,
} from './DocumentPreview';

interface PrintPreviewModalProps {
  isOpen: boolean;
  sandboxBlocked: boolean;
  data: MeetingMinutesData;
  config: TemplateConfig;
  collaboration?: DocumentCollaborationContext;
  isExportingPdf: boolean;
  onChangeConfig: (next: TemplateConfig) => void;
  onTryNativePrint: () => void;
  onExportPdf: () => Promise<void>;
  onClose: () => void;
}

export const PrintPreviewModal: React.FC<PrintPreviewModalProps> = ({
  isOpen,
  sandboxBlocked,
  data,
  config,
  collaboration,
  isExportingPdf,
  onChangeConfig,
  onTryNativePrint,
  onExportPdf,
  onClose,
}) => {
  const [modalZoom, setModalZoom] = useState<number>(0.78);
  const [retryFeedback, setRetryFeedback] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setRetryFeedback(false);
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleRetryPrintClick = () => {
    setRetryFeedback(false);
    let fired = false;
    const onBefore = () => {
      fired = true;
    };
    window.addEventListener('beforeprint', onBefore, { once: true });
    onTryNativePrint();
    window.setTimeout(() => {
      window.removeEventListener('beforeprint', onBefore);
      if (!fired) {
        setRetryFeedback(true);
      }
    }, 180);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="پنجره پیش‌نمایش و چاپ سند"
      className="no-print fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-2 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-6xl h-[92vh] rounded-xl border border-slate-200 bg-white shadow-2xl flex flex-col overflow-hidden">
        {/* Top Modal Header */}
        <div className="px-4 sm:px-5 py-3 bg-white border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-lg bg-blue-50 border border-blue-200 text-blue-700 flex items-center justify-center shrink-0">
              <Printer className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 truncate">
                پیش‌نمایش و چاپ صورت‌جلسه
              </h2>
              <p className="text-[11px] text-slate-500 truncate">
                {toPersianDigits(data.title || 'صورت‌جلسه بدون عنوان')}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden sm:flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5">
              <button
                type="button"
                aria-label="کوچک‌نمایی پیش‌نمایش چاپ"
                onClick={() =>
                  setModalZoom((z) => Math.max(0.5, Number((z - 0.1).toFixed(2))))
                }
                className="p-1 text-slate-600 hover:text-slate-900"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="text-xs font-medium text-slate-700 w-10 text-center tabular-nums">
                {toPersianDigits(Math.round(modalZoom * 100))}٪
              </span>
              <button
                type="button"
                aria-label="بزرگ‌نمایی پیش‌نمایش چاپ"
                onClick={() =>
                  setModalZoom((z) => Math.min(1.15, Number((z + 0.1).toFixed(2))))
                }
                className="p-1 text-slate-600 hover:text-slate-900"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="بستن پنجره چاپ"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors"
            >
              <X className="w-4 h-4" />
              بستن
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
          {/* Print Settings Sidebar */}
          <aside className="w-full md:w-80 border-b md:border-b-0 md:border-l border-slate-200 bg-slate-50 p-4 sm:p-5 flex flex-col justify-between gap-4 overflow-y-auto shrink-0">
            <div className="space-y-4">
              {/* Page Size */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  قطع کاغذ
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['A4', 'A5', 'Letter'] as const).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => onChangeConfig({ ...config, pageSize: sz })}
                      className={`rounded-md border px-2 py-1.5 text-xs font-semibold transition-colors ${
                        config.pageSize === sz
                          ? 'border-blue-600 bg-blue-50 text-blue-800'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {toPersianDigits(sz)}
                    </button>
                  ))}
                </div>
              </div>

              {/* Margins */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  حاشیه صفحه
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ['narrow', 'باریک'],
                      ['normal', 'استاندارد'],
                      ['wide', 'عریض'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => onChangeConfig({ ...config, margins: key })}
                      className={`rounded-md border px-2 py-1.5 text-xs font-semibold transition-colors ${
                        config.margins === key
                          ? 'border-blue-600 bg-blue-50 text-blue-800'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Page Border */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  کادر دور صفحه
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ['none', 'بدون کادر'],
                      ['single', 'تک‌خطه'],
                      ['double', 'دوخطه'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => onChangeConfig({ ...config, pageBorder: key })}
                      className={`rounded-md border px-2 py-1.5 text-xs font-semibold transition-colors ${
                        config.pageBorder === key
                          ? 'border-blue-600 bg-blue-50 text-blue-800'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Sandbox Notice */}
              {(sandboxBlocked || retryFeedback) && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-1.5 text-[11px] leading-relaxed text-amber-950">
                  <div className="flex items-center gap-1.5 font-bold text-amber-900">
                    <Info className="w-3.5 h-3.5 shrink-0" />
                    <span>محدودیت پیش‌نمایش مرورگر</span>
                  </div>
                  <p>
                    در محیط پیش‌نمایش جاسازی‌شده، مرورگر به صورت خودکار دستور چاپ مستقیم را مسدود می‌کند.
                    برای چاپ دقیق با کادر و شماره صفحه می‌توانید:
                  </p>
                  <ul className="list-disc pr-4 space-y-1">
                    <li>
                      روی دکمه <strong>«دانلود PDF آماده چاپ»</strong> کلیک کرده و فایل را چاپ کنید.
                    </li>
                    <li>
                      یا کلید ترکیبی <kbd className="rounded border border-amber-300 bg-white px-1 py-0.5 font-mono text-[10px]" dir="ltr">Ctrl + P</kbd> (در مک <kbd className="rounded border border-amber-300 bg-white px-1 py-0.5 font-mono text-[10px]" dir="ltr">⌘ + P</kbd>) را فشار دهید.
                    </li>
                  </ul>
                </div>
              )}
            </div>

            {/* Print Action Buttons */}
            <div className="space-y-2 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={handleRetryPrintClick}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-blue-800 transition-colors"
              >
                <Printer className="w-4 h-4" />
                ارسال به چاپگر (چاپ مستقیم)
              </button>

              <button
                type="button"
                disabled={isExportingPdf}
                onClick={() => void onExportPdf()}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-60 transition-colors"
              >
                {isExportingPdf ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    در حال آماده‌سازی PDF...
                  </>
                ) : (
                  <>
                    <Download className="w-4 h-4" />
                    دانلود PDF آماده چاپ
                  </>
                )}
              </button>
            </div>
          </aside>

          {/* Document Preview Canvas inside Modal */}
          <div className="flex-1 min-h-0 min-w-0 bg-slate-200/75 overflow-auto p-5 sm:p-8">
            <div className="w-fit mx-auto">
              <DocumentPreview
                data={data}
                config={config}
                zoom={modalZoom}
                collaboration={collaboration}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
