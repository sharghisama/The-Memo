import React, { useRef } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  ImagePlus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type {
  DocumentFontFamily,
  HeaderStyle,
  LayoutPresetId,
  LineSpacingPreset,
  LogoPosition,
  MarginPreset,
  PageBorderStyle,
  PageSize,
  TemplateConfig,
} from '../types/minutes';
import {
  ACCENT_SWATCHES,
  DEFAULT_TEMPLATE_CONFIG,
  LAYOUT_PRESETS,
  SAMPLE_LOGO_SVG_DATA_URL,
} from '../data/presets';
import {
  handlePersianDigitInput,
  normalizeTemplateDigits,
  toPersianDigits,
} from '../utils/persianNumbers';

interface DesignStudioPanelProps {
  config: TemplateConfig;
  onChange: (next: TemplateConfig) => void;
}

export const DesignStudioPanel: React.FC<DesignStudioPanelProps> = ({ config, onChange }) => {
  const logoInputRef = useRef<HTMLInputElement>(null);

  const update = <K extends keyof TemplateConfig>(key: K, value: TemplateConfig[K]) => {
    onChange({ ...config, [key]: value });
  };

  const applyPreset = (presetId: LayoutPresetId) => {
    const preset = LAYOUT_PRESETS[presetId];
    onChange({
      ...config,
      ...preset.patch,
    });
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      const rawDataUrl = reader.result;
      if (rawDataUrl.length <= 240000 || file.type === 'image/svg+xml') {
        update('logoDataUrl', rawDataUrl);
        return;
      }
      const img = new Image();
      img.onload = () => {
        const maxDim = 420;
        const scale = Math.min(1, maxDim / Math.max(img.width || maxDim, img.height || maxDim));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          update('logoDataUrl', rawDataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const compressed = canvas.toDataURL('image/png');
        update(
          'logoDataUrl',
          compressed.length <= 320000 ? compressed : canvas.toDataURL('image/jpeg', 0.85)
        );
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const moveSection = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= config.sections.length) return;
    const next = [...config.sections];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    update('sections', next);
  };

  const toggleSection = (index: number) => {
    const next = [...config.sections];
    next[index] = { ...next[index], visible: !next[index].visible };
    update('sections', next);
  };

  return (
    <div className="space-y-6 pb-8">
      {/* Layout Presets */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">قالب‌های آماده چیدمان</h3>
          <button
            type="button"
            onClick={() => onChange(normalizeTemplateDigits(DEFAULT_TEMPLATE_CONFIG))}
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-950"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            بازنشانی پیش‌فرض
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          {(Object.keys(LAYOUT_PRESETS) as LayoutPresetId[]).map((id) => {
            const preset = LAYOUT_PRESETS[id];
            const active = config.presetId === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => applyPreset(id)}
                className={`text-right rounded-lg border p-3 transition-colors ${
                  active
                    ? 'border-blue-700 bg-blue-50/70'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="text-xs font-bold text-slate-900">{preset.name}</div>
                <div className="text-[11px] text-slate-500 mt-1 leading-relaxed">
                  {preset.description}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Logo & Header */}
      <section className="space-y-4 border-t border-slate-200 pt-5">
        <h3 className="text-sm font-bold text-slate-900">سربرگ و لوگو</h3>

        <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              {config.logoDataUrl ? (
                <img
                  src={config.logoDataUrl}
                  alt="پیش‌نمایش لوگو"
                  className="h-12 w-12 object-contain rounded border border-slate-200 bg-white p-1"
                />
              ) : (
                <div className="h-12 w-12 rounded border border-dashed border-slate-300 bg-white flex items-center justify-center text-[10px] text-slate-400">
                  بدون لوگو
                </div>
              )}
              <div className="space-y-1">
                <div className="text-xs font-semibold text-slate-800">لوگوی سازمان / شرکت</div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => logoInputRef.current?.click()}
                    className="inline-flex items-center gap-1 rounded bg-white border border-slate-300 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <ImagePlus className="w-3.5 h-3.5" />
                    انتخاب تصویر
                  </button>
                  <button
                    type="button"
                    onClick={() => update('logoDataUrl', SAMPLE_LOGO_SVG_DATA_URL)}
                    className="text-[11px] font-medium text-blue-700 hover:text-blue-900 whitespace-nowrap"
                  >
                    لوگوی نمونه
                  </button>
                  {config.logoDataUrl && (
                    <button
                      type="button"
                      onClick={() => update('logoDataUrl', null)}
                      aria-label="حذف لوگو"
                      className="text-slate-400 hover:text-red-600 p-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  className="hidden"
                  onChange={handleLogoUpload}
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-1">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                جایگاه لوگو
              </label>
              <div className="grid grid-cols-3 gap-1 p-0.5 rounded-md bg-slate-200/70">
                {(
                  [
                    ['right', 'راست'],
                    ['center', 'وسط'],
                    ['left', 'چپ'],
                  ] as [LogoPosition, string][]
                ).map(([pos, label]) => (
                  <button
                    key={pos}
                    type="button"
                    onClick={() => update('logoPosition', pos)}
                    className={`py-1 rounded text-[11px] font-medium transition-colors ${
                      config.logoPosition === pos
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-[11px] font-medium text-slate-600 mb-1">
                <span>اندازه لوگو</span>
                <span className="tabular-nums text-slate-800">
                  {toPersianDigits(config.logoSize)} پیکسل
                </span>
              </div>
              <input
                type="range"
                min={38}
                max={105}
                value={config.logoSize}
                onChange={(e) => update('logoSize', Number(e.target.value))}
                className="w-full accent-blue-700"
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              نام سازمان یا شرکت
            </label>
            <input
              type="text"
              value={config.organizationName}
              onChange={(e) =>
                handlePersianDigitInput(e, (val) => update('organizationName', val))
              }
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              نام واحد / دپارتمان
            </label>
            <input
              type="text"
              value={config.departmentName}
              onChange={(e) =>
                handlePersianDigitInput(e, (val) => update('departmentName', val))
              }
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              عبارت بالای سربرگ
            </label>
            <input
              type="text"
              value={config.topPhrase}
              placeholder="مثلاً: به نام خدا (یا خالی)"
              onChange={(e) => handlePersianDigitInput(e, (val) => update('topPhrase', val))}
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">سبک سربرگ</label>
            <select
              value={config.headerStyle}
              onChange={(e) => update('headerStyle', e.target.value as HeaderStyle)}
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
            >
              <option value="two-column">دوستونه اداری با خط جداکننده</option>
              <option value="accent-bar">نوار رنگی سازمانی</option>
              <option value="centered">وسط‌چین متقارن</option>
              <option value="minimal-line">مینیمال با خط ظریف</option>
            </select>
          </div>
        </div>

        <div>
          <span className="block text-xs font-medium text-slate-700 mb-1.5">
            فیلدهای نمایش‌داده‌شده در سربرگ و شناسنامه
          </span>
          <div className="flex flex-wrap gap-3 text-xs text-slate-700">
            {(
              [
                ['number', 'شماره'],
                ['date', 'تاریخ'],
                ['time', 'ساعت'],
                ['location', 'مکان'],
                ['attachment', 'پیوست'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.showMetaFields[key]}
                  onChange={(e) =>
                    update('showMetaFields', {
                      ...config.showMetaFields,
                      [key]: e.target.checked,
                    })
                  }
                  className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </div>
      </section>

      {/* Page, Typography & Colors */}
      <section className="space-y-4 border-t border-slate-200 pt-5">
        <h3 className="text-sm font-bold text-slate-900">صفحه‌آرایی، رنگ و فونت</h3>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1.5">
            رنگ سازمانی (سربرگ، تیترها و جداول)
          </label>
          <div className="flex flex-wrap items-center gap-2">
            {ACCENT_SWATCHES.map((sw) => {
              const selected = config.accentColor.toLowerCase() === sw.hex.toLowerCase();
              return (
                <button
                  key={sw.hex}
                  type="button"
                  title={sw.name}
                  onClick={() => update('accentColor', sw.hex)}
                  className={`h-7 w-7 rounded-md border transition-transform ${
                    selected ? 'ring-2 ring-offset-1 ring-slate-900 scale-105' : 'border-slate-300'
                  }`}
                  style={{ backgroundColor: sw.hex }}
                />
              );
            })}
            <label className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 cursor-pointer">
              <input
                type="color"
                value={config.accentColor}
                onChange={(e) => update('accentColor', e.target.value)}
                className="h-4 w-4 cursor-pointer border-0 bg-transparent p-0"
              />
              <span>دلخواه</span>
            </label>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">قطع کاغذ</label>
            <select
              value={config.pageSize}
              onChange={(e) => update('pageSize', e.target.value as PageSize)}
              className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
            >
              <option value="A4">A۴</option>
              <option value="A5">A۵</option>
              <option value="Letter">Letter</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">حاشیه صفحه</label>
            <select
              value={config.margins}
              onChange={(e) => update('margins', e.target.value as MarginPreset)}
              className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
            >
              <option value="narrow">باریک</option>
              <option value="normal">استاندارد</option>
              <option value="wide">وسیع</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">کادر صفحه</label>
            <select
              value={config.pageBorder}
              onChange={(e) => update('pageBorder', e.target.value as PageBorderStyle)}
              className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
            >
              <option value="none">بدون کادر</option>
              <option value="single">تک‌خط ساده</option>
              <option value="double">دوخطه رسمی</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">فونت سند</label>
            <select
              value={config.fontFamily}
              onChange={(e) => update('fontFamily', e.target.value as DocumentFontFamily)}
              className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
            >
              <option value="vazirmatn">وزیرمتن (مدرن)</option>
              <option value="naskh">نسخ / B Nazanin</option>
              <option value="tahoma">تاهوما (اداری)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">اندازه قلم</label>
            <select
              value={config.fontSizePt}
              onChange={(e) => update('fontSizePt', Number(e.target.value))}
              className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs tabular-nums focus:border-blue-600 focus:outline-none"
            >
              <option value={10}>۱۰ پوینت</option>
              <option value={11}>۱۱ پوینت</option>
              <option value={12}>۱۲ پوینت</option>
              <option value={13}>۱۳ پوینت</option>
              <option value={14}>۱۴ پوینت</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">فاصله خطوط</label>
            <select
              value={config.lineSpacing}
              onChange={(e) => update('lineSpacing', e.target.value as LineSpacingPreset)}
              className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
            >
              <option value="compact">فشرده</option>
              <option value="normal">متعادل</option>
              <option value="relaxed">باز</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            ستون‌های جدول امضا
          </label>
          <div className="grid grid-cols-3 gap-1 p-0.5 rounded-md bg-slate-200/70">
            {([2, 3, 4] as const).map((cols) => (
              <button
                key={cols}
                type="button"
                onClick={() => update('signatureColumns', cols)}
                className={`py-1 rounded text-xs font-medium tabular-nums transition-colors ${
                  config.signatureColumns === cols
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600'
                }`}
              >
                {toPersianDigits(cols)} ستون
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <label className="block text-xs font-medium text-slate-700">متن پاورقی (Footer)</label>
          <input
            type="text"
            value={config.footerText}
            onChange={(e) => handlePersianDigitInput(e, (val) => update('footerText', val))}
            placeholder="مثلاً: نشانی، شماره تماس یا عبارت محرمانگی..."
            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
          />
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={config.showPageNumber}
              onChange={(e) => update('showPageNumber', e.target.checked)}
              className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
            />
            <span>نمایش شماره صفحه در پاورقی فایل Word</span>
          </label>
        </div>
      </section>

      {/* Section Ordering & Visibility */}
      <section className="space-y-3 border-t border-slate-200 pt-5">
        <h3 className="text-sm font-bold text-slate-900">ترتیب و نمایش بخش‌های صورت‌جلسه</h3>
        <div className="space-y-1.5">
          {config.sections.map((section, idx) => (
            <div
              key={section.id}
              className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-3 py-2"
            >
              <span
                className={`text-xs font-medium ${
                  section.visible ? 'text-slate-800' : 'text-slate-400 line-through'
                }`}
              >
                {section.label}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => moveSection(idx, -1)}
                  aria-label="انتقال به بالا"
                  className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={idx === config.sections.length - 1}
                  onClick={() => moveSection(idx, 1)}
                  aria-label="انتقال به پایین"
                  className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => toggleSection(idx)}
                  aria-label={section.visible ? 'مخفی کردن بخش' : 'نمایش بخش'}
                  className={`p-1 transition-colors ${
                    section.visible ? 'text-blue-700 hover:text-blue-900' : 'text-slate-400 hover:text-slate-700'
                  }`}
                >
                  {section.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
