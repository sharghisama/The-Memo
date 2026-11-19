import React, { useState } from 'react';
import { BookmarkPlus, Check, Trash2, ArrowUp, ArrowDown, Eye, EyeOff, ImagePlus, RotateCcw } from 'lucide-react';
import type {
  DocumentFontFamily,
  HeaderStyle,
  LayoutPresetId,
  LineSpacingPreset,
  LogoPosition,
  MarginPreset,
  PageBorderStyle,
  PageSize,
  MeetingMinutesData,
  SavedTemplateProfile,
  TemplateConfig,
} from '../types/minutes';
import {
  ACCENT_SWATCHES,
  DEFAULT_TEMPLATE_CONFIG,
  LAYOUT_PRESETS,
  SAMPLE_LOGO_SVG_DATA_URL,
} from '../data/presets';
import { DocumentPreview, type DocumentCollaborationContext } from './DocumentPreview';
import { handlePersianDigitInput, normalizeTemplateDigits, toPersianDigits } from '../utils/persianNumbers';

interface SavedTemplatesPanelProps {
  currentConfig: TemplateConfig;
  onChange: (next: TemplateConfig) => void;
  profiles: SavedTemplateProfile[];
  isCloudSynced?: boolean;
  onSaveProfile: (name: string) => void;
  onApplyProfile: (config: TemplateConfig) => void;
  onDeleteProfile: (id: string) => void;
}

export const SavedTemplatesPanel: React.FC<SavedTemplatesPanelProps> = ({
  currentConfig,
  onChange,
  profiles,
  isCloudSynced = false,
  onSaveProfile,
  onApplyProfile,
  onDeleteProfile,
}) => {
  const [templateName, setTemplateName] = useState('');
  const [appliedId, setAppliedId] = useState<string | null>(null);
  const logoInputRef = React.useRef<HTMLInputElement>(null);

  const update = <K extends keyof TemplateConfig>(key: K, value: TemplateConfig[K]) => {
    onChange({ ...currentConfig, [key]: value });
  };

  const applyPreset = (presetId: LayoutPresetId) => {
    const preset = LAYOUT_PRESETS[presetId];
    onChange({
      ...currentConfig,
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
    if (target < 0 || target >= currentConfig.sections.length) return;
    const next = [...currentConfig.sections];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    update('sections', next);
  };

  const toggleSection = (index: number) => {
    const next = [...currentConfig.sections];
    next[index] = { ...next[index], visible: !next[index].visible };
    update('sections', next);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = templateName.trim();
    if (!trimmed) return;
    onSaveProfile(trimmed);
    setTemplateName('');
  };

  const handleApply = (profile: SavedTemplateProfile) => {
    onApplyProfile(profile.config);
    setAppliedId(profile.id);
    setTimeout(() => setAppliedId(null), 1600);
  };

  return (
    <div className="flex-1 min-h-0 min-w-0 w-full lg:h-full overflow-y-auto bg-slate-100/70 p-4 sm:p-6 lg:p-8 font-vazirmatn">
      <div className="max-w-5xl mx-auto space-y-6 pb-10">
        {/* Saved Profiles Section */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 shadow-sm">
          <h3 className="text-sm font-bold text-slate-900">ذخیره چیدمان و سربرگ فعلی</h3>
          <p className="text-xs text-slate-600 leading-relaxed">
            {isCloudSynced
              ? 'با ذخیره این تنظیمات، لوگو، سربرگ، رنگ سازمانی، قلم و ترتیب بخش‌های فعلی در حساب کاربری شما ذخیره می‌شود تا در جلسات بعدی روی هر دستگاهی با یک کلیک اعمال شود.'
              : 'با ذخیره این تنظیمات، لوگو، سربرگ، رنگ سازمانی، قلم و ترتیب بخش‌های فعلی در مرورگر شما نگه داشته می‌شود. با ورود به حساب گوگل، قالب‌ها در فضای ابری ذخیره خواهند شد.'}
          </p>

          <form onSubmit={handleSave} className="flex items-center gap-2 pt-1">
            <input
              type="text"
              value={templateName}
              onChange={(e) => handlePersianDigitInput(e, setTemplateName)}
              placeholder="نام قالب (مثلاً: سربرگ رسمی هیئت‌مدیره)"
              className="flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!templateName.trim()}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <BookmarkPlus className="w-4 h-4" />
              ذخیره قالب
            </button>
          </form>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 shadow-sm">
          <h3 className="text-sm font-bold text-slate-900">قالب‌های ذخیره‌شده شما</h3>

          {profiles.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 p-6 text-center space-y-1.5">
              <div className="text-xs font-semibold text-slate-700">
                هنوز قالبی ذخیره نکرده‌اید
              </div>
              <div className="text-[11px] text-slate-500">
                از بخش تنظیمات زیر ظاهر دلخواه خود را بسازید و سپس از کادر روبرو ذخیره کنید.
              </div>
            </div>
          ) : (
            <div className="space-y-2.5 max-h-56 overflow-y-auto">
              {profiles.map((profile) => {
                const isApplied = appliedId === profile.id;
                return (
                  <div
                    key={profile.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/50 p-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="h-7 w-2 rounded-sm shrink-0"
                        style={{ backgroundColor: profile.config.accentColor }}
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">
                          {toPersianDigits(profile.name)}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate tabular-nums">
                          {toPersianDigits(profile.config.organizationName) || 'سازمان'} ·{' '}
                          {toPersianDigits(profile.createdAt)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleApply(profile)}
                        className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                          isApplied
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                            : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                        }`}
                      >
                        {isApplied && <Check className="w-3 h-3" />}
                        {isApplied ? 'اعمال شد' : 'اعمال قالب'}
                      </button>
                      <button
                        type="button"
                        aria-label="حذف قالب"
                        onClick={() => onDeleteProfile(profile.id)}
                        className="p-1 text-slate-400 hover:text-red-600 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Design & Header Customization Settings */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-6 shadow-sm">
        <h2 className="text-base font-bold text-slate-900 border-b border-slate-100 pb-3">
          تنظیمات سربرگ، چیدمان و ظاهر سند
        </h2>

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

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {(Object.keys(LAYOUT_PRESETS) as LayoutPresetId[]).map((id) => {
              const preset = LAYOUT_PRESETS[id];
              const active = currentConfig.presetId === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => applyPreset(id)}
                  className={`text-right rounded-lg border p-3 transition-colors ${
                    active
                      ? 'border-blue-700 bg-blue-50/70 shadow-sm'
                      : 'border-slate-200 bg-slate-50/40 hover:border-slate-300'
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

          <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                {currentConfig.logoDataUrl ? (
                  <img
                    src={currentConfig.logoDataUrl}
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
                    {currentConfig.logoDataUrl && (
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

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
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
                        currentConfig.logoPosition === pos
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
                    {toPersianDigits(currentConfig.logoSize)} پیکسل
                  </span>
                </div>
                <input
                  type="range"
                  min={38}
                  max={105}
                  value={currentConfig.logoSize}
                  onChange={(e) => update('logoSize', Number(e.target.value))}
                  className="w-full accent-blue-700"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                نام سازمان یا شرکت
              </label>
              <input
                type="text"
                value={currentConfig.organizationName}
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
                value={currentConfig.departmentName}
                onChange={(e) =>
                  handlePersianDigitInput(e, (val) => update('departmentName', val))
                }
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                عبارت بالای سربرگ
              </label>
              <input
                type="text"
                value={currentConfig.topPhrase}
                placeholder="مثلاً: به نام خدا (یا خالی)"
                onChange={(e) => handlePersianDigitInput(e, (val) => update('topPhrase', val))}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">سبک سربرگ</label>
              <select
                value={currentConfig.headerStyle}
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
            <div className="flex flex-wrap gap-4 text-xs text-slate-700">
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
                    checked={currentConfig.showMetaFields[key]}
                    onChange={(e) =>
                      update('showMetaFields', {
                        ...currentConfig.showMetaFields,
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
                const selected = currentConfig.accentColor.toLowerCase() === sw.hex.toLowerCase();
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
                  value={currentConfig.accentColor}
                  onChange={(e) => update('accentColor', e.target.value)}
                  className="h-4 w-4 cursor-pointer border-0 bg-transparent p-0"
                />
                <span>دلخواه</span>
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">قطع کاغذ</label>
              <select
                value={currentConfig.pageSize}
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
                value={currentConfig.margins}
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
                value={currentConfig.pageBorder}
                onChange={(e) => update('pageBorder', e.target.value as PageBorderStyle)}
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
              >
                <option value="none">بدون کادر</option>
                <option value="single">تک‌خط ساده</option>
                <option value="double">دوخطه رسمی</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">فونت سند</label>
              <select
                value={currentConfig.fontFamily}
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
                value={currentConfig.fontSizePt}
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
                value={currentConfig.lineSpacing}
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
            <div className="grid grid-cols-3 gap-1 p-0.5 rounded-md bg-slate-200/70 max-w-xs">
              {([2, 3, 4] as const).map((cols) => (
                <button
                  key={cols}
                  type="button"
                  onClick={() => update('signatureColumns', cols)}
                  className={`py-1 rounded text-xs font-medium tabular-nums transition-colors ${
                    currentConfig.signatureColumns === cols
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
              value={currentConfig.footerText}
              onChange={(e) => handlePersianDigitInput(e, (val) => update('footerText', val))}
              placeholder="مثلاً: نشانی، شماره تماس یا عبارت محرمانگی..."
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
            />
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={currentConfig.showPageNumber}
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
            {currentConfig.sections.map((section, idx) => (
              <div
                key={section.id}
                className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50/50 px-3 py-2"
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
                    disabled={idx === currentConfig.sections.length - 1}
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
      </div>
    </div>
  );
};
