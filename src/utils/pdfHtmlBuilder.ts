import type {
  MeetingMinutesData,
  MinutesApproval,
  TemplateConfig,
} from '../types/minutes';

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

export function toPersianDigitsPdf(input: unknown): string {
  if (input === null || input === undefined) return '';
  return String(input)
    .replace(/[0-9]/g, (d) => PERSIAN_DIGITS[Number(d)])
    .replace(/[٠-٩]/g, (d) => PERSIAN_DIGITS[d.charCodeAt(0) - 0x0660])
    .replace(/[۰-۹]{2,4}-[۰-۹]{1,2}-[۰-۹]{1,4}/g, (m) => `\u200E${m}\u200E`);
}

function normalizeEmail(email: string | undefined): string {
  return (email || '').trim().toLowerCase();
}

function escapeHtml(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeCssContent(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ');
}

function ensureMetadataBeforeAttendees<T extends { id: string }>(sections: T[]): T[] {
  const list = [...sections];
  const metaIdx = list.findIndex((s) => s.id === 'metadata');
  const attIdx = list.findIndex((s) => s.id === 'attendees');
  if (metaIdx !== -1 && attIdx !== -1 && attIdx < metaIdx) {
    const [attItem] = list.splice(attIdx, 1);
    const newMetaIdx = list.findIndex((s) => s.id === 'metadata');
    list.splice(newMetaIdx + 1, 0, attItem);
  }
  return list;
}

export function sanitizeAccentColor(color: unknown): string {
  if (typeof color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(color.trim())) {
    return color.trim();
  }
  return '#1E3A8A';
}

export function sanitizeLogoDataUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (
    /^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml)(;[a-zA-Z0-9\-=]+)*,/i.test(
      trimmed
    ) &&
    !/[<>"']/.test(trimmed)
  ) {
    return trimmed;
  }
  return null;
}

export const PDF_MARGIN_MM_MAP = {
  narrow: 14,
  normal: 18,
  wide: 24,
} as const;

export const PDF_LINE_HEIGHT_MAP = {
  compact: 1.5,
  normal: 1.8,
  relaxed: 2.1,
} as const;

export const PDF_PAGE_DIMENSIONS_MM = {
  A4: { width: 210, height: 297 },
  A5: { width: 148, height: 210 },
  Letter: { width: 215.9, height: 279.4 },
} as const;

export interface BuildPdfHtmlOptions {
  embeddedFontCss?: string;
  extraHeadHtml?: string;
  forClientCanvas?: boolean;
  resolvedLogo?: {
    dataUrl: string;
    widthPx: number;
    heightPx: number;
  } | null;
}

function renderMultilineParagraphs(rawText: string): string {
  const lines = toPersianDigitsPdf(rawText).split(/\r?\n/);
  return lines
    .map((line) => {
      const trimmedEnd = line.replace(/\s+$/, '');
      if (!trimmedEnd.trim()) {
        return '<div class="summary-gap" aria-hidden="true"></div>';
      }
      return `<p class="summary-line">${escapeHtml(trimmedEnd)}</p>`;
    })
    .join('');
}

export function buildPdfDocumentHtml(
  data: MeetingMinutesData,
  config: TemplateConfig,
  approvals?: MinutesApproval[],
  options?: BuildPdfHtmlOptions
): string {
  const accentColor = sanitizeAccentColor(config.accentColor);
  const logoDataUrl =
    options?.resolvedLogo?.dataUrl ?? sanitizeLogoDataUrl(config.logoDataUrl);
  const pageSize = config.pageSize in PDF_PAGE_DIMENSIONS_MM ? config.pageSize : 'A4';
  const marginKey = config.margins in PDF_MARGIN_MM_MAP ? config.margins : 'normal';
  const lineKey = config.lineSpacing in PDF_LINE_HEIGHT_MAP ? config.lineSpacing : 'normal';

  const baseMarginMm = PDF_MARGIN_MM_MAP[marginKey];
  const hasBorder = config.pageBorder === 'single' || config.pageBorder === 'double';
  const useTableFrame = !options?.forClientCanvas;
  const outerMarginMm = hasBorder ? Math.max(10, baseMarginMm - 4) : baseMarginMm;
  const bottomOuterMarginMm = hasBorder
    ? Math.max(20, outerMarginMm + 6)
    : Math.max(22, baseMarginMm + 5);
  const lineHeight = PDF_LINE_HEIGHT_MAP[lineKey];
  const fontSizePt =
    typeof config.fontSizePt === 'number' && config.fontSizePt >= 8 && config.fontSizePt <= 18
      ? config.fontSizePt
      : 10.5;
  const baseFontPx = Math.round(fontSizePt * 1.333);
  const contentFontPx = Math.max(10, Number((baseFontPx - 1.5).toFixed(1)));
  const tableFontPx = Math.max(9.5, Number((baseFontPx - 2).toFixed(1)));
  const metaFontPx = baseFontPx - 1;
  const attendeesFontPx = Math.max(9.5, Number((baseFontPx - 2.5).toFixed(1)));
  const logoSizePx =
    typeof config.logoSize === 'number' && config.logoSize >= 24 && config.logoSize <= 140
      ? config.logoSize
      : 54;

  const isCentered = config.headerStyle === 'centered' || config.logoPosition === 'center';
  const isAccentBar = config.headerStyle === 'accent-bar';

  const explicitLogoSizeStyle = options?.resolvedLogo
    ? `width:${options.resolvedLogo.widthPx}px;height:${options.resolvedLogo.heightPx}px;`
    : `height:${logoSizePx}px;width:auto;max-width:${isCentered ? 240 : 165}px;`;

  const fontStack =
    config.fontFamily === 'naskh'
      ? "'Noto Naskh Arabic', 'Vazirmatn', 'Noto Sans Arabic', serif"
      : config.fontFamily === 'tahoma'
        ? "Tahoma, 'Noto Sans Arabic', 'Vazirmatn', sans-serif"
        : "'Vazirmatn', 'Noto Sans Arabic', system-ui, sans-serif";

  const metaItems: string[] = [];
  if (config.showMetaFields?.number && data.documentNumber) {
    metaItems.push(toPersianDigitsPdf(`شماره: ${data.documentNumber}`));
  }
  if (config.showMetaFields?.date && data.date) {
    metaItems.push(toPersianDigitsPdf(`تاریخ: ${data.date}`));
  }
  if (config.showMetaFields?.time && (data.startTime || data.endTime)) {
    metaItems.push(
      toPersianDigitsPdf(`ساعت: ${[data.startTime, data.endTime].filter(Boolean).join(' تا ')}`)
    );
  }
  if (config.showMetaFields?.attachment && data.attachment) {
    metaItems.push(toPersianDigitsPdf(`پیوست: ${data.attachment}`));
  }

  const topPhrase = (config.topPhrase || '').trim();
  const orgName = (config.organizationName || '').trim();
  const deptName = (config.departmentName || '').trim();

  const renderLogoElement = (centered: boolean) => {
    if (!logoDataUrl) return '';
    const wrapperClass = centered
      ? 'logo-center-wrap'
      : `logo-side-wrap ${isAccentBar ? 'logo-on-accent' : ''}`;
    return `<div class="${wrapperClass}"><img src="${logoDataUrl}" alt="لوگو" class="logo-img" style="${explicitLogoSizeStyle}" /></div>`;
  };

  const headerHtml = `
    <header class="doc-header">
      ${
        topPhrase
          ? `<div class="top-phrase" style="font-size:${baseFontPx - 1}px">${escapeHtml(
              toPersianDigitsPdf(topPhrase)
            )}</div>`
          : ''
      }
      ${
        isCentered
          ? `
        <div class="header-centered" style="border-bottom: 2px solid ${accentColor};">
          ${renderLogoElement(true)}
          ${
            orgName
              ? `<div class="org-title" style="color:${accentColor};font-size:${baseFontPx + 5}px;">${escapeHtml(
                  toPersianDigitsPdf(orgName)
                )}</div>`
              : ''
          }
          ${
            deptName
              ? `<div class="dept-title" style="font-size:${baseFontPx}px;">${escapeHtml(
                  toPersianDigitsPdf(deptName)
                )}</div>`
              : ''
          }
          ${
            metaItems.length > 0
              ? `<div class="meta-centered" style="font-size:${baseFontPx - 2}px;">${metaItems
                  .map((item, idx) =>
                    idx > 0
                      ? `<span class="meta-sep">|</span><span>${escapeHtml(item)}</span>`
                      : `<span>${escapeHtml(item)}</span>`
                  )
                  .join('')}</div>`
              : ''
          }
        </div>
      `
          : `
        <div class="header-row ${isAccentBar ? 'header-accent-bar' : 'header-standard'}" style="${
          isAccentBar
            ? `background-color:${accentColor};color:#ffffff;`
            : `border-bottom:2px solid ${accentColor};`
        }">
          <div class="header-brand">
            ${config.logoPosition === 'right' ? renderLogoElement(false) : ''}
            <div class="header-titles">
              ${
                orgName
                  ? `<div class="org-title" style="color:${
                      isAccentBar ? '#ffffff' : accentColor
                    };font-size:${baseFontPx + 4}px;">${escapeHtml(toPersianDigitsPdf(orgName))}</div>`
                  : ''
              }
              ${
                deptName
                  ? `<div class="dept-title" style="color:${
                      isAccentBar ? '#e2e8f0' : '#475569'
                    };font-size:${baseFontPx - 1}px;">${escapeHtml(toPersianDigitsPdf(deptName))}</div>`
                  : ''
              }
            </div>
          </div>
          <div class="header-meta-wrap">
            ${
              metaItems.length > 0
                ? `<div class="header-meta" style="color:${
                    isAccentBar ? '#f8fafc' : '#334155'
                  };font-size:${baseFontPx - 2}px;">${metaItems
                    .map((item) => `<div>${escapeHtml(item)}</div>`)
                    .join('')}</div>`
                : ''
            }
            ${config.logoPosition === 'left' ? renderLogoElement(false) : ''}
          </div>
        </div>
      `
      }
    </header>
  `;

  const renderSectionHeading = (title: string) =>
    `<h2 class="section-heading" style="color:${accentColor};border-top:1.5px solid ${accentColor};padding-top:8px;font-size:${
      baseFontPx + 1
    }px;">${escapeHtml(title)}</h2>`;

  const infoPairs: Array<[string, string]> = [];
  if (config.showMetaFields?.date && data.date) infoPairs.push(['تاریخ برگزاری', data.date]);
  if (config.showMetaFields?.time && (data.startTime || data.endTime)) {
    infoPairs.push(['ساعت جلسه', [data.startTime, data.endTime].filter(Boolean).join(' الی ')]);
  }
  if (config.showMetaFields?.location && data.location) {
    infoPairs.push(['محل برگزاری', data.location]);
  }
  if (data.chairperson && data.chairperson.trim()) {
    infoPairs.push(['رئیس جلسه', data.chairperson.trim()]);
  }
  if (data.secretary) infoPairs.push(['دبیر جلسه', data.secretary]);
  if (config.showMetaFields?.number && data.documentNumber) {
    infoPairs.push(['شماره صورت‌جلسه', data.documentNumber]);
  }

  const approvalList = Array.isArray(approvals) ? approvals : [];
  const hasApprovalsData = approvalList.length > 0;

  const findApprovalForSignatory = (sig: { name: string; email?: string }) => {
    if (!hasApprovalsData) return undefined;
    const sigEmail = normalizeEmail(sig.email);
    const sigNameNorm = toPersianDigitsPdf(sig.name || '')
      .replace(/\s+/g, ' ')
      .trim();
    return approvalList.find((a) => {
      if (sigEmail && normalizeEmail(a.email) === sigEmail) return true;
      const appNameNorm = toPersianDigitsPdf(a.name || '')
        .replace(/\s+/g, ' ')
        .trim();
      return Boolean(sigNameNorm && appNameNorm && appNameNorm === sigNameNorm);
    });
  };

  const orderedSections = ensureMetadataBeforeAttendees(config.sections || []);
  const sectionsHtml = orderedSections
    .map((section) => {
      if (!section.visible) return '';

      if (section.id === 'attendees' && (data.attendees || []).length > 0) {
        const presentNames = data.attendees
          .filter((a) => a.status === 'present' || (!a.status && a.present !== false))
          .map((a) => toPersianDigitsPdf(a.name || a.email || '').trim())
          .filter(Boolean);
        const lateNames = data.attendees
          .filter((a) => a.status === 'late')
          .map((a) => toPersianDigitsPdf(a.name || a.email || '').trim())
          .filter(Boolean);
        const absentNames = data.attendees
          .filter((a) => a.status === 'absent' || (!a.status && a.present === false))
          .map((a) => toPersianDigitsPdf(a.name || a.email || '').trim())
          .filter(Boolean);

        if (presentNames.length === 0 && lateNames.length === 0 && absentNames.length === 0) {
          return '';
        }

        return `
          <section class="sec-attendees-top avoid-break" data-pdf-section="attendees">
            <div class="inline-attendees" style="font-size:${attendeesFontPx}px;line-height:1.55;">
              ${
                presentNames.length > 0
                  ? `<div class="inline-row"><span class="inline-label" style="color:#0f172a;">حاضرین:</span><span>${escapeHtml(
                      presentNames.join('، ')
                    )}</span></div>`
                  : ''
              }
              ${
                lateNames.length > 0
                  ? `<div class="inline-row" style="border-top:${
                      presentNames.length > 0 ? '1px solid #e2e8f0' : 'none'
                    };"><span class="inline-label" style="color:#b45309;">با تأخیر:</span><span>${escapeHtml(
                      lateNames.join('، ')
                    )}</span></div>`
                  : ''
              }
              ${
                absentNames.length > 0
                  ? `<div class="inline-row" style="border-top:${
                      presentNames.length > 0 || lateNames.length > 0 ? '1px solid #e2e8f0' : 'none'
                    };"><span class="inline-label" style="color:#991b1b;">غایبین:</span><span>${escapeHtml(
                      absentNames.join('، ')
                    )}</span></div>`
                  : ''
              }
            </div>
          </section>
        `;
      }

      if (section.id === 'metadata' && infoPairs.length > 0) {
        const lastRowStart = infoPairs.length - (infoPairs.length % 2 === 0 ? 2 : 1);
        return `
          <section class="sec-block avoid-break" data-pdf-section="metadata">
            <div class="meta-grid" style="font-size:${baseFontPx - 1}px;">
              ${infoPairs
                .map(([label, value], i) => {
                  const leftBorder = i % 2 === 0 ? 'border-left:1px solid #e2e8f0;' : '';
                  const bottomBorder = i < lastRowStart ? 'border-bottom:1px solid #e2e8f0;' : '';
                  return `<div class="meta-cell" style="${leftBorder}${bottomBorder}"><span class="meta-label">${escapeHtml(
                    label
                  )}: </span><span>${escapeHtml(toPersianDigitsPdf(value))}</span></div>`;
                })
                .join('')}
            </div>
          </section>
        `;
      }

      if (section.id === 'agenda' && (data.agendaItems || []).length > 0) {
        return `
          <section class="sec-block" data-pdf-section="agenda">
            ${renderSectionHeading('دستور جلسه')}
            <ol class="num-list">
              ${data.agendaItems
                .map(
                  (item, idx) => `
                <li class="num-item">
                  <span class="num-prefix" style="color:${accentColor};">${escapeHtml(
                    toPersianDigitsPdf(idx + 1)
                  )}.</span>
                  <span>${escapeHtml(toPersianDigitsPdf(item.text))}</span>
                </li>
              `
                )
                .join('')}
            </ol>
          </section>
        `;
      }

      if (section.id === 'summary' && (data.summary || '').trim()) {
        return `
          <section class="sec-block" data-pdf-section="summary">
            ${renderSectionHeading('شرح مذاکرات و گزارش مباحث')}
            <div class="summary-text">${renderMultilineParagraphs(data.summary)}</div>
          </section>
        `;
      }

      if (section.id === 'resolutions' && (data.resolutions || []).length > 0) {
        return `
          <section class="sec-block" data-pdf-section="resolutions">
            ${renderSectionHeading('مصوبات')}
            <ol class="num-list">
              ${data.resolutions
                .map(
                  (item, idx) => `
                <li class="num-item">
                  <span class="num-prefix" style="color:${accentColor};">${escapeHtml(
                    toPersianDigitsPdf(idx + 1)
                  )}.</span>
                  <span>${escapeHtml(toPersianDigitsPdf(item.text))}</span>
                </li>
              `
                )
                .join('')}
            </ol>
          </section>
        `;
      }

      if (section.id === 'decisions' && (data.decisions || []).length > 0) {
        return `
          <section class="sec-block" data-pdf-section="decisions">
            ${renderSectionHeading('پیگیری اقدامات')}
            <table class="doc-table" style="font-size:${tableFontPx}px;">
              <thead>
                <tr style="background-color:${accentColor};color:#ffffff;">
                  <th style="width:42px;text-align:center;">ردیف</th>
                  <th style="text-align:right;">شرح اقدام اجرایی</th>
                  <th style="width:110px;text-align:center;">مسئول پیگیری</th>
                  <th style="width:94px;text-align:center;">مهلت انجام</th>
                  <th style="width:94px;text-align:center;">وضعیت</th>
                </tr>
              </thead>
              <tbody>
                ${data.decisions
                  .map(
                    (dec, idx) => `
                  <tr class="${idx % 2 === 1 ? 'row-alt' : ''}">
                    <td style="text-align:center;font-weight:600;">${escapeHtml(
                      toPersianDigitsPdf(idx + 1)
                    )}</td>
                    <td style="color:#0f172a;">${escapeHtml(toPersianDigitsPdf(dec.title))}</td>
                    <td style="text-align:center;color:#334155;">${
                      escapeHtml(toPersianDigitsPdf(dec.owner)) || '—'
                    }</td>
                    <td style="text-align:center;color:#334155;">${
                      escapeHtml(toPersianDigitsPdf(dec.deadline)) || '—'
                    }</td>
                    <td style="text-align:center;font-weight:normal;color:#334155;">${escapeHtml(
                      toPersianDigitsPdf(dec.status)
                    )}</td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </section>
        `;
      }

      if (section.id === 'nextMeeting' && (data.nextMeeting || '').trim()) {
        return `
          <section class="sec-block avoid-break" data-pdf-section="nextMeeting">
            ${renderSectionHeading('جلسه بعدی و توضیحات تکمیلی')}
            <div class="summary-text">${renderMultilineParagraphs(data.nextMeeting)}</div>
          </section>
        `;
      }

      if (section.id === 'signatories') {
        const attList = data.attendees || [];
        const isAttPresent = (a: { status?: string; present?: boolean }) =>
          a.status !== 'absent' && !(!a.status && a.present === false);
        const signatoryAttendees = attList.filter((a) => Boolean(a.isSignatory) && isAttPresent(a));
        const hasExplicitFlags = attList.some((a) => typeof a.isSignatory === 'boolean');
        const resolvedSignatories =
          signatoryAttendees.length > 0
            ? signatoryAttendees.map((a) => ({
                id: a.id,
                name: a.name,
                role: a.role,
                email: a.email,
              }))
            : !hasExplicitFlags && attList.length > 0
              ? (data.signatories || []).filter((s: { name?: string; email?: string }) => {
                  const sEmail = normalizeEmail(s.email);
                  const attMatch = attList.find(
                    (at) =>
                      (sEmail && normalizeEmail(at.email) === sEmail) ||
                      (s.name && at.name && s.name.trim() === at.name.trim())
                  );
                  return Boolean(attMatch && isAttPresent(attMatch));
                })
              : [];

        if (resolvedSignatories.length > 0) {
          const cols =
            config.signatureColumns === 2 || config.signatureColumns === 4
              ? config.signatureColumns
              : 3;

          const approvedCount = hasApprovalsData
            ? resolvedSignatories.filter((sig) => findApprovalForSignatory(sig)).length
            : 0;

          return `
            <section class="sec-block avoid-break" data-pdf-section="signatories" style="margin-top:8px;">
              ${renderSectionHeading('امضاکنندگان و تایید نهایی')}
              <div class="sig-grid" style="grid-template-columns:repeat(${cols}, minmax(0, 1fr));">
                ${resolvedSignatories
                  .map((sig) => {
                    const matchedApproval = findApprovalForSignatory(sig);
                    return `
                    <div class="sig-card ${matchedApproval ? 'sig-approved' : ''}">
                      <div>
                        <div class="sig-name" style="font-size:${contentFontPx}px;">${escapeHtml(
                          toPersianDigitsPdf(sig.name)
                        )}</div>
                        ${
                          sig.role
                            ? `<div class="sig-role" style="font-size:${Math.max(
                                9,
                                baseFontPx - 3.5
                              )}px;">${escapeHtml(toPersianDigitsPdf(sig.role))}</div>`
                            : ''
                        }
                      </div>
                      ${
                        hasApprovalsData
                          ? matchedApproval
                            ? `<div class="sig-status-approved" style="font-size:${
                                baseFontPx - 3
                              }px;">
                                <div>✓ تایید شده</div>
                                ${
                                  matchedApproval.approvedAtLabel
                                    ? `<div class="sig-time" style="font-size:${Math.max(
                                        9,
                                        baseFontPx - 5
                                      )}px;">${escapeHtml(
                                        toPersianDigitsPdf(matchedApproval.approvedAtLabel)
                                      )}</div>`
                                    : ''
                                }
                              </div>`
                            : `<div class="sig-placeholder" style="font-size:${
                                baseFontPx - 4
                              }px;">محل امضا</div>`
                          : `<div class="sig-placeholder" style="font-size:${
                              baseFontPx - 4
                            }px;">محل امضا</div>`
                      }
                    </div>
                  `;
                  })
                  .join('')}
              </div>
              ${
                hasApprovalsData
                  ? `<div class="sig-summary-bar" style="margin-top:8px; padding:6px 10px; background:#F8FAFC; border:1px solid #E2E8F0; border-radius:4px; font-size:${Math.max(10, baseFontPx - 4)}px; color:#475569; display:flex; justify-content:space-between; align-items:center;">
                      <div><strong>وضعیت تاییدیه‌ها:</strong> ${toPersianDigitsPdf(approvedCount)} از ${toPersianDigitsPdf(resolvedSignatories.length)} نفر تایید کرده‌اند</div>
                      <div style="color:#64748B;">نسخه به‌روزرسانی‌شده (پس از اعمال تغییرات)</div>
                    </div>`
                  : ''
              }
            </section>
          `;
        }
      }

      return '';
    })
    .join('\n');

  const footerText = toPersianDigitsPdf((config.footerText || '').trim());
  const escapedFooterPrefix = footerText ? `${escapeCssContent(footerText)}   |   ` : '';

  const pageBorderCss =
    config.pageBorder === 'double'
      ? `border: 4px double ${accentColor};`
      : config.pageBorder === 'single'
        ? `border: 1.5px solid ${accentColor};`
        : '';

  const frameTopPadMm = hasBorder ? 9 : 4;
  const frameBottomPadMm = hasBorder ? 14 : 10;
  const frameSidePadMm = hasBorder ? 9 : 2;

  return `<!doctype html>
<html lang="fa" dir="rtl">
  <head>
    <meta charset="UTF-8" />
    ${options?.extraHeadHtml || ''}
    <style>
      ${options?.embeddedFontCss || ''}

      @page {
        size: ${pageSize};
        margin: ${outerMarginMm}mm ${outerMarginMm}mm ${bottomOuterMarginMm}mm ${outerMarginMm}mm;
        ${useTableFrame && hasBorder ? pageBorderCss : ''}
        @bottom-center {
          content: "${escapedFooterPrefix}صفحه " counter(page, persian) " از " counter(pages, persian);
          direction: rtl;
          font-family: ${fontStack};
          font-size: ${Math.max(8.5, Number((fontSizePt - 1.5).toFixed(1)))}pt;
          color: #475569;
        }
      }

      * {
        box-sizing: border-box;
      }

      html, body {
        margin: 0;
        padding: 0;
        background: #ffffff;
        color: #0f172a;
        direction: rtl;
        font-family: ${fontStack};
        font-size: ${baseFontPx}px;
        line-height: ${lineHeight};
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }

      .pdf-page-frame {
        width: 100%;
        border-collapse: collapse;
        border-spacing: 0;
        table-layout: fixed;
      }

      .pdf-page-frame > thead {
        display: table-header-group;
      }

      .pdf-page-frame > tfoot {
        display: table-footer-group;
      }

      .pdf-page-frame > thead > tr > td.pdf-frame-top {
        height: ${frameTopPadMm}mm;
        padding: 0;
        border: 0;
      }

      .pdf-page-frame > tfoot > tr > td.pdf-frame-bottom {
        height: ${frameBottomPadMm}mm;
        padding: 0;
        border: 0;
      }

      .pdf-page-frame > tbody > tr > td.pdf-frame-body {
        padding: 0 ${frameSidePadMm}mm;
        border: 0;
        vertical-align: top;
      }

      .doc-shell {
        display: block;
        background: #ffffff;
      }

      .doc-main {
        display: block;
      }

      .doc-header {
        margin-bottom: 18px;
        padding-top: 2px;
        overflow: visible;
      }

      .top-phrase {
        text-align: center;
        font-weight: 600;
        color: #334155;
        margin-bottom: 10px;
      }

      .header-centered {
        text-align: center;
        padding: 4px 4px 14px 4px;
        overflow: visible;
      }

      .logo-center-wrap {
        display: flex;
        justify-content: center;
        align-items: center;
        margin-bottom: 10px;
        padding: 2px;
        overflow: visible;
      }

      .logo-side-wrap {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        padding: 2px;
        overflow: visible;
      }

      .logo-on-accent {
        background: rgba(255, 255, 255, 0.96);
        padding: 6px;
        border-radius: 4px;
      }

      .logo-img {
        display: block;
        object-fit: contain;
        margin: 0;
        padding: 0;
        border: none;
      }

      .header-titles {
        min-width: 0;
      }

      .org-title {
        font-weight: 700;
        line-height: 1.35;
      }

      .dept-title {
        color: #475569;
        margin-top: 2px;
      }

      .meta-centered {
        margin-top: 10px;
        display: flex;
        flex-wrap: wrap;
        justify-content: center;
        gap: 4px 12px;
        color: #475569;
      }

      .meta-sep {
        color: #cbd5e1;
      }

      .header-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 16px;
        overflow: visible;
      }

      .header-standard {
        padding: 4px 2px 14px 2px;
      }

      .header-accent-bar {
        padding: 14px 18px;
        border-radius: 4px;
      }

      .header-brand {
        display: flex;
        align-items: center;
        gap: 14px;
        min-width: 0;
        overflow: visible;
      }

      .header-meta-wrap {
        display: flex;
        align-items: center;
        gap: 14px;
        flex-shrink: 0;
        overflow: visible;
      }

      .header-meta {
        text-align: left;
        line-height: 1.65;
      }

      .doc-title {
        text-align: center;
        font-weight: 700;
        color: #020617;
        margin: 0 0 13px 0;
        line-height: 1.4;
      }

      .sec-attendees-top {
        margin-bottom: 12px;
      }

      .sec-block {
        margin-bottom: 12px;
      }

      .avoid-break {
        break-inside: avoid;
        page-break-inside: avoid;
      }

      .section-heading {
        font-weight: 700;
        padding-bottom: 6px;
        margin: 20px 0 10px 0;
        break-after: avoid;
        page-break-after: avoid;
      }

      .meta-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        border: 1px solid #e2e8f0;
        background: rgba(248, 250, 252, 0.75);
      }

      .meta-cell {
        padding: 7px 12px;
        color: #1e293b;
      }

      .meta-label {
        font-weight: 600;
        color: #334155;
      }

      .inline-attendees {
        border: 1px solid #e2e8f0;
        background: rgba(248, 250, 252, 0.75);
      }

      .inline-row {
        padding: 6px 12px;
        color: #1e293b;
        display: flex;
        align-items: baseline;
        gap: 6px;
      }

      .inline-label {
        font-weight: 700;
        flex-shrink: 0;
      }

      .doc-table {
        width: 100%;
        border-collapse: collapse;
        font-size: ${tableFontPx}px;
      }

      .doc-table thead {
        display: table-header-group;
      }

      .doc-table tr {
        break-inside: avoid;
        page-break-inside: avoid;
      }

      .doc-table th,
      .doc-table td {
        border: 1px solid #cbd5e1;
        padding: 6px 9px;
        vertical-align: middle;
      }

      .doc-table th {
        font-weight: 600;
      }

      .doc-table tbody tr.row-alt {
        background: #f8fafc;
      }

      .num-list {
        list-style: none;
        margin: 0;
        padding: 0 4px 0 0;
      }

      .num-item {
        display: flex;
        align-items: flex-start;
        gap: 8px;
        margin-bottom: 6px;
        color: #1e293b;
        font-size: ${contentFontPx}px;
        break-inside: avoid;
        page-break-inside: avoid;
      }

      .num-prefix {
        font-weight: 700;
        flex-shrink: 0;
      }

      .summary-text {
        text-align: right;
        color: #1e293b;
        font-size: ${contentFontPx}px;
      }

      .summary-line {
        margin: 0 0 4px 0;
        white-space: pre-wrap;
        word-break: break-word;
        orphans: 2;
        widows: 2;
      }

      .summary-gap {
        height: 8px;
      }

      .sig-grid {
        display: grid;
        gap: 12px;
      }

      .sig-card {
        border: 1px solid #e2e8f0;
        padding: 12px;
        text-align: center;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        min-height: 102px;
        break-inside: avoid;
        page-break-inside: avoid;
      }

      .sig-approved {
        border-color: #6ee7b7;
        background: rgba(236, 253, 245, 0.35);
      }

      .sig-name {
        font-weight: 700;
        color: #0f172a;
      }

      .sig-role {
        color: #64748b;
        margin-top: 2px;
      }

      .sig-status-approved {
        padding-top: 14px;
        font-weight: 700;
        color: #047857;
      }

      .sig-time {
        color: #64748b;
        font-weight: 400;
        margin-top: 2px;
      }

      .sig-status-pending {
        padding-top: 14px;
        font-weight: 500;
        color: #b45309;
      }

      .sig-placeholder {
        padding-top: 22px;
        color: #cbd5e1;
      }
    </style>
  </head>
  <body>
    ${
      useTableFrame
        ? `<table class="pdf-page-frame">
      <thead><tr><td class="pdf-frame-top"></td></tr></thead>
      <tfoot><tr><td class="pdf-frame-bottom"></td></tr></tfoot>
      <tbody>
        <tr>
          <td class="pdf-frame-body">
            <article class="doc-shell">
              <div class="doc-main">
                ${headerHtml}
                <h1 class="doc-title" style="font-size:${baseFontPx + 5}px;">
                  ${escapeHtml(toPersianDigitsPdf(data.title)) || 'عنوان صورت‌جلسه'}
                </h1>
                ${sectionsHtml}
              </div>
            </article>
          </td>
        </tr>
      </tbody>
    </table>`
        : `<article class="doc-shell">
      <div class="doc-main">
        ${headerHtml}
        <h1 class="doc-title" style="font-size:${baseFontPx + 5}px;">
          ${escapeHtml(toPersianDigitsPdf(data.title)) || 'عنوان صورت‌جلسه'}
        </h1>
        ${sectionsHtml}
      </div>
    </article>`
    }
  </body>
</html>`;
}
