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
  sanitizeLogoDataUrl,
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

async function rasterizeLogoForPdf(
  rawDataUrl: string | null | undefined,
  targetHeightPx: number,
  maxWidthPx: number
): Promise<{ dataUrl: string; widthPx: number; heightPx: number } | null> {
  const validUrl = sanitizeLogoDataUrl(rawDataUrl);
  if (!validUrl) return null;

  let loadableUrl = validUrl;
  if (/^data:image\/svg\+xml;utf8,/i.test(validUrl)) {
    try {
      const commaIdx = validUrl.indexOf(',');
      const decodedSvg = decodeURIComponent(validUrl.slice(commaIdx + 1));
      const encodedB64 = window.btoa(unescape(encodeURIComponent(decodedSvg)));
      loadableUrl = `data:image/svg+xml;base64,${encodedB64}`;
    } catch {
      loadableUrl = validUrl;
    }
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const fallbackSize = Math.max(24, Math.min(targetHeightPx, maxWidthPx));
    const timer = setTimeout(() => {
      resolve({
        dataUrl: loadableUrl,
        widthPx: fallbackSize,
        heightPx: fallbackSize,
      });
    }, 1500);

    img.onload = () => {
      clearTimeout(timer);
      try {
        const naturalW = img.naturalWidth || img.width || 120;
        const naturalH = img.naturalHeight || img.height || 120;
        const scale = 2;
        const safePadPx = 2;

        let drawH = Math.max(24, targetHeightPx);
        let drawW = Math.max(16, Math.round((naturalW / naturalH) * drawH));
        if (drawW > maxWidthPx) {
          drawW = Math.max(24, Math.floor(maxWidthPx));
          drawH = Math.max(16, Math.round((naturalH / naturalW) * drawW));
        }

        const outW = drawW + safePadPx * 2;
        const outH = drawH + safePadPx * 2;

        const canvas = document.createElement('canvas');
        canvas.width = outW * scale;
        canvas.height = outH * scale;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ dataUrl: loadableUrl, widthPx: drawW, heightPx: drawH });
          return;
        }
        ctx.scale(scale, scale);
        ctx.clearRect(0, 0, outW, outH);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, safePadPx, safePadPx, drawW, drawH);

        resolve({
          dataUrl: canvas.toDataURL('image/png'),
          widthPx: outW,
          heightPx: outH,
        });
      } catch {
        resolve({
          dataUrl: loadableUrl,
          widthPx: fallbackSize,
          heightPx: fallbackSize,
        });
      }
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve({
        dataUrl: loadableUrl,
        widthPx: fallbackSize,
        heightPx: fallbackSize,
      });
    };
    img.src = loadableUrl;
  });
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

/**
 * Splits DOM text nodes around whitespace and ZWNJ (\u200C) so html2canvas's
 * Range.getClientRects() always sees 1 ClientRect per token and never breaks
 * compound Persian words (like صورت‌جلسات).
 */
function isolateZwnjTextNodes(root: HTMLElement, doc: Document): void {
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  let current = walker.nextNode();
  while (current) {
    if (current.nodeValue && current.nodeValue.length > 1) {
      textNodes.push(current as Text);
    }
    current = walker.nextNode();
  }

  for (const node of textNodes) {
    const text = node.nodeValue || '';
    const tokens = text.match(/(\s+|\u200c+|[^\s\u200c]+)/g);
    if (!tokens || tokens.length <= 1) continue;
    const parent = node.parentNode;
    if (!parent) continue;
    const frag = doc.createDocumentFragment();
    for (const tok of tokens) {
      frag.appendChild(doc.createTextNode(tok));
    }
    parent.replaceChild(frag, node);
  }
}

/**
 * Paginates `.doc-main` content into discrete `.pdf-page-sheet` DOM containers,
 * each having explicit inner top/right/bottom/left padding so text is NEVER cut
 * at the bottom of a page.
 */
function paginateIntoDiscretePageSheets(
  doc: Document,
  sourceMainEl: HTMLElement,
  contentWidthPx: number,
  maxPageContentHeightPx: number,
  innerPadTopPx: number,
  innerPadBottomPx: number,
  innerPadSidePx: number
): HTMLElement[] {
  const pagesHost = doc.createElement('div');
  pagesHost.style.width = `${contentWidthPx}px`;
  pagesHost.style.background = '#ffffff';
  doc.body.appendChild(pagesHost);

  const pageSheets: HTMLElement[] = [];

  const createNewPage = (): { sheet: HTMLElement; contentBox: HTMLElement } => {
    const sheet = doc.createElement('div');
    sheet.className = 'pdf-page-sheet';
    sheet.style.width = `${contentWidthPx}px`;
    sheet.style.minHeight = `${maxPageContentHeightPx + innerPadTopPx + innerPadBottomPx}px`;
    sheet.style.paddingTop = `${innerPadTopPx}px`;
    sheet.style.paddingBottom = `${innerPadBottomPx}px`;
    sheet.style.paddingLeft = `${innerPadSidePx}px`;
    sheet.style.paddingRight = `${innerPadSidePx}px`;
    sheet.style.background = '#ffffff';
    sheet.style.boxSizing = 'border-box';
    sheet.style.overflow = 'hidden';

    const contentBox = doc.createElement('div');
    contentBox.className = 'pdf-page-content';
    contentBox.style.display = 'block';
    contentBox.style.width = '100%';
    sheet.appendChild(contentBox);

    pagesHost.appendChild(sheet);
    pageSheets.push(sheet);
    return { sheet, contentBox };
  };

  let currentPage = createNewPage();

  const fitsInCurrentPage = (): boolean => {
    return currentPage.contentBox.scrollHeight <= maxPageContentHeightPx;
  };

  const appendOrMoveToNextPage = (node: HTMLElement): void => {
    currentPage.contentBox.appendChild(node);
    if (!fitsInCurrentPage() && currentPage.contentBox.children.length > 1) {
      currentPage.contentBox.removeChild(node);
      currentPage = createNewPage();
      currentPage.contentBox.appendChild(node);
    }
  };

  const splitAndAppendParagraph = (
    pEl: HTMLElement,
    targetContainerProvider: () => HTMLElement,
    onNewPageNeeded: () => HTMLElement
  ): void => {
    const fullText = pEl.textContent || '';
    const words = fullText.split(/\s+/).filter(Boolean);
    if (words.length <= 1) {
      let container = targetContainerProvider();
      container.appendChild(pEl);
      if (!fitsInCurrentPage() && currentPage.contentBox.children.length > 1) {
        container.removeChild(pEl);
        container = onNewPageNeeded();
        container.appendChild(pEl);
      }
      return;
    }

    let remainingWords = words;
    while (remainingWords.length > 0) {
      let container = targetContainerProvider();
      const testP = pEl.cloneNode(false) as HTMLElement;
      testP.textContent = remainingWords.join(' ');
      container.appendChild(testP);

      if (fitsInCurrentPage()) {
        break;
      }

      // Binary search maximum words that fit on the current page
      let low = 1;
      let high = remainingWords.length - 1;
      let bestFit = 0;

      while (low <= high) {
        const mid = Math.floor((low + high) / 2);
        testP.textContent = remainingWords.slice(0, mid).join(' ');
        if (fitsInCurrentPage()) {
          bestFit = mid;
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }

      if (bestFit > 0) {
        testP.textContent = remainingWords.slice(0, bestFit).join(' ');
        remainingWords = remainingWords.slice(bestFit);
        onNewPageNeeded();
      } else {
        container.removeChild(testP);
        if (
          currentPage.contentBox.children.length === 0 ||
          (currentPage.contentBox.children.length === 1 && container.children.length === 0)
        ) {
          // Force at least this paragraph if page is already completely empty
          const forcedContainer = targetContainerProvider();
          forcedContainer.appendChild(testP);
          break;
        }
        onNewPageNeeded();
      }
    }
  };

  const topChildren = Array.from(sourceMainEl.children) as HTMLElement[];

  for (const child of topChildren) {
    // Header, Title, Metadata, Attendees, NextMeeting: atomic blocks
    const sectionType = child.getAttribute('data-pdf-section');

    if (
      child.tagName === 'HEADER' ||
      child.tagName === 'H1' ||
      sectionType === 'metadata' ||
      sectionType === 'attendees'
    ) {
      appendOrMoveToNextPage(child.cloneNode(true) as HTMLElement);
      continue;
    }

    if (sectionType === 'agenda' || sectionType === 'resolutions') {
      const heading = child.querySelector('.section-heading');
      const listItems = Array.from(child.querySelectorAll('.num-item')) as HTMLElement[];

      let secWrap = doc.createElement('section');
      secWrap.className = 'sec-block';
      if (heading) {
        secWrap.appendChild(heading.cloneNode(true));
      }
      let ol = doc.createElement('ol');
      ol.className = 'num-list';
      secWrap.appendChild(ol);
      currentPage.contentBox.appendChild(secWrap);

      for (let i = 0; i < listItems.length; i++) {
        const itemClone = listItems[i].cloneNode(true) as HTMLElement;
        ol.appendChild(itemClone);

        if (!fitsInCurrentPage()) {
          ol.removeChild(itemClone);
          if (i === 0 && currentPage.contentBox.children.length > 1) {
            // Move heading + first item together to the next page
            currentPage.contentBox.removeChild(secWrap);
            currentPage = createNewPage();
            currentPage.contentBox.appendChild(secWrap);
            ol.appendChild(itemClone);
          } else if (i > 0) {
            currentPage = createNewPage();
            secWrap = doc.createElement('section');
            secWrap.className = 'sec-block';
            ol = doc.createElement('ol');
            ol.className = 'num-list';
            secWrap.appendChild(ol);
            currentPage.contentBox.appendChild(secWrap);
            ol.appendChild(itemClone);
          } else {
            ol.appendChild(itemClone);
          }
        }
      }
      continue;
    }

    if (sectionType === 'summary' || sectionType === 'nextMeeting') {
      const heading = child.querySelector('.section-heading');
      const summaryBox = child.querySelector('.summary-text');
      const paragraphs = summaryBox
        ? (Array.from(summaryBox.children) as HTMLElement[])
        : [];

      let secWrap = doc.createElement('section');
      secWrap.className = 'sec-block';
      if (heading) {
        secWrap.appendChild(heading.cloneNode(true));
      }
      let textWrap = doc.createElement('div');
      textWrap.className = 'summary-text';
      secWrap.appendChild(textWrap);
      currentPage.contentBox.appendChild(secWrap);

      if (!fitsInCurrentPage() && currentPage.contentBox.children.length > 1) {
        currentPage.contentBox.removeChild(secWrap);
        currentPage = createNewPage();
        currentPage.contentBox.appendChild(secWrap);
      }

      for (let i = 0; i < paragraphs.length; i++) {
        const pClone = paragraphs[i].cloneNode(true) as HTMLElement;
        if (pClone.classList.contains('summary-gap')) {
          textWrap.appendChild(pClone);
          if (!fitsInCurrentPage()) {
            textWrap.removeChild(pClone);
          }
          continue;
        }

        splitAndAppendParagraph(
          pClone,
          () => textWrap,
          () => {
            // If heading had no text lines on previous page, move heading too
            if (textWrap.children.length === 0 && currentPage.contentBox.children.length > 1) {
              currentPage.contentBox.removeChild(secWrap);
              currentPage = createNewPage();
              currentPage.contentBox.appendChild(secWrap);
              return textWrap;
            }
            currentPage = createNewPage();
            secWrap = doc.createElement('section');
            secWrap.className = 'sec-block';
            textWrap = doc.createElement('div');
            textWrap.className = 'summary-text';
            secWrap.appendChild(textWrap);
            currentPage.contentBox.appendChild(secWrap);
            return textWrap;
          }
        );
      }
      continue;
    }

    if (sectionType === 'decisions') {
      const heading = child.querySelector('.section-heading');
      const table = child.querySelector('.doc-table') as HTMLTableElement | null;
      const thead = table?.querySelector('thead');
      const rows = table
        ? (Array.from(table.querySelectorAll('tbody tr')) as HTMLElement[])
        : [];

      let secWrap = doc.createElement('section');
      secWrap.className = 'sec-block';
      if (heading) {
        secWrap.appendChild(heading.cloneNode(true));
      }
      let currentTable = doc.createElement('table');
      currentTable.className = 'doc-table';
      if (table?.getAttribute('style')) {
        currentTable.setAttribute('style', table.getAttribute('style') || '');
      }
      if (thead) {
        currentTable.appendChild(thead.cloneNode(true));
      }
      let currentTbody = doc.createElement('tbody');
      currentTable.appendChild(currentTbody);
      secWrap.appendChild(currentTable);
      currentPage.contentBox.appendChild(secWrap);

      for (let i = 0; i < rows.length; i++) {
        const rowClone = rows[i].cloneNode(true) as HTMLElement;
        currentTbody.appendChild(rowClone);

        if (!fitsInCurrentPage()) {
          currentTbody.removeChild(rowClone);
          if (i === 0 && currentPage.contentBox.children.length > 1) {
            currentPage.contentBox.removeChild(secWrap);
            currentPage = createNewPage();
            currentPage.contentBox.appendChild(secWrap);
            currentTbody.appendChild(rowClone);
          } else if (i > 0) {
            currentPage = createNewPage();
            secWrap = doc.createElement('section');
            secWrap.className = 'sec-block';
            currentTable = doc.createElement('table');
            currentTable.className = 'doc-table';
            if (table?.getAttribute('style')) {
              currentTable.setAttribute('style', table.getAttribute('style') || '');
            }
            if (thead) {
              currentTable.appendChild(thead.cloneNode(true));
            }
            currentTbody = doc.createElement('tbody');
            currentTable.appendChild(currentTbody);
            secWrap.appendChild(currentTable);
            currentPage.contentBox.appendChild(secWrap);
            currentTbody.appendChild(rowClone);
          } else {
            currentTbody.appendChild(rowClone);
          }
        }
      }
      continue;
    }

    if (sectionType === 'signatories') {
      const heading = child.querySelector('.section-heading');
      const sigGrid = child.querySelector('.sig-grid') as HTMLElement | null;
      const cards = sigGrid ? (Array.from(sigGrid.querySelectorAll('.sig-card')) as HTMLElement[]) : [];
      const summaryBar = child.querySelector('.sig-summary-bar') as HTMLElement | null;
      const cols =
        configColsFromGrid(sigGrid) || 3;

      let secWrap = doc.createElement('section');
      secWrap.className = 'sec-block';
      secWrap.style.marginTop = '8px';
      if (heading) {
        secWrap.appendChild(heading.cloneNode(true));
      }
      let currentGrid = doc.createElement('div');
      currentGrid.className = 'sig-grid';
      if (sigGrid?.getAttribute('style')) {
        currentGrid.setAttribute('style', sigGrid.getAttribute('style') || '');
      }
      secWrap.appendChild(currentGrid);
      currentPage.contentBox.appendChild(secWrap);

      // Add signatory cards row by row (chunk of `cols`)
      for (let i = 0; i < cards.length; i += cols) {
        const rowCards = cards.slice(i, i + cols).map((c) => c.cloneNode(true) as HTMLElement);
        rowCards.forEach((c) => currentGrid.appendChild(c));

        if (!fitsInCurrentPage()) {
          rowCards.forEach((c) => currentGrid.removeChild(c));
          if (i === 0 && currentPage.contentBox.children.length > 1) {
            currentPage.contentBox.removeChild(secWrap);
            currentPage = createNewPage();
            currentPage.contentBox.appendChild(secWrap);
            rowCards.forEach((c) => currentGrid.appendChild(c));
          } else if (i > 0) {
            currentPage = createNewPage();
            secWrap = doc.createElement('section');
            secWrap.className = 'sec-block';
            currentGrid = doc.createElement('div');
            currentGrid.className = 'sig-grid';
            if (sigGrid?.getAttribute('style')) {
              currentGrid.setAttribute('style', sigGrid.getAttribute('style') || '');
            }
            secWrap.appendChild(currentGrid);
            currentPage.contentBox.appendChild(secWrap);
            rowCards.forEach((c) => currentGrid.appendChild(c));
          } else {
            rowCards.forEach((c) => currentGrid.appendChild(c));
          }
        }
      }

      if (summaryBar) {
        const barClone = summaryBar.cloneNode(true) as HTMLElement;
        secWrap.appendChild(barClone);
        if (!fitsInCurrentPage() && currentPage.contentBox.children.length > 1) {
          secWrap.removeChild(barClone);
          currentPage = createNewPage();
          const barSec = doc.createElement('section');
          barSec.className = 'sec-block';
          barSec.appendChild(barClone);
          currentPage.contentBox.appendChild(barSec);
        }
      }
      continue;
    }

    appendOrMoveToNextPage(child.cloneNode(true) as HTMLElement);
  }

  // Hide the original unpaginated source tree so only discrete page sheets remain
  sourceMainEl.style.display = 'none';
  return pageSheets;
}

function configColsFromGrid(gridEl: HTMLElement | null): number {
  if (!gridEl) return 3;
  const st = gridEl.getAttribute('style') || '';
  const match = st.match(/repeat\((\d+)/);
  return match ? Number(match[1]) : 3;
}

export async function generateMinutesPdfClientSide(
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

  // Outer page margins and border box geometry
  const outerMarginMm = hasBorder ? Math.max(10, baseMarginMm - 4) : baseMarginMm;
  const borderBottomMarginMm = hasBorder
    ? Math.max(20, outerMarginMm + 6)
    : Math.max(22, baseMarginMm + 5);
  const borderTopMm = outerMarginMm;
  const borderBottomEdgeMm = pageDim.height - borderBottomMarginMm;
  const borderBoxWidthMm = pageDim.width - outerMarginMm * 2;
  const borderBoxHeightMm = borderBottomEdgeMm - borderTopMm;

  // Inner page padding (inside the border box) so text never touches or clips at bottom/top/sides
  const innerPadXMm = hasBorder ? 9 : 4;
  const innerPadTopMm = hasBorder ? 9 : 5;
  const innerPadBottomMm = hasBorder ? 13 : 10;

  const borderBoxWidthPx = Math.round(borderBoxWidthMm * PX_PER_MM);
  const innerPadSidePx = Math.round(innerPadXMm * PX_PER_MM);
  const innerPadTopPx = Math.round(innerPadTopMm * PX_PER_MM);
  const innerPadBottomPx = Math.round(innerPadBottomMm * PX_PER_MM);
  const maxPageContentHeightPx = Math.floor(
    (borderBoxHeightMm - innerPadTopMm - innerPadBottomMm) * PX_PER_MM
  );

  // Pre-rasterize logo to high-DPI PNG with safe transparent inset so SVG/PNG/JPEG logos render 100% intact
  const isCenteredHeader = config.headerStyle === 'centered' || config.logoPosition === 'center';
  const logoSizePx =
    typeof config.logoSize === 'number' && config.logoSize >= 24 && config.logoSize <= 140
      ? config.logoSize
      : 54;
  const maxLogoWidthPx = isCenteredHeader
    ? Math.round((borderBoxWidthPx - innerPadSidePx * 2) * 0.5)
    : Math.round((borderBoxWidthPx - innerPadSidePx * 2) * 0.28);

  const resolvedLogo = await rasterizeLogoForPdf(
    config.logoDataUrl,
    logoSizePx,
    maxLogoWidthPx
  );

  const fontLinks = `
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Noto+Naskh+Arabic:wght@400;600;700&family=Vazirmatn:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
  `;

  const html = buildPdfDocumentHtml(data, config, approvals, {
    extraHeadHtml: fontLinks,
    forClientCanvas: true,
    resolvedLogo,
  });

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.left = '-12000px';
  iframe.style.top = '0';
  iframe.style.width = `${borderBoxWidthPx}px`;
  iframe.style.height = '1400px';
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

    const docMainEl = iframeDoc.querySelector('.doc-main') as HTMLElement | null;
    if (!docMainEl) {
      throw new Error('ساختار سند برای خروجی PDF یافت نشد.');
    }

    // Paginate into discrete page sheets with explicit inner padding
    const pageSheets = paginateIntoDiscretePageSheets(
      iframeDoc,
      docMainEl,
      borderBoxWidthPx,
      maxPageContentHeightPx,
      innerPadTopPx,
      innerPadBottomPx,
      innerPadSidePx
    );

    // Isolate ZWNJ characters on all paginated sheets so html2canvas renders compound Persian words cleanly
    pageSheets.forEach((sheet) => isolateZwnjTextNodes(sheet, iframeDoc));

    const totalBodyHeight = Math.ceil(iframeDoc.body.scrollHeight);
    iframe.style.height = `${Math.max(1400, totalBodyHeight + 100)}px`;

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

    const totalPages = pageSheets.length;
    const renderScale = 2.5;

    for (let pageIndex = 0; pageIndex < totalPages; pageIndex++) {
      if (pageIndex > 0) {
        pdf.addPage(pdfFormat, 'portrait');
      }

      const sheetEl = pageSheets[pageIndex];
      const sheetHeightPx = Math.ceil(sheetEl.getBoundingClientRect().height);

      const pageCanvas = await html2canvas(sheetEl, {
        scale: renderScale,
        useCORS: true,
        backgroundColor: '#ffffff',
        width: borderBoxWidthPx,
        height: sheetHeightPx,
        windowWidth: borderBoxWidthPx,
        windowHeight: totalBodyHeight + 100,
        logging: false,
      });

      const renderedHeightMm = Math.min(
        borderBoxHeightMm,
        (sheetHeightPx / borderBoxWidthPx) * borderBoxWidthMm
      );
      const imgData = pageCanvas.toDataURL('image/png');
      pdf.addImage(
        imgData,
        'PNG',
        outerMarginMm,
        borderTopMm,
        borderBoxWidthMm,
        renderedHeightMm,
        undefined,
        'FAST'
      );

      // Draw optional page border around the padded sheet box
      if (hasBorder) {
        pdf.setDrawColor(r, g, b);
        if (config.pageBorder === 'double') {
          pdf.setLineWidth(0.5);
          pdf.rect(outerMarginMm, borderTopMm, borderBoxWidthMm, borderBoxHeightMm);
          pdf.setLineWidth(0.35);
          pdf.rect(
            outerMarginMm + 1.2,
            borderTopMm + 1.2,
            borderBoxWidthMm - 2.4,
            borderBoxHeightMm - 2.4
          );
        } else {
          pdf.setLineWidth(0.45);
          pdf.rect(outerMarginMm, borderTopMm, borderBoxWidthMm, borderBoxHeightMm);
        }
      }

      // Render Persian RTL page number + footer text strip below the border
      if (config.showPageNumber !== false) {
        const footerLabel = `${footerPrefix}صفحه ${toPersianDigitsPdf(pageIndex + 1)} از ${toPersianDigitsPdf(totalPages)}`;
        const footerDataUrl = renderFooterStripDataUrl(
          footerLabel,
          borderBoxWidthMm,
          config.fontFamily,
          fontSizePt
        );
        if (footerDataUrl) {
          const footerY = Math.min(pageDim.height - 8, borderBottomEdgeMm + 3.5);
          pdf.addImage(
            footerDataUrl,
            'PNG',
            outerMarginMm,
            footerY,
            borderBoxWidthMm,
            5.8
          );
        }
      }
    }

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
  // Prefer server-side vector PDF generation when the Node/Puppeteer API is available
  try {
    const response = await fetch('/api/export-pdf', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data, config, approvals, fileName }),
    });

    if (response.ok) {
      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('application/pdf')) {
        const blob = await response.blob();
        if (blob.size > 0) {
          return blob;
        }
      }
    }
  } catch {
    // Server endpoint unavailable (e.g. static Cloudflare Pages deployment); fall back below
  }

  return generateMinutesPdfClientSide(data, config, approvals);
}
