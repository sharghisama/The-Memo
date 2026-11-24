import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

export interface ApiHandlerResult {
  status: number;
  body: Record<string, unknown>;
}

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

export function toPersianDigitsServer(input: unknown): string {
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

function createAiClient(apiKey: string | undefined, apiVersion?: string): GoogleGenAI {
  const key = (apiKey || '').trim();
  if (!key) {
    throw new Error('کلید API جمنای (GEMINI_API_KEY) در تنظیمات سرور تعریف نشده است.');
  }
  return new GoogleGenAI({
    apiKey: key,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function parseModelJson<T>(rawText: string): T {
  const trimmed = rawText.trim();
  const unwrapped = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(unwrapped) as T;
  } catch {
    const firstBrace = unwrapped.indexOf('{');
    const firstBracket = unwrapped.indexOf('[');
    const startIdx =
      firstBrace === -1
        ? firstBracket
        : firstBracket === -1
          ? firstBrace
          : Math.min(firstBrace, firstBracket);
    const lastBrace = unwrapped.lastIndexOf('}');
    const lastBracket = unwrapped.lastIndexOf(']');
    const endIdx = Math.max(lastBrace, lastBracket);

    if (startIdx !== -1 && endIdx > startIdx) {
      return JSON.parse(unwrapped.slice(startIdx, endIdx + 1)) as T;
    }
    throw new Error('پاسخ دریافتی از سرویس هوش مصنوعی ساختار معتبر JSON نداشت. لطفاً دوباره تلاش کنید.');
  }
}

const PRIMARY_TEXT_MODEL = 'gemini-4-hydrogen';
const FALLBACK_TEXT_MODEL = 'gemini-3.1-flash-lite';

function extractErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err || '');
  }
}

function isTransientAiError(err: unknown): boolean {
  const msg = extractErrorMessage(err).toUpperCase();
  return (
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('HIGH DEMAND') ||
    msg.includes('OVERLOADED') ||
    msg.includes('DEADLINE_EXCEEDED') ||
    msg.includes('AI_REQUEST_TIMEOUT') ||
    msg.includes('504') ||
    msg.includes('502') ||
    msg.includes('500') ||
    msg.includes('INTERNAL') ||
    msg.includes('ECONNRESET') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('FETCH FAILED')
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function nextWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error('AI_REQUEST_TIMEOUT'));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function resolveThinkingLevelForModel(model: string, requested: ThinkingLevel): ThinkingLevel {
  // gemini-4-* does not support ThinkingLevel.MINIMAL (returns 400)
  if (model.startsWith('gemini-4-') && requested === ThinkingLevel.MINIMAL) {
    return ThinkingLevel.LOW;
  }
  return requested;
}

async function generateTextWithModel(
  ai: GoogleGenAI,
  params: {
    model: string;
    contents: string;
    systemInstruction: string;
    thinkingLevel: ThinkingLevel;
    responseMimeType: string;
    responseSchema: Record<string, unknown>;
    totalTimeoutMs: number;
  }
): Promise<string> {
  const effectiveThinkingLevel = resolveThinkingLevelForModel(params.model, params.thinkingLevel);
  const response = await nextWithTimeout(
    ai.models.generateContent({
      model: params.model,
      contents: params.contents,
      config: {
        systemInstruction: params.systemInstruction,
        thinkingConfig: { thinkingLevel: effectiveThinkingLevel },
        responseMimeType: params.responseMimeType,
        responseSchema: params.responseSchema,
      },
    }),
    params.totalTimeoutMs
  );
  return response.text ?? '';
}

async function generateContentWithFallback(
  ai: GoogleGenAI,
  options: {
    contents: string;
    systemInstruction: string;
    thinkingLevel: ThinkingLevel;
    responseMimeType: string;
    responseSchema: Record<string, unknown>;
    firstChunkTimeoutMs?: number;
    idleChunkTimeoutMs?: number;
    totalTimeoutMs?: number;
  }
): Promise<{ text: string }> {
  const totalTimeoutMs = options.totalTimeoutMs ?? 90000;

  const attempts: Array<{ model: string; delayMs: number; timeoutMs: number }> = [
    { model: PRIMARY_TEXT_MODEL, delayMs: 0, timeoutMs: Math.min(totalTimeoutMs, 45000) },
    { model: FALLBACK_TEXT_MODEL, delayMs: 400, timeoutMs: Math.min(totalTimeoutMs, 45000) },
    { model: PRIMARY_TEXT_MODEL, delayMs: 1200, timeoutMs: Math.min(totalTimeoutMs, 45000) },
    { model: FALLBACK_TEXT_MODEL, delayMs: 2000, timeoutMs: Math.min(totalTimeoutMs, 45000) },
    { model: PRIMARY_TEXT_MODEL, delayMs: 3000, timeoutMs: Math.min(totalTimeoutMs, 45000) },
  ];

  let lastError: unknown;

  for (const attempt of attempts) {
    if (attempt.delayMs > 0) {
      await sleep(attempt.delayMs);
    }

    try {
      const text = await generateTextWithModel(ai, {
        model: attempt.model,
        contents: options.contents,
        systemInstruction: options.systemInstruction,
        thinkingLevel: options.thinkingLevel,
        responseMimeType: options.responseMimeType,
        responseSchema: options.responseSchema,
        totalTimeoutMs: attempt.timeoutMs,
      });

      if (!text.trim()) {
        throw new Error('EMPTY_MODEL_RESPONSE');
      }
      return { text };
    } catch (err: unknown) {
      lastError = err;
      const msg = extractErrorMessage(err);
      const upper = msg.toUpperCase();
      const canRetryOrFallback =
        isTransientAiError(err) ||
        msg.includes('EMPTY_MODEL_RESPONSE') ||
        upper.includes('NOT_FOUND') ||
        upper.includes('"CODE":404');
      console.warn(
        `AI attempt failed on model=${attempt.model}:`,
        msg.slice(0, 260)
      );
      if (!canRetryOrFallback) {
        throw err;
      }
    }
  }

  throw lastError;
}

function formatAiError(err: unknown, fallback: string): ApiHandlerResult {
  const rawMessage = extractErrorMessage(err) || fallback;
  const upper = rawMessage.toUpperCase();

  if (rawMessage.includes('GEMINI_API_KEY')) {
    return { status: 500, body: { error: rawMessage } };
  }
  if (
    upper.includes('API_KEY_INVALID') ||
    upper.includes('PERMISSION_DENIED') ||
    upper.includes('"CODE":403')
  ) {
    return {
      status: 403,
      body: {
        error:
          'کلید API جمنای معتبر نیست یا دسترسی لازم را ندارد. لطفاً کلید API را در بخش Settings > Secrets بررسی کنید.',
      },
    };
  }
  if (upper.includes('RESOURCE_EXHAUSTED') || upper.includes('429')) {
    return {
      status: 429,
      body: {
        error: 'سهمیه درخواست سرویس هوش مصنوعی موقتاً تکمیل شده است. لطفاً کمی بعد دوباره تلاش کنید.',
      },
    };
  }
  if (
    upper.includes('503') ||
    upper.includes('UNAVAILABLE') ||
    upper.includes('HIGH DEMAND') ||
    upper.includes('OVERLOADED') ||
    upper.includes('AI_REQUEST_TIMEOUT') ||
    upper.includes('DEADLINE_EXCEEDED')
  ) {
    return {
      status: 503,
      body: {
        error:
          'سرویس هوش مصنوعی در حال حاضر با ترافیک بالا یا تاخیر مواجه است. لطفاً چند لحظه دیگر دوباره تلاش کنید.',
      },
    };
  }
  if (upper.includes('NOT_FOUND') || upper.includes('"CODE":404')) {
    return {
      status: 502,
      body: {
        error: 'مدل هوش مصنوعی درخواست‌شده در دسترس نیست. لطفاً دوباره تلاش کنید.',
      },
    };
  }
  if (rawMessage.trim().startsWith('{') && rawMessage.trim().endsWith('}')) {
    return {
      status: 502,
      body: { error: `${fallback}. لطفاً چند لحظه دیگر دوباره تلاش کنید.` },
    };
  }
  return {
    status: 500,
    body: { error: rawMessage || fallback },
  };
}

export async function parseMinutesWithAi(
  reqBody: Record<string, unknown> | null | undefined,
  apiKey: string | undefined
): Promise<ApiHandlerResult> {
  try {
    const rawText = typeof reqBody?.rawText === 'string' ? reqBody.rawText.trim() : '';
    const organizationHint =
      typeof reqBody?.organizationName === 'string' ? reqBody.organizationName.trim() : '';
    const targetSections: string[] = Array.isArray(reqBody?.targetSections)
      ? reqBody.targetSections.filter((s: unknown): s is string => typeof s === 'string')
      : [];

    if (!rawText || rawText.length < 5) {
      return {
        status: 400,
        body: {
          error: 'لطفاً متن یا یادداشت‌های خام صورت‌جلسه را با جزئیات کافی وارد کنید.',
        },
      };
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

    const ai = createAiClient(apiKey);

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
    }${organizationHint ? `\nنام سازمان کاربر: ${organizationHint}` : ''}`;

    const response = await generateContentWithFallback(ai, {
      contents: `متن صورت‌جلسه جهت تبدیل به ساختار استاندارد (بدون خلاصه‌سازی شرح و گزارش‌ها، با تفکیک مصوبات از پیگیری اقدامات و تبدیل تمامی اعداد به فارسی):\n\n${rawText}`,
      systemInstruction,
      thinkingLevel: ThinkingLevel.LOW,
      responseMimeType: 'application/json',
      totalTimeoutMs: 90000,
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
    });

    const text = (response.text ?? '').trim();
    if (!text) {
      return {
        status: 502,
        body: { error: 'پاسخ معتبری از سرویس هوش مصنوعی دریافت نشد.' },
      };
    }

    const parsed = normalizeAnyStringsToPersian(parseModelJson<Record<string, unknown>>(text));
    return { status: 200, body: { data: parsed } };
  } catch (err: unknown) {
    console.error('Error in parseMinutesWithAi:', err);
    return formatAiError(err, 'خطا در پردازش صورت‌جلسه');
  }
}

export async function parseActionsWithAi(
  reqBody: Record<string, unknown> | null | undefined,
  apiKey: string | undefined
): Promise<ApiHandlerResult> {
  try {
    const rawText = typeof reqBody?.rawText === 'string' ? reqBody.rawText.trim() : '';
    if (!rawText || rawText.length < 3) {
      return {
        status: 400,
        body: {
          error: 'لطفاً متن اقدامات اجرایی مورد نظر برای تفکیک را وارد کنید.',
        },
      };
    }

    const ai = createAiClient(apiKey);

    const response = await generateContentWithFallback(ai, {
      contents: `متن خام پیگیری اقدامات جهت استخراج و تفکیک به موارد مجزا:\n\n${rawText}`,
      systemInstruction: `شما متخصص ساختاردهی اقدامات اجرایی صورت‌جلسات فارسی هستید.
متن ورودی شامل یک یا چند اقدام/وظیفه اجرایی است که ممکن است به‌صورت محاوره‌ای، پاراگراف یا بولت‌دار نوشته شده باشد.
وظیفه شما تفکیک دقیق هر اقدام به یک آیتم مجزا با فیلدهای:
- title: شرح شفاف و کامل اقدام اجرایی (بدون حذف جزئیات و با اعداد فارسی ۰ تا ۹)
- owner: نام یا سمت مسئول پیگیری (اگر در متن ذکر نشده "" بگذارید)
- deadline: مهلت یا تاریخ انجام با اعداد فارسی ۰ تا ۹ (اگر در متن ذکر نشده "" بگذارید)
- status: فقط یکی از مقادیر "مصوب"، "در حال پیگیری" یا "نیاز به بررسی" (پیش‌فرض: "مصوب")
تمامی اعداد در خروجی باید حتماً به فارسی (۰ تا ۹) تبدیل شوند.`,
      thinkingLevel: ThinkingLevel.LOW,
      responseMimeType: 'application/json',
      totalTimeoutMs: 75000,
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
    });

    const text = (response.text ?? '').trim();
    if (!text) {
      return {
        status: 502,
        body: { error: 'پاسخ معتبری از سرویس هوش مصنوعی دریافت نشد.' },
      };
    }

    const items = normalizeAnyStringsToPersian(parseModelJson<unknown[]>(text));
    return { status: 200, body: { items } };
  } catch (err: unknown) {
    console.error('Error in parseActionsWithAi:', err);
    return formatAiError(err, 'خطا در تفکیک اقدامات اجرایی');
  }
}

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

export async function analyzeMinutesWithAi(
  reqBody: Record<string, unknown> | null | undefined,
  apiKey: string | undefined
): Promise<ApiHandlerResult> {
  try {
    const question = typeof reqBody?.question === 'string' ? reqBody.question.trim() : '';
    const currentJalaliDate =
      typeof reqBody?.currentJalaliDate === 'string' ? reqBody.currentJalaliDate.trim() : '';
    const currentIsoDate =
      typeof reqBody?.currentIsoDate === 'string' ? reqBody.currentIsoDate.trim() : '';

    const rawSources: SourceInput[] = Array.isArray(reqBody?.sources)
      ? (reqBody.sources as SourceInput[])
      : [];
    const history: Array<{ role: 'user' | 'model'; text: string }> = Array.isArray(reqBody?.history)
      ? (reqBody.history as Array<{ role: 'user' | 'model'; text: string }>).slice(-6)
      : [];

    if (!question || question.length < 2) {
      return {
        status: 400,
        body: {
          error: 'لطفاً پرسش خود را درباره صورت‌جلسات انتخاب‌شده وارد کنید.',
        },
      };
    }

    if (rawSources.length === 0) {
      return {
        status: 400,
        body: {
          error: 'هیچ صورت‌جلسه‌ای به عنوان منبع انتخاب نشده است. حداقل یک صورت‌جلسه را تیک بزنید.',
        },
      };
    }

    const cleanSources = rawSources.slice(0, 60).map((s, idx) => {
      const id = typeof s.id === 'string' && s.id.trim() ? s.id.trim() : `source-${idx + 1}`;
      const title = toPersianDigitsServer(
        typeof s.title === 'string' ? s.title.trim() : 'بدون عنوان'
      );
      const date = toPersianDigitsServer(typeof s.date === 'string' ? s.date.trim() : '');
      const status = s.status === 'closed' ? 'بسته شده (نهایی)' : 'باز';
      const groupName = toPersianDigitsServer(
        typeof s.groupName === 'string' ? s.groupName.trim() : ''
      );
      const chairperson = toPersianDigitsServer(
        typeof s.chairperson === 'string' ? s.chairperson.trim() : ''
      );
      const secretary = toPersianDigitsServer(
        typeof s.secretary === 'string' ? s.secretary.trim() : ''
      );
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
                `${h.role === 'user' ? 'کاربر' : 'تحلیلگر'}: ${toPersianDigitsServer(
                  typeof h.text === 'string' ? h.text.slice(0, 1200) : ''
                )}`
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

    const ai = createAiClient(apiKey);

    const response = await generateContentWithFallback(ai, {
      contents: `${historyText}منابع انتخاب‌شده (${toPersianDigitsServer(String(cleanSources.length))} صورت‌جلسه):\n\n${formattedSourcesText}\n\n==============================\nپرسش کاربر:\n${question}`,
      systemInstruction,
      thinkingLevel: ThinkingLevel.LOW,
      responseMimeType: 'application/json',
      firstChunkTimeoutMs: 40000,
      idleChunkTimeoutMs: 30000,
      totalTimeoutMs: 110000,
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
    });

    const text = (response.text ?? '').trim();
    if (!text) {
      return {
        status: 502,
        body: { error: 'پاسخ معتبری از سرویس تحلیل دریافت نشد.' },
      };
    }

    const rawResult = parseModelJson<{
      answer?: string;
      foundInSources?: boolean;
      citations?: Array<{
        minutesId?: string;
        title?: string;
        date?: string;
        excerpt?: string;
      }>;
    }>(text);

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

    return {
      status: 200,
      body: {
        answer: toPersianDigitsServer(
          rawResult.answer || 'در صورت‌جلسات انتخاب‌شده اطلاعاتی درباره این موضوع یافت نشد.'
        ),
        foundInSources: Boolean(rawResult.foundInSources),
        citations: safeCitations,
      },
    };
  } catch (err: unknown) {
    console.error('Error in analyzeMinutesWithAi:', err);
    return formatAiError(err, 'خطا در تحلیل صورت‌جلسات');
  }
}

const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/aac',
  'audio/flac',
  'audio/m4a',
  'audio/x-m4a',
]);

function normalizeAudioMimeType(rawMimeType: unknown): string {
  if (typeof rawMimeType !== 'string' || !rawMimeType.trim()) {
    return 'audio/webm';
  }
  const base = rawMimeType.split(';')[0].trim().toLowerCase();
  if (base === 'audio/x-m4a' || base === 'audio/m4a' || base === 'video/mp4') {
    return 'audio/mp4';
  }
  if (base === 'video/webm') {
    return 'audio/webm';
  }
  if (base === 'audio/x-wav' || base === 'audio/wave') {
    return 'audio/wav';
  }
  if (ALLOWED_AUDIO_MIME_TYPES.has(base)) {
    return base;
  }
  return 'audio/webm';
}

async function refineTranscriptForMinutes(
  ai: GoogleGenAI,
  rawTranscript: string,
  targetSectionLabel: string
): Promise<string> {
  const cleanedRaw = rawTranscript.trim();
  if (!cleanedRaw) return '';

  const sectionHint = targetSectionLabel
    ? `\nبخش مقصد انتخاب‌شده توسط کاربر: «${targetSectionLabel}». متن را متناسب با ساختار همین بخش شسته‌رفته و آماده کن.`
    : '';

  const systemInstruction = `تو یک ویراستار و تحلیل‌گر حرفه‌ای صورت‌جلسات اداری و سازمانی به زبان فارسی هستی.
وظیفه تو این است که متن خام پیاده‌شده از صدای ضبط‌شده در جلسه را تحلیل کنی و آن را به متن شسته‌رفته، رسمی، منسجم و آماده برای درج در کادر «تبدیل هوشمند صورت‌جلسه» تبدیل کنی.

قوانین الزامی:
۱. حشوهای گفتاری، تپق‌ها، تکیه‌کلام‌ها و تکرارهای بی‌معنی (مانند «اِ»، «خب»، «عرض کنم»، «ببینید»، «چیزه» و جملات ناتمام تکراری) را حذف کن.
۲. لحن محاوره‌ای و پراکنده را به نثر رسمی، شفاف و اداری مناسب صورت‌جلسه تبدیل کن.
۳. تمام اطلاعات واقعی شامل نام افراد، سمت‌ها، تاریخ‌ها، ساعت‌ها، اعداد و ارقام، عناوین، دستور جلسات، شرح مذاکرات، مصوبات، اقدامات، مسئولان پیگیری و مهلت‌ها را دقیق و کامل حفظ کن. هرگز اطلاعاتی را از خودت اضافه یا حدس نزن.
۴. اگر گوینده به چند نکته، بند، مصوبه یا اقدام جداگانه اشاره کرده است، آن‌ها را با خط جدید و ساختار تمیز و خوانا تفکیک کن تا مرحله بعدی (تبدیل هوشمند به ساختار صورت‌جلسه) با بیشترین دقت انجام شود.
۵. فقط و فقط متن نهاییِ پالایش‌شده را برگردان. هیچ مقدمه، توضیح، برچسب، نقل‌قول اضافه یا نشانه‌گذاری Markdown (مانند ** یا # یا \`\`\`) ننویس.${sectionHint}`;

  const refineAttempts: Array<{ model: string; delayMs: number }> = [
    { model: PRIMARY_TEXT_MODEL, delayMs: 0 },
    { model: FALLBACK_TEXT_MODEL, delayMs: 400 },
    { model: FALLBACK_TEXT_MODEL, delayMs: 1000 },
  ];
  let lastError: unknown;

  for (const attempt of refineAttempts) {
    if (attempt.delayMs > 0) {
      await sleep(attempt.delayMs);
    }
    try {
      const response = await nextWithTimeout(
        ai.models.generateContent({
          model: attempt.model,
          contents: `متن خام پیاده‌شده از صدای ضبط‌شده:\n${cleanedRaw}`,
          config: {
            systemInstruction,
            thinkingConfig: {
              thinkingLevel: resolveThinkingLevelForModel(attempt.model, ThinkingLevel.LOW),
            },
          },
        }),
        45000
      );
      const polished = (response.text ?? '')
        .replace(/^```(?:\w+)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      if (polished) {
        return polished;
      }
      return cleanedRaw;
    } catch (err: unknown) {
      lastError = err;
      if (!isTransientAiError(err)) {
        throw err;
      }
    }
  }

  throw lastError;
}

export async function transcribeAudioWithAi(
  body: Record<string, unknown>,
  apiKey: string | undefined
): Promise<ApiHandlerResult> {
  try {
    const rawBase64 = typeof body?.audioBase64 === 'string' ? body.audioBase64.trim() : '';
    if (!rawBase64) {
      return {
        status: 400,
        body: { error: 'داده صوتی برای تبدیل به متن ارسال نشده است.' },
      };
    }

    // Reject overly large payloads (> ~18MB decoded / 24MB base64)
    if (rawBase64.length > 24 * 1024 * 1024) {
      return {
        status: 413,
        body: { error: 'حجم فایل صوتی ضبط‌شده بیش از حد مجاز است. لطفاً ضبط را در بخش‌های کوتاه‌تر انجام دهید.' },
      };
    }

    const mimeType = normalizeAudioMimeType(body?.mimeType);
    const targetSectionLabel =
      typeof body?.targetSectionLabel === 'string'
        ? body.targetSectionLabel.trim().slice(0, 80)
        : '';
    const ai = createAiClient(apiKey);
    const aiV1Beta = createAiClient(apiKey, 'v1beta');

    const audioPart = {
      inlineData: {
        mimeType,
        data: rawBase64,
      },
    };

    const transcribePrompt =
      'Transcribe this audio accurately. Output only the spoken words with proper punctuation and no extra commentary or markdown. If the speech is Persian (Farsi), write natural Persian script.';

    // Stage 1: Accurate speech-to-text transcription using gemini-3.5-transcribe (v1beta) with text-model fallbacks
    const transcribeAttempts: Array<{ model: string; client: GoogleGenAI; delayMs: number }> = [
      { model: 'gemini-3.5-transcribe', client: aiV1Beta, delayMs: 0 },
      { model: 'gemini-3.5-transcribe', client: aiV1Beta, delayMs: 700 },
      { model: PRIMARY_TEXT_MODEL, client: ai, delayMs: 400 },
      { model: FALLBACK_TEXT_MODEL, client: ai, delayMs: 500 },
    ];
    let lastError: unknown;
    let rawTranscript = '';

    for (const attempt of transcribeAttempts) {
      if (attempt.delayMs > 0) {
        await sleep(attempt.delayMs);
      }
      try {
        const response = await nextWithTimeout(
          attempt.client.models.generateContent({
            model: attempt.model,
            contents: {
              parts: [audioPart, { text: transcribePrompt }],
            },
            ...(attempt.model === PRIMARY_TEXT_MODEL
              ? { config: { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } }
              : {}),
          }),
          60000
        );
        rawTranscript = (response.text ?? '').trim();
        lastError = undefined;
        break;
      } catch (err: unknown) {
        lastError = err;
        const msg = extractErrorMessage(err);
        const upper = msg.toUpperCase();
        console.warn(
          `Audio transcribe attempt failed on model=${attempt.model} (mime=${mimeType}):`,
          msg.slice(0, 260)
        );
        if (upper.includes('API_KEY_INVALID') || upper.includes('PERMISSION_DENIED') || upper.includes('"CODE":403')) {
          throw err;
        }
      }
    }

    if (lastError) {
      throw lastError;
    }

    if (!rawTranscript) {
      return {
        status: 200,
        body: {
          text: '',
          rawTranscript: '',
          refined: false,
        },
      };
    }

    // Stage 2: Background analysis & refinement into clean meeting-minutes notes
    let finalText = rawTranscript;
    let refined = false;
    try {
      const polished = await refineTranscriptForMinutes(
        ai,
        rawTranscript,
        targetSectionLabel
      );
      if (polished) {
        finalText = polished;
        refined = true;
      }
    } catch (refineErr: unknown) {
      console.warn('Background transcript refinement fell back to raw transcript:', refineErr);
    }

    return {
      status: 200,
      body: {
        text: toPersianDigitsServer(finalText),
        rawTranscript: toPersianDigitsServer(rawTranscript),
        refined,
      },
    };
  } catch (err: unknown) {
    console.error('Error in transcribeAudioWithAi:', err);
    return formatAiError(err, 'خطا در تبدیل و تحلیل صدا');
  }
}

