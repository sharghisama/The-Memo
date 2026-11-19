import React, { useEffect, useRef, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  PERSIAN_MONTH_NAMES,
  PERSIAN_WEEKDAY_SHORT,
  buildJalaliMonthGrid,
  formatJalaliDisplay,
  formatJalaliKey,
  getCurrentJalaliToday,
  parseActionDeadlineToJalali,
} from '../utils/jalali';
import { toPersianDigits } from '../utils/persianNumbers';

interface JalaliDatePickerProps {
  value: string;
  onSelect: (formattedPersianDate: string) => void;
  disabled?: boolean;
}

export const JalaliDatePicker: React.FC<JalaliDatePickerProps> = ({
  value,
  onSelect,
  disabled = false,
}) => {
  const today = getCurrentJalaliToday();
  const parsedCurrent = parseActionDeadlineToJalali(value, today);

  const [isOpen, setIsOpen] = useState(false);
  const [viewYear, setViewYear] = useState<number>(parsedCurrent?.jy ?? today.jy);
  const [viewMonth, setViewMonth] = useState<number>(parsedCurrent?.jm ?? today.jm);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const target = parseActionDeadlineToJalali(value, today) ?? today;
    setViewYear(target.jy);
    setViewMonth(target.jm);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [isOpen]);

  const handlePrevMonth = () => {
    if (viewMonth === 1) {
      setViewYear((y) => y - 1);
      setViewMonth(12);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 12) {
      setViewYear((y) => y + 1);
      setViewMonth(1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const cells = buildJalaliMonthGrid(viewYear, viewMonth);
  const todayKey = formatJalaliKey(today.jy, today.jm, today.jd);
  const selectedKey = parsedCurrent?.key ?? null;

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        disabled={disabled}
        title="انتخاب تاریخ شمسی از تقویم"
        aria-label="انتخاب تاریخ از تقویم شمسی"
        onClick={() => setIsOpen((prev) => !prev)}
        className={`inline-flex items-center justify-center rounded-md border px-2 py-1.5 text-xs transition-colors ${
          isOpen
            ? 'border-blue-600 bg-blue-50 text-blue-700'
            : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
        } disabled:opacity-50`}
      >
        <Calendar className="w-3.5 h-3.5" />
      </button>

      {isOpen && (
        <div
          dir="rtl"
          className="absolute left-0 top-full mt-1.5 z-50 w-64 rounded-lg border border-slate-200 bg-white p-3 shadow-lg space-y-2.5"
        >
          <div className="flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={handlePrevMonth}
              aria-label="ماه قبل"
              className="p-1 rounded hover:bg-slate-100 text-slate-600"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <div className="text-xs font-bold text-slate-900 tabular-nums">
              {PERSIAN_MONTH_NAMES[viewMonth - 1]} {toPersianDigits(viewYear)}
            </div>
            <button
              type="button"
              onClick={handleNextMonth}
              aria-label="ماه بعد"
              className="p-1 rounded hover:bg-slate-100 text-slate-600"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center">
            {PERSIAN_WEEKDAY_SHORT.map((label) => (
              <div key={label} className="text-[10px] font-semibold text-slate-400 py-0.5">
                {label}
              </div>
            ))}
            {cells.map((cell, idx) => {
              if (!cell.day || !cell.jalaliDate || !cell.key) {
                return <div key={`empty-${idx}`} className="h-7" />;
              }
              const isToday = cell.key === todayKey;
              const isSelected = cell.key === selectedKey;
              return (
                <button
                  key={cell.key}
                  type="button"
                  onClick={() => {
                    onSelect(
                      formatJalaliDisplay(
                        cell.jalaliDate!.jy,
                        cell.jalaliDate!.jm,
                        cell.jalaliDate!.jd
                      )
                    );
                    setIsOpen(false);
                  }}
                  className={`h-7 rounded text-[11px] font-medium tabular-nums transition-colors ${
                    isSelected
                      ? 'bg-blue-700 text-white font-bold'
                      : isToday
                        ? 'border border-blue-400 bg-blue-50 text-blue-800 font-bold'
                        : cell.weekdayIndex === 6
                          ? 'text-red-600 hover:bg-red-50'
                          : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {toPersianDigits(cell.day)}
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between pt-1 border-t border-slate-100 text-[11px]">
            <button
              type="button"
              onClick={() => {
                onSelect(formatJalaliDisplay(today.jy, today.jm, today.jd));
                setIsOpen(false);
              }}
              className="font-semibold text-blue-700 hover:text-blue-900"
            >
              امروز ({formatJalaliDisplay(today.jy, today.jm, today.jd)})
            </button>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="text-slate-500 hover:text-slate-800"
            >
              بستن
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
