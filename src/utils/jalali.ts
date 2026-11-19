import { toEnglishDigits, toPersianDigits } from './persianNumbers';

export interface JalaliDate {
  jy: number;
  jm: number; // 1..12
  jd: number; // 1..31
}

export const PERSIAN_MONTH_NAMES = [
  'فروردین',
  'اردیبهشت',
  'خرداد',
  'تیر',
  'مرداد',
  'شهریور',
  'مهر',
  'آبان',
  'آذر',
  'دی',
  'بهمن',
  'اسفند',
] as const;

export const PERSIAN_WEEKDAY_SHORT = [
  'ش',
  'ی',
  'د',
  'س',
  'چ',
  'پ',
  'ج',
] as const;

export const PERSIAN_WEEKDAY_FULL = [
  'شنبه',
  'یکشنبه',
  'دوشنبه',
  'سه‌شنبه',
  'چهارشنبه',
  'پنج‌شنبه',
  'جمعه',
] as const;

const JALALI_BREAKS = [
  -61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192,
  2262, 2324, 2394, 2456, 3178,
];

function div(a: number, b: number): number {
  return Math.trunc(a / b);
}

function mod(a: number, b: number): number {
  return a - Math.trunc(a / b) * b;
}

function jalCal(jy: number) {
  const bl = JALALI_BREAKS.length;
  const gy = jy + 621;
  let leapJ = -14;
  let jp = JALALI_BREAKS[0];
  let jm = 0;
  let jump = 0;

  for (let i = 1; i < bl; i += 1) {
    jm = JALALI_BREAKS[i];
    jump = jm - jp;
    if (jy < jm) break;
    leapJ = leapJ + div(jump, 33) * 8 + div(mod(jump, 33), 4);
    jp = jm;
  }

  let n = jy - jp;
  leapJ = leapJ + div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
  if (mod(jump, 33) === 4 && jump - n === 4) {
    leapJ += 1;
  }

  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
  const march = 20 + leapJ - leapG;

  if (jump - n < 6) {
    n = n - jump + div(jump + 4, 33) * 33;
  }
  let leap = mod(mod(n + 1, 33) - 1, 4);
  if (leap === -1) leap = 4;

  return { leap, gy, march };
}

function g2d(gy: number, gm: number, gd: number): number {
  let d =
    div((gy + div(gm - 8, 6) + 100100) * 1461, 4) +
    div(153 * mod(gm + 9, 12) + 2, 5) +
    gd -
    34840408;
  d = d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
  return d;
}

function d2g(jdn: number): { gy: number; gm: number; gd: number } {
  let j = 4 * jdn + 139361631;
  j = j + div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
  const i = div(mod(j, 1461), 4) * 5 + 308;
  const gd = div(mod(i, 153), 5) + 1;
  const gm = mod(div(i, 153), 12) + 1;
  const gy = div(j, 1461) - 100100 + div(8 - gm, 6);
  return { gy, gm, gd };
}

function j2d(jy: number, jm: number, jd: number): number {
  const r = jalCal(jy);
  return g2d(r.gy, 3, r.march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1;
}

function d2j(jdn: number): JalaliDate {
  const gy = d2g(jdn).gy;
  let jy = gy - 621;
  const r = jalCal(jy);
  const jdn1f = g2d(gy, 3, r.march);
  let k = jdn - jdn1f;

  if (k >= 0) {
    if (k <= 185) {
      const jm = 1 + div(k, 31);
      const jd = mod(k, 31) + 1;
      return { jy, jm, jd };
    }
    k -= 186;
  } else {
    jy -= 1;
    k += 179;
    if (r.leap === 1) k += 1;
  }
  const jm = 7 + div(k, 30);
  const jd = mod(k, 30) + 1;
  return { jy, jm, jd };
}

export function isJalaliLeapYear(jy: number): boolean {
  return jalCal(jy).leap === 0;
}

export function getJalaliMonthLength(jy: number, jm: number): number {
  if (jm <= 6) return 31;
  if (jm <= 11) return 30;
  return isJalaliLeapYear(jy) ? 30 : 29;
}

export function gregorianToJalali(date: Date): JalaliDate {
  return d2j(g2d(date.getFullYear(), date.getMonth() + 1, date.getDate()));
}

export function jalaliToGregorian(jy: number, jm: number, jd: number): Date {
  const { gy, gm, gd } = d2g(j2d(jy, jm, jd));
  return new Date(gy, gm - 1, gd);
}

/**
 * Returns 0 for Saturday (شنبه) up to 6 for Friday (جمعه).
 */
export function getJalaliWeekdayIndex(jy: number, jm: number, jd: number): number {
  const gDate = jalaliToGregorian(jy, jm, jd);
  return (gDate.getDay() + 1) % 7;
}

export function getCurrentJalaliToday(): JalaliDate {
  return gregorianToJalali(new Date());
}

export function formatJalaliKey(jy: number, jm: number, jd: number): string {
  const y = String(jy).padStart(4, '0');
  const m = String(jm).padStart(2, '0');
  const d = String(jd).padStart(2, '0');
  return `${y}/${m}/${d}`;
}

export function formatJalaliDisplay(jy: number, jm: number, jd: number): string {
  return toPersianDigits(formatJalaliKey(jy, jm, jd));
}

export function compareJalaliDates(a: JalaliDate, b: JalaliDate): number {
  if (a.jy !== b.jy) return a.jy - b.jy;
  if (a.jm !== b.jm) return a.jm - b.jm;
  return a.jd - b.jd;
}

export function isValidJalaliDate(jy: number, jm: number, jd: number): boolean {
  if (!Number.isInteger(jy) || !Number.isInteger(jm) || !Number.isInteger(jd)) return false;
  if (jy < 1300 || jy > 1500) return false;
  if (jm < 1 || jm > 12) return false;
  return jd >= 1 && jd <= getJalaliMonthLength(jy, jm);
}

const MONTH_NAME_MAP: Record<string, number> = {
  فروردین: 1,
  اردیبهشت: 2,
  خرداد: 3,
  تیر: 4,
  مرداد: 5,
  شهریور: 6,
  مهر: 7,
  آبان: 8,
  آذر: 9,
  دی: 10,
  بهمن: 11,
  اسفند: 12,
};

/**
 * Parses flexible Persian or Latin Jalali date expressions such as:
 * - "۱۴۰۵/۰۹/۰۲" or "1405-9-2"
 * - "۰۹/۰۲" or "9/2" (assumes current Jalali year)
 * - "۵ آذر" or "۱۵ آبان ۱۴۰۵"
 */
export function parseActionDeadlineToJalali(
  raw: string,
  referenceToday: JalaliDate = getCurrentJalaliToday()
): (JalaliDate & { key: string }) | null {
  const normalized = toEnglishDigits(raw || '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .trim();
  if (!normalized) return null;

  // 1. Full YYYY/MM/DD or YYYY-MM-DD or YYYY.MM.DD
  const fullMatch = normalized.match(/(\d{4})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{1,2})/);
  if (fullMatch) {
    const jy = Number(fullMatch[1]);
    const jm = Number(fullMatch[2]);
    const jd = Number(fullMatch[3]);
    if (isValidJalaliDate(jy, jm, jd)) {
      return { jy, jm, jd, key: formatJalaliKey(jy, jm, jd) };
    }
  }

  // 2. Day + Persian month name (+ optional 4-digit year), e.g. "5 آذر" or "15 آبان 1405"
  for (const [monthName, jm] of Object.entries(MONTH_NAME_MAP)) {
    const monthRegex = new RegExp(`(\\d{1,2})\\s*${monthName}(?:\\s*(\\d{4}))?`);
    const mMatch = normalized.match(monthRegex);
    if (mMatch) {
      const jd = Number(mMatch[1]);
      const jy = mMatch[2] ? Number(mMatch[2]) : referenceToday.jy;
      if (isValidJalaliDate(jy, jm, jd)) {
        return { jy, jm, jd, key: formatJalaliKey(jy, jm, jd) };
      }
    }
  }

  // 3. Short MM/DD (defaults year to referenceToday.jy)
  const shortMatch = normalized.match(/^(\d{1,2})\s*[\/.\-]\s*(\d{1,2})$/);
  if (shortMatch) {
    const jm = Number(shortMatch[1]);
    const jd = Number(shortMatch[2]);
    const jy = referenceToday.jy;
    if (isValidJalaliDate(jy, jm, jd)) {
      return { jy, jm, jd, key: formatJalaliKey(jy, jm, jd) };
    }
  }

  return null;
}

export interface JalaliCalendarCell {
  day: number | null;
  jalaliDate: JalaliDate | null;
  key: string | null;
  weekdayIndex: number; // 0..6 (0=شنبه, 6=جمعه)
}

export function buildJalaliMonthGrid(jy: number, jm: number): JalaliCalendarCell[] {
  const daysInMonth = getJalaliMonthLength(jy, jm);
  const firstWeekday = getJalaliWeekdayIndex(jy, jm, 1); // 0..6
  const cells: JalaliCalendarCell[] = [];

  for (let i = 0; i < firstWeekday; i += 1) {
    cells.push({
      day: null,
      jalaliDate: null,
      key: null,
      weekdayIndex: i % 7,
    });
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    const idx = firstWeekday + day - 1;
    const jDate = { jy, jm, jd: day };
    cells.push({
      day,
      jalaliDate: jDate,
      key: formatJalaliKey(jy, jm, day),
      weekdayIndex: idx % 7,
    });
  }

  while (cells.length % 7 !== 0) {
    cells.push({
      day: null,
      jalaliDate: null,
      key: null,
      weekdayIndex: cells.length % 7,
    });
  }

  return cells;
}
