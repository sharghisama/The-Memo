import fs from 'node:fs';
import puppeteer, { type Browser } from 'puppeteer';
import type {
  MeetingMinutesData,
  MinutesApproval,
  TemplateConfig,
} from '../src/types/minutes.ts';
import { buildPdfDocumentHtml } from '../src/utils/pdfHtmlBuilder.ts';

let cachedFontCss: string | null = null;

function getEmbeddedFontCss(): string {
  if (cachedFontCss !== null) return cachedFontCss;

  const fontFiles: Array<{
    family: string;
    weight: number;
    path: string;
  }> = [
    {
      family: 'Noto Sans Arabic',
      weight: 400,
      path: '/usr/share/fonts/truetype/noto/NotoSansArabic-Regular.ttf',
    },
    {
      family: 'Noto Sans Arabic',
      weight: 700,
      path: '/usr/share/fonts/truetype/noto/NotoSansArabic-Bold.ttf',
    },
    {
      family: 'Noto Naskh Arabic',
      weight: 400,
      path: '/usr/share/fonts/truetype/noto/NotoNaskhArabic-Regular.ttf',
    },
    {
      family: 'Noto Naskh Arabic',
      weight: 700,
      path: '/usr/share/fonts/truetype/noto/NotoNaskhArabic-Bold.ttf',
    },
  ];

  const blocks: string[] = [];
  for (const item of fontFiles) {
    try {
      if (fs.existsSync(item.path)) {
        const b64 = fs.readFileSync(item.path).toString('base64');
        blocks.push(`
@font-face {
  font-family: '${item.family}';
  font-style: normal;
  font-weight: ${item.weight};
  font-display: swap;
  src: url('data:font/ttf;base64,${b64}') format('truetype');
}`);
      }
    } catch {
      // Ignore unreadable font file and keep remaining fallback fonts
    }
  }

  cachedFontCss = blocks.join('\n');
  return cachedFontCss;
}

let browserPromise: Promise<Browser> | null = null;

async function getBrowser(): Promise<Browser> {
  if (browserPromise) {
    try {
      const existing = await browserPromise;
      if (existing.connected) {
        return existing;
      }
    } catch {
      browserPromise = null;
    }
  }

  browserPromise = puppeteer.launch({
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--font-render-hinting=none',
    ],
  });

  const browser = await browserPromise;
  browser.once('disconnected', () => {
    browserPromise = null;
  });
  return browser;
}

export async function generateMinutesPdfBuffer(
  data: MeetingMinutesData,
  config: TemplateConfig,
  approvals?: MinutesApproval[]
): Promise<Buffer> {
  const fontLinks = `
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Noto+Naskh+Arabic:wght@400;600;700&family=Vazirmatn:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
  `;
  const html = buildPdfDocumentHtml(data, config, approvals, {
    embeddedFontCss: getEmbeddedFontCss(),
    extraHeadHtml: fontLinks,
  });
  const browser = await getBrowser();
  const page = await browser.newPage();

  try {
    await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 15000 });
    await page.evaluate(async () => {
      if (document.fonts && document.fonts.ready) {
        await Promise.race([
          document.fonts.ready,
          new Promise((resolve) => setTimeout(resolve, 2500)),
        ]);
      }
    });

    const format =
      config.pageSize === 'A5' || config.pageSize === 'Letter' ? config.pageSize : 'A4';

    const pdfUint8 = await page.pdf({
      format,
      printBackground: true,
      preferCSSPageSize: true,
    });

    return Buffer.from(pdfUint8);
  } finally {
    await page.close();
  }
}
