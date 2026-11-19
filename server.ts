import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import { generateMinutesPdfBuffer } from './server/pdfGenerator.ts';
import type {
  MeetingMinutesData,
  MinutesApproval,
  TemplateConfig,
} from './src/types/minutes.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('کلید API جمنای (GEMINI_API_KEY) در تنظیمات سرور تعریف نشده است.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

function toPersianDigitsServer(input: unknown): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/[0-9]/g, (d) => PERSIAN_DIGITS[Number(d)])
    .replace(/[٠-٩]/g, (d) => PERSIAN_DIGITS[d.charCodeAt(0) - 0x0660]);
}

function normalizeAnyStringsToPersian<T>(value: T): T {
  if (typeof value === 'string') {
    return toPersianDigitsServer(value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeAnyStringsToPersian(item)) as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = normalizeAnyStringsToPersian(v);
    }
    return out as T;
  }
  return value;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/parse-minutes', async (req, res) => {
    try {
      const rawText = typeof req.body?.rawText === 'string' ? req.body.rawText.trim() : '';
      const organizationHint =
        typeof req.body?.organizationName === 'string' ? req.body.organizationName.trim() : '';
      const targetSections: string[] = Array.isArray(req.body?.targetSections)
        ? req.body.targetSections.filter((s: unknown): s is string => typeof s === 'string')
        : [];

      if (!rawText || rawText.length < 5) {
        res.status(400).json({
          error: 'لطفاً متن یا یادداشت‌های خام صورت‌جلسه را با جزئیات کافی وارد کنید.',
        });
        return;
      }

      const sectionLabelsMap: Record<string, string> = {
        metadata: 'اطلاعات اصلی جلسه (عنوان، شماره، تاریخ، ساعت، مکان، رئیس و دبیر جلسه)',
        attendees: 'حاضرین، غایبین و امضاکنندگان (attendees و signatories)',
        agenda: 'دستور جلسه (agendaItems)',
        summary: 'شرح مذاکرات و گزارش‌ها (summary)',
        resolutions: 'مصوبات جلسه (resolutions)',
        decisions: 'جدول پیگیری اقدامات اجرایی (decisions)',
        nextMeeting: 'جلسه بعدی و توضیحات تکمیلی (nextMeeting)',
      };
      const selectedSectionDescriptions = targetSections
        .map((key) => sectionLabelsMap[key])
        .filter(Boolean);

      const ai = getAiClient();

      const systemInstruction = `شما یک دبیر جلسه حرفه‌ای و متخصص نگارش اداری و شرکتی به زبان فارسی هستید.
وظیفه شما تبدیل متن ورودی جلسه به ساختار دقیق و منظم صورت‌جلسه است.

قواعد بسیار مهم:
1. **شرح مذاکرات و گزارش‌ها (summary) را به هیچ وجه خلاصه یا کوتاه نکنید!**
   - اگر متن ورودی در بخش شرح و گزارش‌ها از قبل مرتب، بندبندی یا بولت‌بندی شده است، عین همان متن، بولت‌ها (• یا -) و تمام جزئیات آن را **بدون دست‌کاری و بدون حذف حتی یک جمله** در فیلد summary قرار دهید.
   - اگر متن ورودی نامنظم بود، تمام نکات، اعداد، گزارش‌ها و جملات را کامل و بدون تلخیص حفظ کنید و فقط خوانایی و چیدمان آن را مرتب کنید.
2. متن را با رسم‌الخط استاندارد فارسی بنویسید و **تمامی اعداد و ارقام (تاریخ، ساعت، شماره، مبالغ، درصدها، مهلت‌ها و شماره‌بندی‌ها) را حتماً با ارقام فارسی (۰ تا ۹) بنویسید.**
3. اگر تاریخ، شماره، رئیس یا دبیر جلسه در متن نیست، مقدار خالی "" بگذارید و هرگز اطلاعات خیالی نسازید.
4. بندهای دستور جلسه (agendaItems) را به صورت موارد شفاف استخراج کنید.
5. مصوبات جلسه (resolutions) را به عنوان بخش مجزا شامل تصمیمات قطعی و بندهای تصویب‌شده استخراج کنید و با شرح گزارش‌ها ادغام نکنید.
6. موارد پیگیری اقدامات (decisions) را به عنوان جدول اقدامات اجرایی با مسئول پیگیری و مهلت انجام (اگر ذکر شده) استخراج کنید. وضعیت هر اقدام فقط یکی از مقادیر "مصوب"، "در حال پیگیری" یا "نیاز به بررسی" باشد.
7. حاضرین و غایبین را با دقت تفکیک کنید (present: true برای حاضرین و present: false برای غایبین).
8. امضاکنندگان (signatories) را بر اساس افراد کلیدی یا حاضران جلسه فهرست کنید.${
        selectedSectionDescriptions.length > 0 && selectedSectionDescriptions.length < 7
          ? `\n9. **توجه ویژه به بخش‌های انتخابی کاربر**: کاربر فقط این بخش‌ها را برای استخراج هوشمند انتخاب کرده است: ${selectedSectionDescriptions.join(' ، ')}. بنابراین تمرکز اصلی استخراج را روی پر کردن دقیق همین بخش‌های انتخاب‌شده بگذارید و اگر متن ورودی صرفاً فهرست یا پاراگرافی مربوط به همین بخش‌های انتخاب‌شده است، تمام موارد آن را در همان بخش‌های انتخاب‌شده قرار دهید.`
          : ''
      }${
        organizationHint ? `\nنام سازمان کاربر: ${organizationHint}` : ''
      }`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `متن صورت‌جلسه جهت تبدیل به ساختار استاندارد (بدون خلاصه‌سازی شرح و گزارش‌ها، با تفکیک مصوبات از پیگیری اقدامات و تبدیل تمامی اعداد به فارسی):\n\n${rawText}`,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING, description: 'عنوان رسمی جلسه' },
              documentNumber: { type: Type.STRING, description: 'شماره صورت‌جلسه در صورت وجود' },
              date: { type: Type.STRING, description: 'تاریخ برگزاری جلسه با اعداد فارسی' },
              startTime: { type: Type.STRING, description: 'ساعت شروع با اعداد فارسی' },
              endTime: { type: Type.STRING, description: 'ساعت پایان با اعداد فارسی' },
              location: { type: Type.STRING, description: 'مکان برگزاری یا لینک جلسه' },
              attachment: { type: Type.STRING, description: 'توضیح پیوست در صورت وجود' },
              chairperson: { type: Type.STRING, description: 'نام و سمت رئیس یا مدیر جلسه' },
              secretary: { type: Type.STRING, description: 'نام دبیر جلسه' },
              attendees: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    role: { type: Type.STRING },
                    present: { type: Type.BOOLEAN },
                  },
                  required: ['name', 'role', 'present'],
                },
              },
              agendaItems: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              summary: {
                type: Type.STRING,
                description:
                  'متن کامل شرح مذاکرات و گزارش‌ها بدون هیچ‌گونه خلاصه‌سازی. در صورت بولت‌دار یا مرتب بودن متن ورودی، عین همان متن و بولت‌ها بدون تغییر حفظ شود.',
              },
              resolutions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'بندهای مجزای مصوبات جلسه جدا از شرح گزارش و جدا از جدول پیگیری اقدامات',
              },
              decisions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING, description: 'شرح اقدام اجرایی جهت پیگیری' },
                    owner: { type: Type.STRING, description: 'مسئول پیگیری' },
                    deadline: { type: Type.STRING, description: 'مهلت یا زمان انجام با اعداد فارسی' },
                    status: {
                      type: Type.STRING,
                      description: 'یکی از: مصوب، در حال پیگیری، نیاز به بررسی',
                    },
                  },
                  required: ['title', 'owner', 'deadline', 'status'],
                },
              },
              nextMeeting: {
                type: Type.STRING,
                description: 'اطلاعات جلسه آتی یا توضیحات تکمیلی در صورت وجود',
              },
              signatories: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    role: { type: Type.STRING },
                  },
                  required: ['name', 'role'],
                },
              },
            },
            required: [
              'title',
              'date',
              'attendees',
              'agendaItems',
              'summary',
              'resolutions',
              'decisions',
              'signatories',
            ],
          },
        },
      });

      const text = (response.text ?? '').trim();
      if (!text) {
        res.status(502).json({ error: 'پاسخ معتبری از سرویس هوش مصنوعی دریافت نشد.' });
        return;
      }

      const parsed = normalizeAnyStringsToPersian(JSON.parse(text));
      res.json({ data: parsed });
    } catch (err: unknown) {
      console.error('Error in /api/parse-minutes:', err);
      const message = err instanceof Error ? err.message : 'خطا در پردازش صورت‌جلسه';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/parse-actions', async (req, res) => {
    try {
      const rawText = typeof req.body?.rawText === 'string' ? req.body.rawText.trim() : '';
      if (!rawText || rawText.length < 3) {
        res.status(400).json({
          error: 'لطفاً متن اقدامات اجرایی مورد نظر برای تفکیک را وارد کنید.',
        });
        return;
      }

      const ai = getAiClient();

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `متن خام پیگیری اقدامات جهت استخراج و تفکیک به موارد مجزا:\n\n${rawText}`,
        config: {
          systemInstruction: `شما متخصص ساختاردهی اقدامات اجرایی صورت‌جلسات فارسی هستید.
متن ورودی شامل یک یا چند اقدام/وظیفه اجرایی است که ممکن است به‌صورت محاوره‌ای، پاراگراف یا بولت‌دار نوشته شده باشد.
وظیفه شما تفکیک دقیق هر اقدام به یک آیتم مجزا با فیلدهای:
- title: شرح شفاف و کامل اقدام اجرایی (بدون حذف جزئیات و با اعداد فارسی ۰ تا ۹)
- owner: نام یا سمت مسئول پیگیری (اگر در متن ذکر نشده "" بگذارید)
- deadline: مهلت یا تاریخ انجام با اعداد فارسی ۰ تا ۹ (اگر در متن ذکر نشده "" بگذارید)
- status: فقط یکی از مقادیر "مصوب"، "در حال پیگیری" یا "نیاز به بررسی" (پیش‌فرض: "مصوب")
تمامی اعداد در خروجی باید حتماً به فارسی (۰ تا ۹) تبدیل شوند.`,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING, description: 'شرح اقدام اجرایی' },
                owner: { type: Type.STRING, description: 'مسئول پیگیری' },
                deadline: { type: Type.STRING, description: 'مهلت انجام با اعداد فارسی' },
                status: {
                  type: Type.STRING,
                  description: 'یکی از: مصوب، در حال پیگیری، نیاز به بررسی',
                },
              },
              required: ['title', 'owner', 'deadline', 'status'],
            },
          },
        },
      });

      const text = (response.text ?? '').trim();
      if (!text) {
        res.status(502).json({ error: 'پاسخ معتبری از سرویس هوش مصنوعی دریافت نشد.' });
        return;
      }

      const items = normalizeAnyStringsToPersian(JSON.parse(text));
      res.json({ items });
    } catch (err: unknown) {
      console.error('Error in /api/parse-actions:', err);
      const message = err instanceof Error ? err.message : 'خطا در تفکیک اقدامات اجرایی';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/analyze-minutes', async (req, res) => {
    try {
      const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
      const currentJalaliDate =
        typeof req.body?.currentJalaliDate === 'string' ? req.body.currentJalaliDate.trim() : '';
      const currentIsoDate =
        typeof req.body?.currentIsoDate === 'string' ? req.body.currentIsoDate.trim() : '';

      interface SourceDecisionInput {
        title?: string;
        owner?: string;
        deadline?: string;
        status?: string;
      }
      interface SourceInput {
        id?: string;
        title?: string;
        date?: string;
        status?: string;
        groupName?: string;
        chairperson?: string;
        secretary?: string;
        createdAtLabel?: string;
        closedAtLabel?: string;
        attendees?: string[];
        agendaItems?: string[];
        summary?: string;
        resolutions?: string[];
        decisions?: SourceDecisionInput[];
      }

      const rawSources: SourceInput[] = Array.isArray(req.body?.sources) ? req.body.sources : [];
      const history: Array<{ role: 'user' | 'model'; text: string }> = Array.isArray(
        req.body?.history
      )
        ? req.body.history.slice(-6)
        : [];

      if (!question || question.length < 2) {
        res.status(400).json({
          error: 'لطفاً پرسش خود را درباره صورت‌جلسات انتخاب‌شده وارد کنید.',
        });
        return;
      }

      if (rawSources.length === 0) {
        res.status(400).json({
          error: 'هیچ صورت‌جلسه‌ای به عنوان منبع انتخاب نشده است. حداقل یک صورت‌جلسه را تیک بزنید.',
        });
        return;
      }

      const cleanSources = rawSources.slice(0, 60).map((s, idx) => {
        const id = typeof s.id === 'string' && s.id.trim() ? s.id.trim() : `source-${idx + 1}`;
        const title = toPersianDigitsServer(typeof s.title === 'string' ? s.title.trim() : 'بدون عنوان');
        const date = toPersianDigitsServer(typeof s.date === 'string' ? s.date.trim() : '');
        const status = s.status === 'closed' ? 'بسته شده (نهایی)' : 'باز';
        const groupName = toPersianDigitsServer(typeof s.groupName === 'string' ? s.groupName.trim() : '');
        const chairperson = toPersianDigitsServer(typeof s.chairperson === 'string' ? s.chairperson.trim() : '');
        const secretary = toPersianDigitsServer(typeof s.secretary === 'string' ? s.secretary.trim() : '');
        const attendees = Array.isArray(s.attendees)
          ? s.attendees.map((a) => toPersianDigitsServer(a)).filter(Boolean)
          : [];
        const agendaItems = Array.isArray(s.agendaItems)
          ? s.agendaItems.map((a) => toPersianDigitsServer(a)).filter(Boolean)
          : [];
        const summary = toPersianDigitsServer(
          typeof s.summary === 'string' ? s.summary.slice(0, 8000) : ''
        );
        const resolutions = Array.isArray(s.resolutions)
          ? s.resolutions.map((r) => toPersianDigitsServer(r)).filter(Boolean)
          : [];
        const decisions = Array.isArray(s.decisions)
          ? s.decisions.map((d) => ({
              title: toPersianDigitsServer(d.title || ''),
              owner: toPersianDigitsServer(d.owner || ''),
              deadline: toPersianDigitsServer(d.deadline || ''),
              status: toPersianDigitsServer(d.status || ''),
            }))
          : [];

        return {
          id,
          title,
          date,
          status,
          groupName,
          chairperson,
          secretary,
          createdAtLabel: toPersianDigitsServer(s.createdAtLabel || ''),
          closedAtLabel: toPersianDigitsServer(s.closedAtLabel || ''),
          attendees,
          agendaItems,
          summary,
          resolutions,
          decisions,
        };
      });

      const validSourceMap = new Map(cleanSources.map((s) => [s.id, s]));

      const formattedSourcesText = cleanSources
        .map((s, idx) => {
          const lines = [
            `=== منبع شماره ${toPersianDigitsServer(String(idx + 1))} ===`,
            `شناسه منبع (minutesId): ${s.id}`,
            `عنوان صورت‌جلسه: ${s.title}`,
            `تاریخ جلسه: ${s.date || 'نامشخص'}`,
            `وضعیت: ${s.status}`,
            s.groupName ? `گروه: ${s.groupName}` : '',
            s.chairperson ? `رئیس جلسه: ${s.chairperson}` : '',
            s.secretary ? `دبیر جلسه: ${s.secretary}` : '',
            s.attendees.length > 0 ? `حاضرین و غایبین: ${s.attendees.join('، ')}` : '',
            s.agendaItems.length > 0
              ? `دستور جلسه:\n${s.agendaItems.map((a, i) => `  ${toPersianDigitsServer(String(i + 1))}. ${a}`).join('\n')}`
              : '',
            s.summary ? `شرح مذاکرات و گزارش‌ها:\n${s.summary}` : '',
            s.resolutions.length > 0
              ? `مصوبات:\n${s.resolutions.map((r, i) => `  ${toPersianDigitsServer(String(i + 1))}. ${r}`).join('\n')}`
              : '',
            s.decisions.length > 0
              ? `پیگیری اقدامات:\n${s.decisions
                  .map(
                    (d, i) =>
                      `  ${toPersianDigitsServer(String(i + 1))}. ${d.title}${d.owner ? ` | مسئول: ${d.owner}` : ''}${d.deadline ? ` | مهلت: ${d.deadline}` : ''}${d.status ? ` | وضعیت: ${d.status}` : ''}`
                  )
                  .join('\n')}`
              : '',
          ].filter(Boolean);
          return lines.join('\n');
        })
        .join('\n\n------------------------------\n\n');

      const historyText =
        history.length > 0
          ? `تاریخچه کوتاه گفت‌وگو:\n${history
              .map(
                (h) =>
                  `${h.role === 'user' ? 'کاربر' : 'تحلیلگر'}: ${toPersianDigitsServer(h.text.slice(0, 1200))}`
              )
              .join('\n')}\n\n`
          : '';

      const systemInstruction = `شما یک تحلیل‌گر دقیق صورت‌جلسات سازمانی (مشابه NotebookLM) هستید و فقط و منحصراً بر اساس اسناد ارائه‌شده به پرسش‌ها پاسخ می‌دهید.

قوانین قطعی و بدون استثنا:
1. منبع حقیقت فقط همین صورت‌جلسات انتخاب‌شده هستند. به هیچ عنوان از دانش عمومی، حدس و گمان یا اطلاعات خارج از متن صورت‌جلسات استفاده نکنید (Zero Hallucination).
2. اگر پاسخی در صورت‌جلسات انتخاب‌شده وجود ندارد یا داده‌ها برای پاسخ قطعی کافی نیستند، مقدار foundInSources را false بگذارید و دقیقاً این جمله را در answer بنویسید (و در صورت امکان توضیح دهید کدام بخش‌ها بررسی شدند): «در صورت‌جلسات انتخاب‌شده اطلاعاتی درباره این موضوع یافت نشد.»
3. تاریخ امروز شمسی ${toPersianDigitsServer(currentJalaliDate || 'نامشخص')} (معادل میلادی ${currentIsoDate || 'نامشخص'}) است. اگر کاربر بازه زمانی پرسید (مثلاً «در دو ماه اخیر»، «ماه گذشته»، «امسال»)، فقط صورت‌جلساتی را شمارش و تحلیل کنید که تاریخ جلسه آن‌ها در همان بازه زمانی نسبت به تاریخ امروز قرار دارد و تاریخ دقیق هر مورد را ذکر کنید.
4. برای شمارش مصوبات، اقدامات یا موضوعات، تک‌تک موارد مرتبط را از منابع بشمارید و نام صورت‌جلسه و تاریخ هر کدام را صریحاً ذکر کنید تا قابل راستی‌آزمایی باشد.
5. اگر کاربر درباره «پیگیری‌های معوق» یا مهلت گذشته پرسید، تاریخ مهلت هر اقدام در بخش «پیگیری اقدامات» را با تاریخ امروز شمسی (${toPersianDigitsServer(currentJalaliDate || 'نامشخص')}) مقایسه کنید، موارد دارای مهلت گذشته یا وضعیت «در حال پیگیری / نیاز به بررسی» را همراه با مسئول پیگیری و منبع فهرست کنید، و اگر مورد معوقی وجود ندارد صریحاً بنویسید که پیگیری معوقی در منابع انتخاب‌شده یافت نشد (و foundInSources را true بگذارید).
6. اگر کاربر درباره «تناقض» یا تعارض بین سورس‌ها پرسید، مفاد مصوبات، تاریخ‌ها، اعداد، مهلت‌ها و مسئولین پیگیری را در تمام منابع انتخاب‌شده با هم مقایسه کنید و تناقض‌های واقعی را با ذکر دقیق دو یا چند منبع متعارض بیان کنید؛ اگر منابع با هم سازگار بودند، صریحاً بنویسید تناقضی در صورت‌جلسات انتخاب‌شده مشاهده نشد (و foundInSources را true بگذارید).
7. تمام اعداد، ارقام، تاریخ‌ها و شمارش‌ها در answer و citations باید حتماً با ارقام فارسی (۰ تا ۹) نوشته شوند.
8. در فیلد citations، فقط شناسه‌های دقیق minutesId از فهرست منابع ارائه‌شده را برگردانید که مستقیم برای پاسخ استفاده شده‌اند، همراه با title، date و یک excerpt کوتاه و دقیق از متن همان صورت‌جلسه.`;

      const ai = getAiClient();

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `${historyText}منابع انتخاب‌شده (${toPersianDigitsServer(String(cleanSources.length))} صورت‌جلسه):\n\n${formattedSourcesText}\n\n==============================\nپرسش کاربر:\n${question}`,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              answer: {
                type: Type.STRING,
                description:
                  'پاسخ دقیق، مستند و ساختاری به زبان فارسی با اعداد فارسی ۰ تا ۹، همراه با استناد شفاف به عنوان و تاریخ صورت‌جلسات',
              },
              foundInSources: {
                type: Type.BOOLEAN,
                description: 'آیا پاسخ به طور مستقیم از متن صورت‌جلسات انتخاب‌شده به دست آمده است؟',
              },
              citations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    minutesId: {
                      type: Type.STRING,
                      description: 'شناسه دقیق minutesId منبع مطابق متن ورودی',
                    },
                    title: { type: Type.STRING, description: 'عنوان صورت‌جلسه استنادشده' },
                    date: { type: Type.STRING, description: 'تاریخ صورت‌جلسه با اعداد فارسی' },
                    excerpt: {
                      type: Type.STRING,
                      description: 'جمله یا خلاصه دقیق مستند از همان صورت‌جلسه با اعداد فارسی',
                    },
                  },
                  required: ['minutesId', 'title', 'date', 'excerpt'],
                },
              },
            },
            required: ['answer', 'foundInSources', 'citations'],
          },
        },
      });

      const text = (response.text ?? '').trim();
      if (!text) {
        res.status(502).json({ error: 'پاسخ معتبری از سرویس تحلیل دریافت نشد.' });
        return;
      }

      const rawResult = JSON.parse(text) as {
        answer?: string;
        foundInSources?: boolean;
        citations?: Array<{
          minutesId?: string;
          title?: string;
          date?: string;
          excerpt?: string;
        }>;
      };

      const safeCitations = Array.isArray(rawResult.citations)
        ? rawResult.citations
            .map((c) => {
              const rawId = typeof c.minutesId === 'string' ? c.minutesId.trim() : '';
              const matched = validSourceMap.get(rawId);
              return {
                minutesId: matched ? matched.id : rawId,
                title: toPersianDigitsServer(c.title || matched?.title || 'صورت‌جلسه'),
                date: toPersianDigitsServer(c.date || matched?.date || ''),
                excerpt: toPersianDigitsServer(c.excerpt || ''),
              };
            })
            .filter((c) => c.minutesId && validSourceMap.has(c.minutesId))
        : [];

      res.json({
        answer: toPersianDigitsServer(
          rawResult.answer || 'در صورت‌جلسات انتخاب‌شده اطلاعاتی درباره این موضوع یافت نشد.'
        ),
        foundInSources: Boolean(rawResult.foundInSources),
        citations: safeCitations,
      });
    } catch (err: unknown) {
      console.error('Error in /api/analyze-minutes:', err);
      const message = err instanceof Error ? err.message : 'خطا در تحلیل صورت‌جلسات';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/export-pdf', async (req, res) => {
    try {
      const data = req.body?.data as MeetingMinutesData | undefined;
      const config = req.body?.config as TemplateConfig | undefined;
      const approvals = Array.isArray(req.body?.approvals)
        ? (req.body.approvals as MinutesApproval[])
        : undefined;
      const rawFileName =
        typeof req.body?.fileName === 'string' && req.body.fileName.trim()
          ? req.body.fileName.trim()
          : data?.title || 'صورت-جلسه';

      if (!data || !config) {
        res.status(400).json({ error: 'اطلاعات صورت‌جلسه یا تنظیمات قالب ارسال نشده است.' });
        return;
      }

      const pdfBuffer = await generateMinutesPdfBuffer(data, config, approvals);
      const safeTitle = toPersianDigitsServer(rawFileName)
        .replace(/[\\/:*?"<>|]/g, '')
        .trim()
        .slice(0, 60) || 'minutes';
      const encodedName = encodeURIComponent(`${safeTitle}.pdf`);

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="minutes.pdf"; filename*=UTF-8''${encodedName}`
      );
      res.setHeader('Content-Length', String(pdfBuffer.length));
      res.send(pdfBuffer);
    } catch (err: unknown) {
      console.error('Error in /api/export-pdf:', err);
      const message =
        err instanceof Error ? err.message : 'خطا در تولید فایل PDF در سرور';
      res.status(500).json({ error: message });
    }
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
