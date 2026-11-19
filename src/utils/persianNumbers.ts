import type React from 'react';
import type { MeetingMinutesData, TemplateConfig } from '../types/minutes';

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

export function toPersianDigits(input: string | number | null | undefined): string {
  if (input === null || input === undefined) return '';
  return String(input)
    .replace(/[0-9]/g, (d) => PERSIAN_DIGITS[Number(d)])
    .replace(/[٠-٩]/g, (d) => PERSIAN_DIGITS[d.charCodeAt(0) - 0x0660]);
}

export function toEnglishDigits(input: string | number | null | undefined): string {
  if (input === null || input === undefined) return '';
  return String(input)
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

export function handlePersianDigitInput(
  e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  apply: (value: string) => void
): void {
  const target = e.target;
  const start = target.selectionStart;
  const end = target.selectionEnd;
  const converted = toPersianDigits(target.value);
  apply(converted);

  if (start !== null && end !== null && document.activeElement === target) {
    requestAnimationFrame(() => {
      try {
        target.setSelectionRange(start, end);
      } catch {
        // Ignore inputs that do not support selection range
      }
    });
  }
}

export function normalizeMeetingMinutesDigits(data: MeetingMinutesData): MeetingMinutesData {
  return {
    title: toPersianDigits(data?.title),
    documentNumber: toPersianDigits(data?.documentNumber),
    date: toPersianDigits(data?.date),
    startTime: toPersianDigits(data?.startTime),
    endTime: toPersianDigits(data?.endTime),
    location: toPersianDigits(data?.location),
    attachment: toPersianDigits(data?.attachment),
    chairperson: toPersianDigits(data?.chairperson),
    secretary: toPersianDigits(data?.secretary),
    attendees: (Array.isArray(data?.attendees) ? data.attendees : [])
      .filter((a): a is NonNullable<typeof a> => Boolean(a && typeof a === 'object'))
      .map((a) => ({
        ...a,
        name: toPersianDigits(a.name),
        role: toPersianDigits(a.role),
      })),
    agendaItems: (Array.isArray(data?.agendaItems) ? data.agendaItems : [])
      .filter((item): item is NonNullable<typeof item> => Boolean(item && typeof item === 'object'))
      .map((item) => ({
        ...item,
        text: toPersianDigits(item.text),
      })),
    summary: toPersianDigits(data?.summary),
    resolutions: (Array.isArray(data?.resolutions) ? data.resolutions : [])
      .filter((item): item is NonNullable<typeof item> => Boolean(item && typeof item === 'object'))
      .map((item) => ({
        ...item,
        text: toPersianDigits(item.text),
      })),
    decisions: (Array.isArray(data?.decisions) ? data.decisions : [])
      .filter((d): d is NonNullable<typeof d> => Boolean(d && typeof d === 'object'))
      .map((d) => ({
        ...d,
        title: toPersianDigits(d.title),
        owner: toPersianDigits(d.owner),
        deadline: toPersianDigits(d.deadline),
      })),
    nextMeeting: toPersianDigits(data?.nextMeeting),
    signatories: (Array.isArray(data?.signatories) ? data.signatories : [])
      .filter((s): s is NonNullable<typeof s> => Boolean(s && typeof s === 'object'))
      .map((s) => ({
        ...s,
        name: toPersianDigits(s.name),
        role: toPersianDigits(s.role),
      })),
  };
}

export function normalizeTemplateDigits(config: TemplateConfig): TemplateConfig {
  return {
    ...config,
    organizationName: toPersianDigits(config.organizationName),
    departmentName: toPersianDigits(config.departmentName),
    topPhrase: toPersianDigits(config.topPhrase),
    footerText: toPersianDigits(config.footerText),
  };
}
