import type {
  MeetingMinutesData,
  MinutesApproval,
  TemplateConfig,
} from '../types/minutes';
import {
  PDF_MARGIN_MM_MAP,
  PDF_PAGE_DIMENSIONS_MM,
  buildPdfDocumentHtml,
  sanitizeAccentColor,
  toPersianDigitsPdf,
} from './pdfHtmlBuilder';

const PX_PER_MM = 96 / 25.4;

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return [30, 58, 138];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function renderFooterStripDataUrl(
  text: string,
  widthMm: number,
  fontFamily: TemplateConfig['fontFamily'],
  fontSizePt: number
): string {
  const scale = 3;
  const widthPx = Math.round(widthMm * PX_PER_MM);
  const heightPx = 22;
  const canvas = document.createElement('canvas');
  canvas.width = widthPx * scale;
  canvas.height = heightPx * scale;

  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.scale(scale, scale);
  ctx.clearRect(0, 0, widthPx, heightPx);

  const fontStack =
    fontFamily === 'naskh'
      ? "'Noto Naskh Arabic', 'Vazirmatn', serif"
      : fontFamily === 'tahoma'
        ? "Tahoma, 'Vazirmatn', sans-serif"
        : "'Vazirmatn', system-ui, sans-serif";
  const fontPx = Math.max(10, Math.round((fontSizePt - 1.5) * 1.333));

  ctx.font = `500 ${fontPx}px ${fontStack}`;
  ctx.fillStyle = '#475569';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.direction = 'rtl';
  ctx.fillText(text, widthPx / 2, heightPx / 2);

  return canvas.toDataURL('image/png');
}

function computeSmartPageSlices(
  totalCssHeight: number,
  maxSliceCssHeight: number,
  blockBounds: Array<{ top: number; bottom: number }>
): Array<{ startY: number; endY: number }> {
  if (totalCssHeight <= maxSliceCssHeight) {
    return [{ startY: 0, endY: totalCssHeight }];
  }

  const slices: Array<{ startY: number; endY: number }> = [];
  let cursorY = 0;

  while (cursorY < totalCssHeight - 1) {
    const rawEnd = Math.min(totalCssHeight, cursorY + maxSliceCssHeight);
    if (rawEnd >= totalCssHeight - 1) {
      slices.push({ startY: cursorY, endY: totalCssHeight });
      break;
    }

    let chosenEnd = rawEnd;
    const minAcceptableEnd = cursorY + maxSliceCssHeight * 0.42;

    // Avoid slicing across indivisible blocks (signature cards, table rows, section headings)
    for (const block of blockBounds) {
      if (block.top > minAcceptableEnd && block.top < chosenEnd && block.bottom > rawEnd) {
        chosenEnd = Math.max(minAcceptableEnd, block.top - 4);
      }
    }

    if (chosenEnd <= cursorY + 20) {
      chosenEnd = rawEnd;
    }

    slices.push({ startY: cursorY, endY: chosenEnd });
    cursorY = chosenEnd;
  }

  return slices;
}

async function generateMinutesPdfClientSide(
  data: MeetingMinutesData,
  config: TemplateConfig,
  approvals?: MinutesApproval[]
): Promise<Blob> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import('html2canvas'),
    import('jspdf'),
  ]);

  const pageSizeKey = config.pageSize in PDF_PAGE_DIMENSIONS_MM ? config.pageSize : 'A4';
  const pageDim = PDF_PAGE_DIMENSIONS_MM[pageSizeKey];
  const marginKey = config.margins in PDF_MARGIN_MM_MAP ? config.margins : 'normal';
  const baseMarginMm = PDF_MARGIN_MM_MAP[marginKey];
  const hasBorder = config.pageBorder === 'single' || config.pageBorder === 'double';
  const outerMarginMm = hasBorder ? Math.max(10, baseMarginMm - 4) : baseMarginMm;
  const innerPadMm = hasBorder ? 7 : 0;
  const contentMarginXMm = outerMarginMm + innerPadMm;
  const contentTopMm = outerMarginMm + innerPadMm;
  const footerReserveMm = 12;
  const contentBottomMm = Math.max(16, outerMarginMm + 4) + innerPadMm + footerReserveMm;

  const contentWidthMm = pageDim.width - contentMarginXMm * 2;
  const contentHeightMm = pageDim.height - contentTopMm - contentBottomMm;
  const contentWidthPx = Math.round(contentWidthMm * PX_PER_MM);

  const fontLinks = `
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Noto+Naskh+Arabic:wght@400;600;700&family=Vazirmatn:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
  `;

  const html = buildPdfDocumentHtml(data, config, approvals, {
    extraHeadHtml: fontLinks,
  });

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.left = '-12000px';
  iframe.style.top = '0';
  iframe.style.width = `${contentWidthPx}px`;
  iframe.style.height = '1200px';
  iframe.style.border = 'none';
  iframe.style.background = '#ffffff';
  document.body.appendChild(iframe);

  try {
    const iframeDoc = iframe.contentDocument;
    const iframeWin = iframe.contentWindow;
    if (!iframeDoc || !iframeWin) {
      throw new Error('امکان آماده‌سازی سند برای تولید PDF در مرورگر فراهم نشد.');
    }

    iframeDoc.open();
    iframeDoc.write(html);
    iframeDoc.close();

    // Wait for fonts and embedded images (e.g. logo) to finish loading
    await new Promise<void>((resolve) => {
      const finish = () => resolve();
      if (iframeDoc.readyState === 'complete') {
        finish();
      } else {
        iframeWin.addEventListener('load', finish, { once: true });
        setTimeout(finish, 1800);
      }
    });

    if (iframeDoc.fonts && iframeDoc.fonts.ready) {
      await Promise.race([
        iframeDoc.fonts.ready,
        new Promise((resolve) => setTimeout(resolve, 2500)),
      ]);
    }

    const images = Array.from(iframeDoc.querySelectorAll('img'));
    await Promise.all(
      images.map((img) =>
        img.complete
          ? Promise.resolve()
          : new Promise<void>((resolve) => {
              img.addEventListener('load', () => resolve(), { once: true });
              img.addEventListener('error', () => resolve(), { once: true });
              setTimeout(() => resolve(), 1500);
            })
      )
    );

    const shellEl = iframeDoc.querySelector('.doc-shell') as HTMLElement | null;
    if (!shellEl) {
      throw new Error('ساختار سند برای خروجی PDF یافت نشد.');
    }

    const totalCssHeight = Math.ceil(shellEl.scrollHeight);
    iframe.style.height = `${Math.max(1200, totalCssHeight + 40)}px`;

    const shellRect = shellEl.getBoundingClientRect();
    const breakSelectors = [
      '.avoid-break',
      '.doc-header',
      '.section-heading',
      '.doc-table tr',
      '.sig-card',
      '.sig-summary-bar',
      '.num-item',
    ].join(', ');

    const blockBounds = Array.from(shellEl.querySelectorAll(breakSelectors))
      .map((el) => {
        const r = el.getBoundingClientRect();
        return {
          top: Math.max(0, r.top - shellRect.top),
          bottom: Math.max(0, r.bottom - shellRect.top),
        };
      })
      .filter((b) => b.bottom > b.top);

    const renderScale = 2;
    const fullCanvas = await html2canvas(shellEl, {
      scale: renderScale,
      useCORS: true,
      backgroundColor: '#ffffff',
      width: contentWidthPx,
      height: totalCssHeight,
      windowWidth: contentWidthPx,
      windowHeight: totalCssHeight + 40,
      logging: false,
    });

    const cssToMm = contentWidthMm / contentWidthPx;
    const maxSliceCssHeight = Math.floor(contentHeightMm / cssToMm);
    const slices = computeSmartPageSlices(totalCssHeight, maxSliceCssHeight, blockBounds);

    const pdfFormat =
      pageSizeKey === 'A5' ? 'a5' : pageSizeKey === 'Letter' ? 'letter' : 'a4';

    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: pdfFormat,
      compress: true,
    });

    const accentHex = sanitizeAccentColor(config.accentColor);
    const [r, g, b] = hexToRgb(accentHex);
    const footerPrefix = (config.footerText || '').trim()
      ? `${toPersianDigitsPdf(config.footerText.trim())}   |   `
      : '';
    const fontSizePt =
      typeof config.fontSizePt === 'number' && config.fontSizePt >= 8 && config.fontSizePt <= 18
        ? config.fontSizePt
        : 10.5;

    const totalPages = slices.length;

    slices.forEach((slice, pageIndex) => {
      if (pageIndex > 0) {
        pdf.addPage(pdfFormat, 'portrait');
      }

      const srcY = Math.round(slice.startY * renderScale);
      const srcH = Math.max(1, Math.round((slice.endY - slice.startY) * renderScale));

      const pageCanvas = document.createElement('canvas');
      pageCanvas.width = fullCanvas.width;
      pageCanvas.height = srcH;
      const pCtx = pageCanvas.getContext('2d');
      if (pCtx) {
        pCtx.fillStyle = '#ffffff';
        pCtx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
        pCtx.drawImage(
          fullCanvas,
          0,
          srcY,
          fullCanvas.width,
          srcH,
          0,
          0,
          fullCanvas.width,
          srcH
        );
        const sliceHeightMm = (slice.endY - slice.startY) * cssToMm;
        const imgData = pageCanvas.toDataURL('image/jpeg', 0.96);
        pdf.addImage(imgData, 'JPEG', contentMarginXMm, contentTopMm, contentWidthMm, sliceHeightMm);
      }

      // Draw optional page border matching TemplateConfig
      if (hasBorder) {
        const borderX = outerMarginMm;
        const borderY = outerMarginMm;
        const borderW = pageDim.width - outerMarginMm * 2;
        const borderH = pageDim.height - outerMarginMm - Math.max(16, outerMarginMm + 4);
        pdf.setDrawColor(r, g, b);
        if (config.pageBorder === 'double') {
          pdf.setLineWidth(0.5);
          pdf.rect(borderX, borderY, borderW, borderH);
          pdf.setLineWidth(0.35);
          pdf.rect(borderX + 1.2, borderY + 1.2, borderW - 2.4, borderH - 2.4);
        } else {
          pdf.setLineWidth(0.45);
          pdf.rect(borderX, borderY, borderW, borderH);
        }
      }

      // Render Persian RTL page number + footer text strip
      const footerLabel = `${footerPrefix}صفحه ${toPersianDigitsPdf(pageIndex + 1)} از ${toPersianDigitsPdf(totalPages)}`;
      const footerDataUrl = renderFooterStripDataUrl(
        footerLabel,
        pageDim.width - outerMarginMm * 2,
        config.fontFamily,
        fontSizePt
      );
      if (footerDataUrl) {
        const footerY = pageDim.height - Math.max(12, outerMarginMm);
        pdf.addImage(
          footerDataUrl,
          'PNG',
          outerMarginMm,
          footerY,
          pageDim.width - outerMarginMm * 2,
          5.8
        );
      }
    });

    return pdf.output('blob');
  } finally {
    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
  }
}

export async function exportMinutesToPdf(
  data: MeetingMinutesData,
  config: TemplateConfig,
  approvals?: MinutesApproval[],
  fileName?: string
): Promise<Blob> {
  // 1) Try server-side Puppeteer PDF first when Node/Express backend is active
  try {
    const res = await fetch('/api/export-pdf', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data,
        config,
        approvals,
        fileName: fileName || data.title || 'صورت-جلسه',
      }),
    });

    const contentType = res.headers.get('content-type') || '';
    if (res.ok && contentType.includes('application/pdf')) {
      return await res.blob();
    }
  } catch {
    // Network or server unavailable — fall through to client-side PDF engine
  }

  // 2) Seamless browser-side fallback (for Cloudflare Pages / static hosting)
  return generateMinutesPdfClientSide(data, config, approvals);
}
