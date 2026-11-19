import type {
  LayoutPresetId,
  MeetingMinutesData,
  SectionConfig,
  TemplateConfig,
} from '../types/minutes';

export const DEFAULT_SECTIONS: SectionConfig[] = [
  { id: 'metadata', label: 'مشخصات و شناسنامه جلسه', visible: true },
  { id: 'attendees', label: 'نوار حاضرین، تأخیر و غایبین', visible: true },
  { id: 'agenda', label: 'دستور جلسه', visible: true },
  { id: 'summary', label: 'شرح مذاکرات و گزارش مباحث', visible: true },
  { id: 'resolutions', label: 'مصوبات', visible: true },
  { id: 'decisions', label: 'پیگیری اقدامات', visible: true },
  { id: 'nextMeeting', label: 'جلسه بعدی و ملاحظات', visible: true },
  { id: 'signatories', label: 'امضاکنندگان و تایید نهایی', visible: true },
];

export const SAMPLE_LOGO_SVG_DATA_URL = `data:image/svg+xml;utf8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="120" height="120">
    <rect width="120" height="120" rx="20" fill="#1E3A8A"/>
    <path d="M32 78 L60 28 L88 78 Z" fill="none" stroke="#FFFFFF" stroke-width="7" stroke-linejoin="round"/>
    <circle cx="60" cy="63" r="9" fill="#93C5FD"/>
    <rect x="34" y="88" width="52" height="5" rx="2.5" fill="#DBEAFE"/>
  </svg>`
)}`;

export const ACCENT_SWATCHES = [
  { name: 'سرمه‌ای اداری', hex: '#1E3A8A' },
  { name: 'آبی شرکتی', hex: '#1D4ED8' },
  { name: 'ذغالی رسمی', hex: '#1E293B' },
  { name: 'سبز زمردی', hex: '#0F766E' },
  { name: 'زرشکی کلاسیک', hex: '#881337' },
  { name: 'قهوه‌ای اصیل', hex: '#78350F' },
];

export const LAYOUT_PRESETS: Record<
  LayoutPresetId,
  {
    name: string;
    description: string;
    patch: Partial<TemplateConfig>;
  }
> = {
  official: {
    name: 'رسمی اداری',
    description: 'سربرگ استاندارد سازمانی با کادر اطلاعات، بسمه‌تعالی و جدول امضاها',
    patch: {
      presetId: 'official',
      topPhrase: 'به نام خدا',
      headerStyle: 'two-column',
      logoPosition: 'right',
      pageBorder: 'single',
      accentColor: '#1E3A8A',
      fontFamily: 'vazirmatn',
      fontSizePt: 11,
      lineSpacing: 'normal',
      attendeesDisplay: 'inline',
      signatureColumns: 3,
    },
  },
  modern: {
    name: 'مدرن شرکتی',
    description: 'نوار رنگی بالای سربرگ، چیدمان تمیز و جدول پیگیری مصوبات',
    patch: {
      presetId: 'modern',
      topPhrase: '',
      headerStyle: 'accent-bar',
      logoPosition: 'right',
      pageBorder: 'none',
      accentColor: '#1D4ED8',
      fontFamily: 'vazirmatn',
      fontSizePt: 11,
      lineSpacing: 'normal',
      attendeesDisplay: 'inline',
      signatureColumns: 3,
    },
  },
  minimal: {
    name: 'مینیمال و فنی',
    description: 'حداکثر فضای تنفس، خط‌کشی ظریف و مناسب تیم‌های محصول و استارتاپ‌ها',
    patch: {
      presetId: 'minimal',
      topPhrase: '',
      headerStyle: 'minimal-line',
      logoPosition: 'left',
      pageBorder: 'none',
      accentColor: '#1E293B',
      fontFamily: 'vazirmatn',
      fontSizePt: 11,
      lineSpacing: 'relaxed',
      attendeesDisplay: 'inline',
      signatureColumns: 2,
    },
  },
  classic: {
    name: 'کلاسیک هیئت‌مدیره',
    description: 'کادر دوخطه رسمی، قلم کتابی و سربرگ متقارن برای جلسات مدیریتی',
    patch: {
      presetId: 'classic',
      topPhrase: 'بسمه تعالی',
      headerStyle: 'centered',
      logoPosition: 'center',
      pageBorder: 'double',
      accentColor: '#78350F',
      fontFamily: 'naskh',
      fontSizePt: 12,
      lineSpacing: 'relaxed',
      attendeesDisplay: 'inline',
      signatureColumns: 4,
    },
  },
};

export const DEFAULT_TEMPLATE_CONFIG: TemplateConfig = {
  presetId: 'official',
  organizationName: 'گروه مهندسی و توسعه فناوری پارس',
  departmentName: 'مدیریت برنامه‌ریزی و تحول دیجیتال',
  topPhrase: 'به نام خدا',
  logoDataUrl: SAMPLE_LOGO_SVG_DATA_URL,
  logoPosition: 'right',
  logoSize: 64,
  headerStyle: 'two-column',
  showMetaFields: {
    number: true,
    date: true,
    time: true,
    location: true,
    attachment: true,
  },
  pageSize: 'A4',
  margins: 'normal',
  pageBorder: 'single',
  accentColor: '#1E3A8A',
  fontFamily: 'vazirmatn',
  fontSizePt: 11,
  lineSpacing: 'normal',
  attendeesDisplay: 'inline',
  signatureColumns: 3,
  footerText: 'محرمانه سازمانی · نسخه رسمی آرشیو دبیرخانه',
  showPageNumber: true,
  sections: DEFAULT_SECTIONS,
};

export const SAMPLE_MINUTES_DATA: MeetingMinutesData = {
  title: 'صورت‌جلسه بررسی پیشرفت پروژه پورتال مشتریان و برنامه انتشار فصل پاییز',
  documentNumber: '۱۴۰۵/ف‌د/۲۱۴',
  date: '۱۴۰۵/۰۸/۲۵',
  startTime: '۱۰:۰۰',
  endTime: '۱۱:۴۵',
  location: 'سالن جلسات طبقه چهارم (ساختمان مرکزی)',
  attachment: 'ندارد',
  chairperson: 'مهندس سارا کریمی (معاون فنی)',
  secretary: 'مریم احمدی',
  attendees: [
    { id: 'att-1', name: 'سارا کریمی', role: 'معاون فنی و رئیس جلسه', status: 'present', present: true, isSignatory: true },
    { id: 'att-2', name: 'امیرحسین رضایی', role: 'مدیر محصول', status: 'present', present: true, isSignatory: true },
    { id: 'att-3', name: 'نیما کاظمی', role: 'سرپرست تیم زیرساخت', status: 'late', present: true, isSignatory: false },
    { id: 'att-4', name: 'مریم احمدی', role: 'کارشناس PMO و دبیر جلسه', status: 'present', present: true, isSignatory: true },
    { id: 'att-5', name: 'سهراب مرادی', role: 'نماینده واحد مالی', status: 'absent', present: false, isSignatory: false },
  ],
  agendaItems: [
    { id: 'ag-1', text: 'ارائه گزارش پیشرفت ماژول احراز هویت و درگاه پرداخت جدید' },
    { id: 'ag-2', text: 'بررسی گلوگاه‌های عملکردی سرور و نیازسنجی ارتقای سخت‌افزار' },
    { id: 'ag-3', text: 'تعیین زمان‌بندی تست نهایی (UAT) و انتشار نسخه آزمایشی' },
  ],
  summary: `• گزارش وضعیت فنی و توسعه: مدیر محصول اعلام کرد ۹۰ درصد از زیرسیستم احراز هویت و اتصال به درگاه پرداخت جدید تکمیل شده و تنها تست سناریوهای بازگشت وجه باقی مانده است.
• بررسی زیرساخت و کارایی سرورها: سرپرست تیم زیرساخت گزارش داد در ساعات اوج مصرف (۱۰ الی ۱۳)، زمان پاسخ‌گویی سرویس نشست‌های کاربری افزایش می‌یابد و انتقال سرویس کش به کلاستر مستقل ضروری است.
• هماهنگی با واحد مالی: مقرر شد پیش از انتشار نسخه آزمایشی، مستندات مغایرت‌گیری مالی به تایید نهایی واحد مالی برسد و چک‌لیست آزمون کاربری برای تیم عملیات ارسال شود.`,
  resolutions: [
    { id: 'res-1', text: 'انتقال سرویس کش نشست‌های کاربری به کلاستر مستقل پیش از انتشار نسخه آزمایشی به تصویب رسید.' },
    { id: 'res-2', text: 'آغاز تست نهایی کاربری (UAT) با مشارکت ۵ مشتری منتخب از هفته اول آذرماه تایید شد.' },
    { id: 'res-3', text: 'سقف بودجه پیشنهادی جهت ارتقای دو سرور جدید در چارچوب اعتبار فصل پاییز مورد موافقت قرار گرفت.' },
  ],
  decisions: [
    {
      id: 'dec-1',
      title: 'تامین و راه‌اندازی دو نود جدید برای کلاستر کش پیش از آغاز تست بار',
      owner: 'نیما کاظمی',
      deadline: '۱۴۰۵/۰۹/۰۲',
      status: 'مصوب',
    },
    {
      id: 'dec-2',
      title: 'ارسال چک‌لیست سناریوهای آزمون کاربری برای تایید واحد عملیات',
      owner: 'امیرحسین رضایی',
      deadline: '۱۴۰۵/۰۹/۰۵',
      status: 'در حال پیگیری',
    },
    {
      id: 'dec-3',
      title: 'اخذ تاییدیه نهایی مستندات مالی درگاه جدید از مدیر مالی',
      owner: 'مریم احمدی',
      deadline: '۱۴۰۵/۰۹/۰۷',
      status: 'نیاز به بررسی',
    },
  ],
  nextMeeting:
    'جلسه پیگیری مصوبات در تاریخ ۱۴۰۵/۰۹/۰۹ ساعت ۱۰:۰۰ صبح با محوریت بررسی نتایج آزمون نهایی برگزار خواهد شد.',
  signatories: [
    { id: 'sig-1', name: 'سارا کریمی', role: 'معاون فنی (رئیس جلسه)' },
    { id: 'sig-2', name: 'امیرحسین رضایی', role: 'مدیر محصول' },
    { id: 'sig-3', name: 'مریم احمدی', role: 'دبیر جلسه' },
  ],
};

export const SAMPLE_RAW_NOTE = `جلسه هماهنگی لانچ کمپین پاییزی ۱۴۰۵/۰۸/۲۶ ساعت ۱۴ تا ۱۵:۳۰ توی اتاق جلسات طبقه دو
حاضرین: خانم دکتر شریعتی (مدیرعامل)، آقای مهندس فرهادی (مدیر بازاریابی)، خانم یاسمن نوری (طراح ارشد)، آقای بهنام علوی (مدیر فروش). آقای پویا رادمنش (روابط عمومی) غایب بود.
دبیر جلسه: یاسمن نوری
موارد بحث:
۱. بررسی طرح نهایی بنرها و لندینگ پیج
۲. بودجه تبلیغات دیجیتال برای دو هفته اول آذر
۳. آمادگی تیم فروش برای پاسخگویی به لیدها
خلاصه: خانم نوری طرح‌های جدید رو نشون داد و همگی با اصلاح رنگ دکمه اصلی موافقت کردن. آقای فرهادی گفت بودجه پیشنهادی ۳۵۰ میلیون تومانه که باید تایید بشه.
تصمیمات:
- خانم نوری طرح نهایی لندینگ رو تا شنبه ۳ آذر تحویل تیم فنی بده (مصوب)
- آقای فرهادی قرارداد با دو رسانه اصلی رو تا ۵ آذر ببنده (در حال پیگیری)
- آقای علوی شیفت‌بندی تیم فروش رو آماده کنه و بفرسته تا چهارشنبه ۳۰ آبان (مصوب)
جلسه بعدی دوشنبه ۱۲ آذر ساعت ۱۰ صبح`;
