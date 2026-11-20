import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Download, FileText, Loader2, Printer } from 'lucide-react';

interface ExportPrintMenuProps {
  isExportingPdf: boolean;
  isExportingWord: boolean;
  onExportPdf: () => Promise<void>;
  onExportWord: () => Promise<void>;
  onPrint: () => void;
}

export const ExportPrintMenu: React.FC<ExportPrintMenuProps> = ({
  isExportingPdf,
  isExportingWord,
  onExportPdf,
  onExportWord,
  onPrint,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const isBusy = isExportingPdf || isExportingWord;

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const handlePdfClick = async () => {
    try {
      await onExportPdf();
    } finally {
      setOpen(false);
    }
  };

  const handleWordClick = async () => {
    try {
      await onExportWord();
    } finally {
      setOpen(false);
    }
  };

  const handlePrintClick = () => {
    setOpen(false);
    onPrint();
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
      >
        {isBusy ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : (
          <Printer className="w-3.5 h-3.5" />
        )}
        <span>
          {isExportingPdf
            ? 'در حال تولید PDF...'
            : isExportingWord
              ? 'در حال آماده‌سازی Word...'
              : 'چاپ/دانلود'}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="گزینه‌های چاپ و دانلود"
          className="absolute left-0 top-full mt-1.5 z-40 w-48 rounded-lg border border-slate-200 bg-white shadow-lg p-1.5 space-y-1 font-vazirmatn"
          dir="rtl"
        >
          <button
            type="button"
            role="menuitem"
            disabled={isBusy}
            onClick={() => void handlePdfClick()}
            className="w-full flex items-center gap-2 rounded-md px-2.5 py-2 text-xs font-medium text-slate-800 hover:bg-blue-50 hover:text-blue-800 disabled:opacity-50 transition-colors text-right"
          >
            {isExportingPdf ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-700 shrink-0" />
            ) : (
              <Download className="w-3.5 h-3.5 text-blue-700 shrink-0" />
            )}
            <span>{isExportingPdf ? 'در حال تولید PDF...' : 'دانلود PDF'}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            disabled={isBusy}
            onClick={() => void handleWordClick()}
            className="w-full flex items-center gap-2 rounded-md px-2.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 transition-colors text-right"
          >
            {isExportingWord ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-700 shrink-0" />
            ) : (
              <FileText className="w-3.5 h-3.5 text-slate-700 shrink-0" />
            )}
            <span>{isExportingWord ? 'در حال آماده‌سازی...' : 'دانلود Word'}</span>
          </button>

          <div className="border-t border-slate-100 my-0.5" />

          <button
            type="button"
            role="menuitem"
            disabled={isBusy}
            onClick={handlePrintClick}
            className="w-full flex items-center gap-2 rounded-md px-2.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 transition-colors text-right"
          >
            <Printer className="w-3.5 h-3.5 text-slate-600 shrink-0" />
            <span>چاپ سند</span>
          </button>
        </div>
      )}
    </div>
  );
};
