import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  ImageRun,
  Packer,
  PageBorderOffsetFrom,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
  convertMillimetersToTwip,
} from 'docx';
import type {
  DocumentFontFamily,
  MeetingMinutesData,
  MinutesApproval,
  TemplateConfig,
} from '../types/minutes';
import { normalizeEmail } from '../firebase/schemas';
import { toPersianDigits } from './persianNumbers';

function mapFontFamily(font: DocumentFontFamily): string {
  switch (font) {
    case 'naskh':
      return 'B Nazanin';
    case 'tahoma':
      return 'Tahoma';
    case 'vazirmatn':
    default:
      return 'Vazirmatn';
  }
}

function stripHash(hex: string): string {
  return hex.replace('#', '').toUpperCase();
}

function getLineSpacingTwip(preset: TemplateConfig['lineSpacing']): number {
  switch (preset) {
    case 'compact':
      return 276; // 1.15x
    case 'relaxed':
      return 384; // 1.6x
    case 'normal':
    default:
      return 324; // 1.35x
  }
}

function getPageDimensionsMm(size: TemplateConfig['pageSize']): { width: number; height: number } {
  switch (size) {
    case 'A5':
      return { width: 148, height: 210 };
    case 'Letter':
      return { width: 215.9, height: 279.4 };
    case 'A4':
    default:
      return { width: 210, height: 297 };
  }
}

function getMarginMm(margins: TemplateConfig['margins']): number {
  switch (margins) {
    case 'narrow':
      return 16;
    case 'wide':
      return 30;
    case 'normal':
    default:
      return 22;
  }
}

async function dataUrlToPngBytes(
  dataUrl: string,
  targetHeightPx: number
): Promise<{ data: Uint8Array; width: number; height: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const naturalW = img.naturalWidth || 120;
        const naturalH = img.naturalHeight || 120;
        const scale = 2; // render at 2x for crisp print quality
        const outH = Math.max(24, targetHeightPx);
        const outW = Math.round((naturalW / naturalH) * outH);
        const canvas = document.createElement('canvas');
        canvas.width = outW * scale;
        canvas.height = outH * scale;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => {
          if (!blob) {
            resolve(null);
            return;
          }
          blob.arrayBuffer().then((buf) => {
            resolve({
              data: new Uint8Array(buf),
              width: outW,
              height: outH,
            });
          });
        }, 'image/png');
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

function formatWordValue(val: string): string {
  const persian = toPersianDigits(val).replace(/[\u200E\u200F]/g, '');
  if (!persian) return '';
  return persian.replace(/[۰-۹]+(?:[\/\-][۰-۹]+)+/g, (match) =>
    match.split(/([\/\-])/).reverse().join('')
  );
}

function rtlRun(
  text: string,
  opts: {
    font: string;
    sizeHalfPt: number;
    bold?: boolean;
    italics?: boolean;
    color?: string;
  }
): TextRun {
  return new TextRun({
    text: formatWordValue(text),
    font: opts.font,
    size: opts.sizeHalfPt,
    bold: opts.bold,
    italics: opts.italics,
    color: opts.color,
    rightToLeft: true,
    language: { bidirectional: 'fa-IR' },
  });
}

const NO_BORDERS = {
  top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  insideHorizontal: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  insideVertical: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
};

function makeCellBorders(colorHex = 'CBD5E1') {
  return {
    top: { style: BorderStyle.SINGLE, size: 4, color: colorHex },
    bottom: { style: BorderStyle.SINGLE, size: 4, color: colorHex },
    left: { style: BorderStyle.SINGLE, size: 4, color: colorHex },
    right: { style: BorderStyle.SINGLE, size: 4, color: colorHex },
  };
}

export async function exportMinutesToDocx(
  data: MeetingMinutesData,
  config: TemplateConfig,
  approvals?: MinutesApproval[]
): Promise<Blob> {
  const font = mapFontFamily(config.fontFamily);
  const baseHalfPt = config.fontSizePt * 2;
  const accent = stripHash(config.accentColor || '#1E3A8A');
  const lineSpacing = getLineSpacingTwip(config.lineSpacing);
  const pageMm = getPageDimensionsMm(config.pageSize);
  const marginMm = getMarginMm(config.margins);

  const logoPng = config.logoDataUrl
    ? await dataUrlToPngBytes(config.logoDataUrl, config.logoSize)
    : null;

  const makeSectionHeading = (title: string): Paragraph => {
    return new Paragraph({
      bidirectional: true,
      alignment: AlignmentType.START,
      spacing: { before: 240, after: 100, line: lineSpacing },
      border: {
        bottom: { style: BorderStyle.SINGLE, size: 6, color: accent, space: 4 },
      },
      children: [
        rtlRun(title, {
          font,
          sizeHalfPt: baseHalfPt + 4,
          bold: true,
          color: accent,
        }),
      ],
    });
  };

  // Build Letterhead Header Elements
  const headerChildren: (Paragraph | Table)[] = [];

  if (config.topPhrase.trim()) {
    headerChildren.push(
      new Paragraph({
        bidirectional: true,
        alignment: AlignmentType.CENTER,
        spacing: { after: 100 },
        children: [
          rtlRun(config.topPhrase.trim(), {
            font,
            sizeHalfPt: baseHalfPt - 2,
            bold: true,
            color: '334155',
          }),
        ],
      })
    );
  }

  const metaLines: string[] = [];
  if (config.showMetaFields.number && data.documentNumber) {
    metaLines.push(`شماره: ${data.documentNumber}`);
  }
  if (config.showMetaFields.date && data.date) {
    metaLines.push(`تاریخ: ${data.date}`);
  }
  if (config.showMetaFields.time && (data.startTime || data.endTime)) {
    const timeStr = [data.startTime, data.endTime].filter(Boolean).join(' تا ');
    metaLines.push(`ساعت: ${timeStr}`);
  }
  if (config.showMetaFields.attachment && data.attachment) {
    metaLines.push(`پیوست: ${data.attachment}`);
  }

  const makeLogoParagraph = (align: (typeof AlignmentType)[keyof typeof AlignmentType]) =>
    new Paragraph({
      alignment: align,
      spacing: { after: 60 },
      children: logoPng
        ? [
            new ImageRun({
              type: 'png',
              data: logoPng.data,
              transformation: {
                width: logoPng.width,
                height: logoPng.height,
              },
            }),
          ]
        : [],
    });

  if (config.headerStyle === 'centered' || config.logoPosition === 'center') {
    if (logoPng) {
      headerChildren.push(makeLogoParagraph(AlignmentType.CENTER));
    }
    if (config.organizationName) {
      headerChildren.push(
        new Paragraph({
          bidirectional: true,
          alignment: AlignmentType.CENTER,
          spacing: { after: 40 },
          children: [
            rtlRun(config.organizationName, {
              font,
              sizeHalfPt: baseHalfPt + 8,
              bold: true,
              color: accent,
            }),
          ],
        })
      );
    }
    if (config.departmentName) {
      headerChildren.push(
        new Paragraph({
          bidirectional: true,
          alignment: AlignmentType.CENTER,
          spacing: { after: 80 },
          children: [
            rtlRun(config.departmentName, {
              font,
              sizeHalfPt: baseHalfPt,
              color: '475569',
            }),
          ],
        })
      );
    }
    if (metaLines.length > 0) {
      headerChildren.push(
        new Paragraph({
          bidirectional: true,
          alignment: AlignmentType.CENTER,
          spacing: { after: 120 },
          border: {
            bottom: { style: BorderStyle.SINGLE, size: 8, color: accent, space: 6 },
          },
          children: [
            rtlRun(metaLines.join('   |   '), {
              font,
              sizeHalfPt: baseHalfPt - 2,
              color: '334155',
            }),
          ],
        })
      );
    }
  } else {
    // Two-column / Accent-bar / Minimal-line header using an RTL table
    const orgBlock: Paragraph[] = [];
    if (config.organizationName) {
      orgBlock.push(
        new Paragraph({
          bidirectional: true,
          alignment: AlignmentType.START,
          spacing: { after: 40 },
          children: [
            rtlRun(config.organizationName, {
              font,
              sizeHalfPt: baseHalfPt + 6,
              bold: true,
              color: config.headerStyle === 'accent-bar' ? 'FFFFFF' : accent,
            }),
          ],
        })
      );
    }
    if (config.departmentName) {
      orgBlock.push(
        new Paragraph({
          bidirectional: true,
          alignment: AlignmentType.START,
          spacing: { after: 0 },
          children: [
            rtlRun(config.departmentName, {
              font,
              sizeHalfPt: baseHalfPt - 1,
              color: config.headerStyle === 'accent-bar' ? 'E2E8F0' : '475569',
            }),
          ],
        })
      );
    }

    const metaBlock: Paragraph[] = metaLines.map(
      (line) =>
        new Paragraph({
          bidirectional: true,
          alignment: AlignmentType.END,
          spacing: { after: 30 },
          children: [
            rtlRun(line, {
              font,
              sizeHalfPt: baseHalfPt - 2,
              color: config.headerStyle === 'accent-bar' ? 'F8FAFC' : '334155',
            }),
          ],
        })
    );

    const shadingFill = config.headerStyle === 'accent-bar' ? accent : undefined;

    const cells: TableCell[] = [];
    if (config.logoPosition === 'right') {
      if (logoPng) {
        cells.push(
          new TableCell({
            width: { size: 16, type: WidthType.PERCENTAGE },
            verticalAlign: VerticalAlign.CENTER,
            shading: shadingFill ? { fill: shadingFill, type: ShadingType.CLEAR } : undefined,
            margins: { top: 100, bottom: 100, left: 100, right: 120 },
            borders: NO_BORDERS,
            children: [makeLogoParagraph(AlignmentType.CENTER)],
          })
        );
      }
      cells.push(
        new TableCell({
          width: { size: logoPng ? 52 : 68, type: WidthType.PERCENTAGE },
          verticalAlign: VerticalAlign.CENTER,
          shading: shadingFill ? { fill: shadingFill, type: ShadingType.CLEAR } : undefined,
          margins: { top: 100, bottom: 100, left: 100, right: 120 },
          borders: NO_BORDERS,
          children: orgBlock.length ? orgBlock : [new Paragraph({ children: [] })],
        })
      );
      cells.push(
        new TableCell({
          width: { size: 32, type: WidthType.PERCENTAGE },
          verticalAlign: VerticalAlign.CENTER,
          shading: shadingFill ? { fill: shadingFill, type: ShadingType.CLEAR } : undefined,
          margins: { top: 100, bottom: 100, left: 120, right: 100 },
          borders: NO_BORDERS,
          children: metaBlock.length ? metaBlock : [new Paragraph({ children: [] })],
        })
      );
    } else {
      // Logo on left
      cells.push(
        new TableCell({
          width: { size: 52, type: WidthType.PERCENTAGE },
          verticalAlign: VerticalAlign.CENTER,
          shading: shadingFill ? { fill: shadingFill, type: ShadingType.CLEAR } : undefined,
          margins: { top: 100, bottom: 100, left: 100, right: 120 },
          borders: NO_BORDERS,
          children: orgBlock.length ? orgBlock : [new Paragraph({ children: [] })],
        })
      );
      cells.push(
        new TableCell({
          width: { size: logoPng ? 32 : 48, type: WidthType.PERCENTAGE },
          verticalAlign: VerticalAlign.CENTER,
          shading: shadingFill ? { fill: shadingFill, type: ShadingType.CLEAR } : undefined,
          margins: { top: 100, bottom: 100, left: 100, right: 100 },
          borders: NO_BORDERS,
          children: metaBlock.length ? metaBlock : [new Paragraph({ children: [] })],
        })
      );
      if (logoPng) {
        cells.push(
          new TableCell({
            width: { size: 16, type: WidthType.PERCENTAGE },
            verticalAlign: VerticalAlign.CENTER,
            shading: shadingFill ? { fill: shadingFill, type: ShadingType.CLEAR } : undefined,
            margins: { top: 100, bottom: 100, left: 120, right: 100 },
            borders: NO_BORDERS,
            children: [makeLogoParagraph(AlignmentType.CENTER)],
          })
        );
      }
    }

    headerChildren.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        visuallyRightToLeft: true,
        layout: TableLayoutType.FIXED,
        borders: {
          ...NO_BORDERS,
          bottom:
            config.headerStyle === 'accent-bar'
              ? { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }
              : { style: BorderStyle.SINGLE, size: 10, color: accent },
        },
        rows: [new TableRow({ children: cells })],
      })
    );
  }

  // Document Title Banner
  const bodyChildren: (Paragraph | Table)[] = [
    ...headerChildren,
    new Paragraph({
      bidirectional: true,
      alignment: AlignmentType.CENTER,
      spacing: { before: 240, after: 140, line: lineSpacing },
      children: [
        rtlRun(data.title || 'صورت‌جلسه', {
          font,
          sizeHalfPt: baseHalfPt + 8,
          bold: true,
          color: '0F172A',
        }),
      ],
    }),
  ];

  // Render configured sections in user order, ensuring attendees strip always appears below metadata
  const orderedSections = [...config.sections];
  const metaSecIdx = orderedSections.findIndex((s) => s.id === 'metadata');
  const attSecIdx = orderedSections.findIndex((s) => s.id === 'attendees');
  if (metaSecIdx !== -1 && attSecIdx !== -1 && attSecIdx < metaSecIdx) {
    const [attItem] = orderedSections.splice(attSecIdx, 1);
    const newMetaIdx = orderedSections.findIndex((s) => s.id === 'metadata');
    orderedSections.splice(newMetaIdx + 1, 0, attItem);
  }

  for (const section of orderedSections) {
    if (!section.visible) continue;

    if (section.id === 'metadata') {
      const infoPairs: [string, string][] = [];
      if (config.showMetaFields.date && data.date) infoPairs.push(['تاریخ برگزاری', data.date]);
      if (config.showMetaFields.time && (data.startTime || data.endTime)) {
        infoPairs.push([
          'ساعت جلسه',
          [data.startTime, data.endTime].filter(Boolean).join(' الی '),
        ]);
      }
      if (config.showMetaFields.location && data.location) {
        infoPairs.push(['محل برگزاری', data.location]);
      }
      if (data.chairperson) infoPairs.push(['رئیس جلسه', data.chairperson]);
      if (data.secretary) infoPairs.push(['دبیر جلسه', data.secretary]);
      if (config.showMetaFields.number && data.documentNumber) {
        infoPairs.push(['شماره صورت‌جلسه', data.documentNumber]);
      }

      if (infoPairs.length > 0) {
        const rows: TableRow[] = [];
        for (let i = 0; i < infoPairs.length; i += 2) {
          const leftPair = infoPairs[i];
          const rightPair = infoPairs[i + 1];
          const makeInfoCell = (pair?: [string, string]) =>
            new TableCell({
              width: { size: 50, type: WidthType.PERCENTAGE },
              shading: { fill: 'F8FAFC', type: ShadingType.CLEAR },
              margins: { top: 80, bottom: 80, left: 120, right: 120 },
              borders: makeCellBorders('E2E8F0'),
              children: pair
                ? [
                    new Paragraph({
                      bidirectional: true,
                      alignment: AlignmentType.START,
                      spacing: { line: lineSpacing },
                      children: [
                        rtlRun(`${pair[0]}: `, {
                          font,
                          sizeHalfPt: baseHalfPt - 1,
                          bold: true,
                          color: '334155',
                        }),
                        rtlRun(pair[1], {
                          font,
                          sizeHalfPt: baseHalfPt - 1,
                          color: '0F172A',
                        }),
                      ],
                    }),
                  ]
                : [new Paragraph({ children: [] })],
            });
          rows.push(
            new TableRow({
              children: [makeInfoCell(leftPair), makeInfoCell(rightPair)],
            })
          );
        }

        bodyChildren.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            visuallyRightToLeft: true,
            layout: TableLayoutType.FIXED,
            rows,
          }),
          new Paragraph({ spacing: { before: 80, after: 0 }, children: [] })
        );
      }
    }

    if (section.id === 'attendees' && data.attendees.length > 0) {
      const presentList = data.attendees
        .filter((a) => a.status === 'present' || (!a.status && a.present !== false))
        .map((a) => (a.name || a.email || '').trim())
        .filter(Boolean)
        .join('، ');
      const lateList = data.attendees
        .filter((a) => a.status === 'late')
        .map((a) => (a.name || a.email || '').trim())
        .filter(Boolean)
        .join('، ');
      const absentList = data.attendees
        .filter((a) => a.status === 'absent' || (!a.status && a.present === false))
        .map((a) => (a.name || a.email || '').trim())
        .filter(Boolean)
        .join('، ');

      const stripRows: TableRow[] = [];
      if (presentList) {
        stripRows.push(
          new TableRow({
            children: [
              new TableCell({
                width: { size: 100, type: WidthType.PERCENTAGE },
                shading: { fill: 'F8FAFC', type: ShadingType.CLEAR },
                margins: { top: 40, bottom: 40, left: 100, right: 100 },
                borders: makeCellBorders('E2E8F0'),
                children: [
                  new Paragraph({
                    bidirectional: true,
                    alignment: AlignmentType.START,
                    spacing: { after: 0, line: 280 },
                    children: [
                      rtlRun('حاضرین: ', {
                        font,
                        sizeHalfPt: Math.max(16, baseHalfPt - 2),
                        bold: true,
                        color: '0F172A',
                      }),
                      rtlRun(presentList, {
                        font,
                        sizeHalfPt: Math.max(16, baseHalfPt - 2),
                        color: '1E293B',
                      }),
                    ],
                  }),
                ],
              }),
            ],
          })
        );
      }
      if (lateList) {
        stripRows.push(
          new TableRow({
            children: [
              new TableCell({
                width: { size: 100, type: WidthType.PERCENTAGE },
                shading: { fill: 'F8FAFC', type: ShadingType.CLEAR },
                margins: { top: 40, bottom: 40, left: 100, right: 100 },
                borders: makeCellBorders('E2E8F0'),
                children: [
                  new Paragraph({
                    bidirectional: true,
                    alignment: AlignmentType.START,
                    spacing: { after: 0, line: 280 },
                    children: [
                      rtlRun('با تأخیر: ', {
                        font,
                        sizeHalfPt: Math.max(16, baseHalfPt - 2),
                        bold: true,
                        color: 'B45309',
                      }),
                      rtlRun(lateList, {
                        font,
                        sizeHalfPt: Math.max(16, baseHalfPt - 2),
                        color: '334155',
                      }),
                    ],
                  }),
                ],
              }),
            ],
          })
        );
      }
      if (absentList) {
        stripRows.push(
          new TableRow({
            children: [
              new TableCell({
                width: { size: 100, type: WidthType.PERCENTAGE },
                shading: { fill: 'F8FAFC', type: ShadingType.CLEAR },
                margins: { top: 40, bottom: 40, left: 100, right: 100 },
                borders: makeCellBorders('E2E8F0'),
                children: [
                  new Paragraph({
                    bidirectional: true,
                    alignment: AlignmentType.START,
                    spacing: { after: 0, line: 280 },
                    children: [
                      rtlRun('غایبین: ', {
                        font,
                        sizeHalfPt: Math.max(16, baseHalfPt - 2),
                        bold: true,
                        color: '991B1B',
                      }),
                      rtlRun(absentList, {
                        font,
                        sizeHalfPt: Math.max(16, baseHalfPt - 2),
                        color: '334155',
                      }),
                    ],
                  }),
                ],
              }),
            ],
          })
        );
      }

      if (stripRows.length > 0) {
        bodyChildren.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            visuallyRightToLeft: true,
            layout: TableLayoutType.FIXED,
            rows: stripRows,
          }),
          new Paragraph({ spacing: { before: 60, after: 0 }, children: [] })
        );
      }
    }

    if (section.id === 'agenda' && data.agendaItems.length > 0) {
      bodyChildren.push(makeSectionHeading('دستور جلسه'));
      data.agendaItems.forEach((item, idx) => {
        bodyChildren.push(
          new Paragraph({
            bidirectional: true,
            alignment: AlignmentType.START,
            spacing: { after: 60, line: lineSpacing },
            indent: { start: 180 },
            children: [
              rtlRun(`${idx + 1}. `, {
                font,
                sizeHalfPt: baseHalfPt,
                bold: true,
                color: accent,
              }),
              rtlRun(item.text, {
                font,
                sizeHalfPt: baseHalfPt,
                color: '0F172A',
              }),
            ],
          })
        );
      });
    }

    if (section.id === 'summary' && data.summary.trim()) {
      bodyChildren.push(makeSectionHeading('شرح مذاکرات و گزارش مباحث'));
      const lines = data.summary.split(/\r?\n/);
      lines.forEach((line) => {
        const trimmedEnd = line.replace(/\s+$/, '');
        if (!trimmedEnd.trim()) {
          return;
        }
        bodyChildren.push(
          new Paragraph({
            bidirectional: true,
            alignment: AlignmentType.START,
            spacing: { after: 80, line: lineSpacing },
            children: [
              rtlRun(trimmedEnd, {
                font,
                sizeHalfPt: baseHalfPt,
                color: '1E293B',
              }),
            ],
          })
        );
      });
    }

    if (section.id === 'resolutions' && data.resolutions.length > 0) {
      bodyChildren.push(makeSectionHeading('مصوبات'));
      data.resolutions.forEach((item, idx) => {
        bodyChildren.push(
          new Paragraph({
            bidirectional: true,
            alignment: AlignmentType.START,
            spacing: { after: 60, line: lineSpacing },
            indent: { start: 180 },
            children: [
              rtlRun(`${idx + 1}. `, {
                font,
                sizeHalfPt: baseHalfPt,
                bold: true,
                color: accent,
              }),
              rtlRun(item.text, {
                font,
                sizeHalfPt: baseHalfPt,
                color: '0F172A',
              }),
            ],
          })
        );
      });
    }

    if (section.id === 'decisions' && data.decisions.length > 0) {
      bodyChildren.push(makeSectionHeading('پیگیری اقدامات'));
      const headerRow = new TableRow({
        tableHeader: true,
        children: [
          ['ردیف', 8],
          ['شرح اقدام اجرایی', 48],
          ['مسئول پیگیری', 18],
          ['مهلت انجام', 14],
          ['وضعیت', 12],
        ].map(
          ([label, pct]) =>
            new TableCell({
              width: { size: Number(pct), type: WidthType.PERCENTAGE },
              shading: { fill: accent, type: ShadingType.CLEAR },
              margins: { top: 90, bottom: 90, left: 90, right: 90 },
              borders: makeCellBorders(accent),
              children: [
                new Paragraph({
                  bidirectional: true,
                  alignment: AlignmentType.CENTER,
                  children: [
                    rtlRun(String(label), {
                      font,
                      sizeHalfPt: baseHalfPt - 1,
                      bold: true,
                      color: 'FFFFFF',
                    }),
                  ],
                }),
              ],
            })
        ),
      });

      const decisionRows = data.decisions.map(
        (dec, idx) =>
          new TableRow({
            children: [
              String(idx + 1),
              dec.title,
              dec.owner || '—',
              dec.deadline || '—',
              dec.status,
            ].map(
              (val, colIdx) =>
                new TableCell({
                  shading:
                    idx % 2 === 1
                      ? { fill: 'F8FAFC', type: ShadingType.CLEAR }
                      : undefined,
                  margins: { top: 80, bottom: 80, left: 90, right: 90 },
                  borders: makeCellBorders('CBD5E1'),
                  children: [
                    new Paragraph({
                      bidirectional: true,
                      alignment: colIdx === 1 ? AlignmentType.START : AlignmentType.CENTER,
                      spacing: { line: lineSpacing },
                      children: [
                        rtlRun(val, {
                          font,
                          sizeHalfPt: baseHalfPt - 1,
                          bold: colIdx === 0,
                          color: '0F172A',
                        }),
                      ],
                    }),
                  ],
                })
            ),
          })
      );

      bodyChildren.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          visuallyRightToLeft: true,
          layout: TableLayoutType.FIXED,
          rows: [headerRow, ...decisionRows],
        })
      );
    }

    if (section.id === 'nextMeeting' && data.nextMeeting.trim()) {
      bodyChildren.push(makeSectionHeading('جلسه بعدی و توضیحات تکمیلی'));
      bodyChildren.push(
        new Paragraph({
          bidirectional: true,
          alignment: AlignmentType.START,
          spacing: { after: 120, line: lineSpacing },
          children: [
            rtlRun(data.nextMeeting.trim(), {
              font,
              sizeHalfPt: baseHalfPt,
              color: '1E293B',
            }),
          ],
        })
      );
    }

    if (section.id === 'signatories') {
      const signatoryAttendees = (data.attendees || []).filter(
        (a) => a.isSignatory && a.status !== 'absent' && a.present !== false
      );
      const resolvedSignatories =
        signatoryAttendees.length > 0
          ? signatoryAttendees.map((a) => ({ id: a.id, name: a.name, role: a.role, email: a.email }))
          : (data.signatories || []).filter((s: { name?: string; email?: string }) => {
              const attMatch = (data.attendees || []).find(
                (at) => at.email && s.email && normalizeEmail(at.email) === normalizeEmail(s.email)
              );
              return !attMatch || (attMatch.status !== 'absent' && attMatch.present !== false);
            });

      if (resolvedSignatories.length > 0) {
        bodyChildren.push(makeSectionHeading('امضاکنندگان و تایید نهایی'));
        const cols = config.signatureColumns;
        const sigRows: TableRow[] = [];
        for (let i = 0; i < resolvedSignatories.length; i += cols) {
          const chunk = resolvedSignatories.slice(i, i + cols);
          while (chunk.length < cols) {
            chunk.push({ id: `empty-${i}-${chunk.length}`, name: '', role: '' });
          }
          sigRows.push(
            new TableRow({
              children: chunk.map((sig) => {
                const sigEmail = normalizeEmail(sig.email || '');
                const sigNameNorm = toPersianDigits(sig.name || '').replace(/\s+/g, ' ').trim();
                const matchedApproval =
                  approvals && sig.name
                    ? approvals.find((a) => {
                        if (sigEmail && a.email === sigEmail) return true;
                        const appNameNorm = toPersianDigits(a.name || '').replace(/\s+/g, ' ').trim();
                        return Boolean(sigNameNorm && appNameNorm && appNameNorm === sigNameNorm);
                      })
                    : undefined;

                const statusText = approvals
                  ? matchedApproval
                    ? `تایید شده${matchedApproval.approvedAtLabel ? ` (${matchedApproval.approvedAtLabel})` : ''}`
                    : 'منتظر تایید'
                  : 'محل امضا';

                return new TableCell({
                  width: { size: Math.floor(100 / cols), type: WidthType.PERCENTAGE },
                  borders: sig.name
                    ? makeCellBorders('E2E8F0')
                    : NO_BORDERS,
                  margins: { top: 100, bottom: 260, left: 100, right: 100 },
                  children: sig.name
                    ? [
                        new Paragraph({
                          bidirectional: true,
                          alignment: AlignmentType.CENTER,
                          spacing: { after: 40 },
                          children: [
                            rtlRun(sig.name, {
                              font,
                              sizeHalfPt: baseHalfPt - 1,
                              bold: true,
                              color: '0F172A',
                            }),
                          ],
                        }),
                        new Paragraph({
                          bidirectional: true,
                          alignment: AlignmentType.CENTER,
                          spacing: { after: 180 },
                          children: [
                            rtlRun(sig.role || '', {
                              font,
                              sizeHalfPt: baseHalfPt - 3,
                              color: '64748B',
                            }),
                          ],
                        }),
                        new Paragraph({
                          bidirectional: true,
                          alignment: AlignmentType.CENTER,
                          children: [
                            rtlRun(statusText, {
                              font,
                              sizeHalfPt: baseHalfPt - 4,
                              bold: Boolean(matchedApproval),
                              color: matchedApproval
                                ? '047857'
                                : approvals
                                  ? 'B45309'
                                  : '94A3B8',
                            }),
                          ],
                        }),
                      ]
                    : [new Paragraph({ children: [] })],
                });
              }),
            })
          );
        }

        bodyChildren.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            visuallyRightToLeft: true,
            layout: TableLayoutType.FIXED,
            rows: sigRows,
          })
        );

        if (approvals && resolvedSignatories.length > 0) {
          const approvedCount = resolvedSignatories.filter((sig) => {
            const sigEmail = normalizeEmail(sig.email || '');
            const sigNameNorm = toPersianDigits(sig.name || '').replace(/\s+/g, ' ').trim();
            return approvals.find((a) => {
              if (sigEmail && a.email === sigEmail) return true;
              const appNameNorm = toPersianDigits(a.name || '').replace(/\s+/g, ' ').trim();
              return Boolean(sigNameNorm && appNameNorm && appNameNorm === sigNameNorm);
            });
          }).length;

          bodyChildren.push(
            new Paragraph({
              bidirectional: true,
              alignment: AlignmentType.RIGHT,
              spacing: { before: 140, after: 120 },
              children: [
                rtlRun(`وضعیت تاییدیه ها: ${toPersianDigits(approvedCount)} از ${toPersianDigits(resolvedSignatories.length)} نفر تایید کرده‌اند (نسخه به‌روزرسانی‌شده پس از تغییرات)`, {
                  font,
                  sizeHalfPt: baseHalfPt - 3,
                  color: '475569',
                  italics: true,
                }),
              ],
            })
          );
        }
      }
    }
  }

  const borderStyle =
    config.pageBorder === 'double'
      ? BorderStyle.DOUBLE
      : config.pageBorder === 'single'
        ? BorderStyle.SINGLE
        : BorderStyle.NONE;

  const pageBorders =
    config.pageBorder === 'none'
      ? undefined
      : {
          pageBorders: {
            offsetFrom: PageBorderOffsetFrom.PAGE,
          },
          pageBorderTop: {
            style: borderStyle,
            size: config.pageBorder === 'double' ? 6 : 8,
            space: 18,
            color: accent,
          },
          pageBorderBottom: {
            style: borderStyle,
            size: config.pageBorder === 'double' ? 6 : 8,
            space: 18,
            color: accent,
          },
          pageBorderLeft: {
            style: borderStyle,
            size: config.pageBorder === 'double' ? 6 : 8,
            space: 18,
            color: accent,
          },
          pageBorderRight: {
            style: borderStyle,
            size: config.pageBorder === 'double' ? 6 : 8,
            space: 18,
            color: accent,
          },
        };

  const footerChildren: Paragraph[] = [];
  {
    const runs: TextRun[] = [];
    if (config.footerText.trim()) {
      runs.push(
        rtlRun(config.footerText.trim(), {
          font,
          sizeHalfPt: 16,
          color: '64748B',
        })
      );
      runs.push(rtlRun('   |   صفحه ', { font, sizeHalfPt: 16, color: '64748B' }));
    } else {
      runs.push(rtlRun('صفحه ', { font, sizeHalfPt: 16, color: '64748B' }));
    }
    runs.push(
      new TextRun({
        children: [PageNumber.CURRENT],
        font: {
          name: font,
          cs: font,
          ascii: font,
          hAnsi: font,
        },
        size: 16,
        color: '475569',
        rightToLeft: true,
        language: { bidirectional: 'fa-IR' },
      })
    );
    runs.push(rtlRun(' از ', { font, sizeHalfPt: 16, color: '64748B' }));
    runs.push(
      new TextRun({
        children: [PageNumber.TOTAL_PAGES],
        font: {
          name: font,
          cs: font,
          ascii: font,
          hAnsi: font,
        },
        size: 16,
        color: '475569',
        rightToLeft: true,
        language: { bidirectional: 'fa-IR' },
      })
    );
    footerChildren.push(
      new Paragraph({
        bidirectional: true,
        alignment: AlignmentType.CENTER,
        border: {
          top: { style: BorderStyle.SINGLE, size: 4, color: 'E2E8F0', space: 6 },
        },
        children: runs,
      })
    );
  }

  const doc = new Document({
    creator: toPersianDigits(config.organizationName || 'صورت‌جلسه‌ساز حرفه‌ای'),
    title: toPersianDigits(data.title || 'صورت‌جلسه'),
    sections: [
      {
        properties: {
          page: {
            size: {
              width: convertMillimetersToTwip(pageMm.width),
              height: convertMillimetersToTwip(pageMm.height),
            },
            margin: {
              top: convertMillimetersToTwip(marginMm),
              bottom: convertMillimetersToTwip(marginMm),
              left: convertMillimetersToTwip(marginMm),
              right: convertMillimetersToTwip(marginMm),
            },
            borders: pageBorders,
          },
        },
        headers: {
          default: new Header({
            children: [],
          }),
        },
        footers: {
          default: new Footer({
            children: footerChildren,
          }),
        },
        children: bodyChildren,
      },
    ],
  });

  return Packer.toBlob(doc);
}
