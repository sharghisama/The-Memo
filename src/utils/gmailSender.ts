import type { AgendaItem, DecisionItem } from '../types/minutes';
import { toPersianDigits } from './persianNumbers';

function encodeUtf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function encodeBase64Url(text: string): string {
  return encodeUtf8ToBase64(text)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function encodeRfc2047Subject(subject: string): string {
  return `=?UTF-8?B?${encodeUtf8ToBase64(subject)}?=`;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface SendGmailArgs {
  accessToken: string;
  toEmails: string[];
  subject: string;
  htmlBody: string;
}

export async function sendEmailViaGmailApi({
  accessToken,
  toEmails,
  subject,
  htmlBody,
}: SendGmailArgs): Promise<void> {
  const cleanRecipients = Array.from(
    new Set(
      toEmails
        .map((e) => e.trim().toLowerCase())
        .filter((e) => e.includes('@'))
    )
  );
  if (cleanRecipients.length === 0) {
    throw new Error('هیچ نشانی ایمیل معتبری برای ارسال وجود ندارد.');
  }

  const rawLines = [
    `To: ${cleanRecipients.join(', ')}`,
    `Subject: ${encodeRfc2047Subject(toPersianDigits(subject))}`,
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    encodeUtf8ToBase64(htmlBody),
  ];

  const rawMessage = encodeBase64Url(rawLines.join('\r\n'));

  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw: rawMessage }),
  });

  if (!res.ok) {
    let detail = '';
    try {
      const errJson = (await res.json()) as { error?: { message?: string; status?: string } };
      detail = errJson?.error?.message || '';
    } catch {
      // Ignore parse failures
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error('GMAIL_AUTH_EXPIRED');
    }
    throw new Error(detail ? `خطا در ارسال ایمیل (${detail})` : 'خطا در ارسال ایمیل از طریق Gmail');
  }
}

export function buildOpenedMinutesEmailContent(args: {
  title: string;
  fileName: string;
  meetingDate: string;
  groupName: string;
  chairpersonName: string;
  creatorName: string;
  agendaItems: AgendaItem[];
  summary: string;
}): { subject: string; htmlBody: string } {
  const docTitle = toPersianDigits(args.title || args.fileName || 'صورت‌جلسه جدید');
  const subject = `دعوت و ثبت صورت‌جلسه باز: ${docTitle}`;

  const agendaHtml =
    args.agendaItems.length > 0
      ? `<h3 style="margin:16px 0 8px;font-size:14px;color:#1e3a8a;">دستور جلسه</h3><ol style="padding-right:18px;margin:0;color:#1e293b;">${args.agendaItems
          .map((item) => `<li style="margin-bottom:4px;">${escapeHtml(toPersianDigits(item.text))}</li>`)
          .join('')}</ol>`
      : '';

  const summaryPreview = args.summary.trim()
    ? `<h3 style="margin:16px 0 8px;font-size:14px;color:#1e3a8a;">خلاصه مباحث</h3><p style="margin:0;white-space:pre-line;color:#334155;">${escapeHtml(
        toPersianDigits(args.summary.slice(0, 800))
      )}${args.summary.length > 800 ? '...' : ''}</p>`
    : '';

  const htmlBody = `
    <div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;line-height:1.8;color:#0f172a;background:#f8fafc;padding:24px;">
      <div style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;padding:24px;">
        <div style="font-size:12px;color:#1d4ed8;font-weight:bold;margin-bottom:6px;">اطلاع‌رسانی صورت‌جلسه باز</div>
        <h2 style="margin:0 0 12px;font-size:18px;color:#0f172a;">${escapeHtml(docTitle)}</h2>
        <p style="margin:0 0 14px;font-size:13px;color:#334155;">
          این صورت‌جلسه توسط <strong>${escapeHtml(toPersianDigits(args.creatorName || 'دبیر جلسه'))}</strong> ثبت و با شما به اشتراک گذاشته شده است. اکنون می‌توانید در سامانه صورت‌جلسه را بررسی کنید، روی بخش‌های اصلی نظر بگذارید و تاییدیه خود را ثبت نمایید.
        </p>
        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:12px 14px;font-size:12px;color:#334155;">
          ${args.groupName ? `<div><strong>گروه:</strong> ${escapeHtml(toPersianDigits(args.groupName))}</div>` : ''}
          ${args.meetingDate ? `<div><strong>تاریخ جلسه:</strong> ${escapeHtml(toPersianDigits(args.meetingDate))}</div>` : ''}
          ${args.chairpersonName ? `<div><strong>رئیس جلسه:</strong> ${escapeHtml(toPersianDigits(args.chairpersonName))}</div>` : ''}
        </div>
        ${agendaHtml}
        ${summaryPreview}
      </div>
    </div>
  `;

  return { subject, htmlBody };
}

export function buildClosedMinutesEmailContent(args: {
  title: string;
  fileName: string;
  meetingDate: string;
  closedAtLabel: string;
  groupName: string;
  chairpersonName: string;
  resolutions: AgendaItem[];
  decisions: DecisionItem[];
}): { subject: string; htmlBody: string } {
  const docTitle = toPersianDigits(args.title || args.fileName || 'صورت‌جلسه');
  const subject = `تایید نهایی و بسته شدن صورت‌جلسه: ${docTitle}`;

  const resolutionsHtml =
    args.resolutions.length > 0
      ? `<h3 style="margin:16px 0 8px;font-size:14px;color:#047857;">مصوبات نهایی</h3><ol style="padding-right:18px;margin:0;color:#1e293b;">${args.resolutions
          .map((item) => `<li style="margin-bottom:4px;">${escapeHtml(toPersianDigits(item.text))}</li>`)
          .join('')}</ol>`
      : '';

  const decisionsHtml =
    args.decisions.length > 0
      ? `<h3 style="margin:16px 0 8px;font-size:14px;color:#1e3a8a;">پیگیری اقدامات</h3><ul style="padding-right:18px;margin:0;color:#1e293b;">${args.decisions
          .map(
            (d) =>
              `<li style="margin-bottom:6px;"><strong>${escapeHtml(toPersianDigits(d.title))}</strong>${
                d.owner ? ` — مسئول: ${escapeHtml(toPersianDigits(d.owner))}` : ''
              }${d.deadline ? ` — مهلت: ${escapeHtml(toPersianDigits(d.deadline))}` : ''} (${escapeHtml(
                toPersianDigits(d.status)
              )})</li>`
          )
          .join('')}</ul>`
      : '';

  const htmlBody = `
    <div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;line-height:1.8;color:#0f172a;background:#f8fafc;padding:24px;">
      <div style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #cbd5e1;border-radius:8px;padding:24px;">
        <div style="font-size:12px;color:#047857;font-weight:bold;margin-bottom:6px;">تایید نهایی و قفل صورت‌جلسه</div>
        <h2 style="margin:0 0 12px;font-size:18px;color:#0f172a;">${escapeHtml(docTitle)}</h2>
        <p style="margin:0 0 14px;font-size:13px;color:#334155;">
          این صورت‌جلسه توسط رئیس جلسه (<strong>${escapeHtml(toPersianDigits(args.chairpersonName || 'رئیس جلسه'))}</strong>) در تاریخ <strong>${escapeHtml(
            toPersianDigits(args.closedAtLabel || '')
          )}</strong> تایید نهایی و بسته شد. از این پس سند غیرقابل ویرایش است.
        </p>
        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:12px 14px;font-size:12px;color:#334155;">
          ${args.groupName ? `<div><strong>گروه:</strong> ${escapeHtml(toPersianDigits(args.groupName))}</div>` : ''}
          ${args.meetingDate ? `<div><strong>تاریخ جلسه:</strong> ${escapeHtml(toPersianDigits(args.meetingDate))}</div>` : ''}
          <div><strong>وضعیت:</strong> بسته شده (قفل دائم)</div>
        </div>
        ${resolutionsHtml}
        ${decisionsHtml}
      </div>
    </div>
  `;

  return { subject, htmlBody };
}
