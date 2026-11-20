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
  openUrl?: string;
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

  const openButtonHtml = args.openUrl
    ? `<div style="margin-top:18px;text-align:center;">
          <a href="${escapeHtml(args.openUrl)}" style="display:inline-block;background:#1d4ed8;color:#ffffff;text-decoration:none;font-weight:bold;font-size:13px;padding:10px 22px;border-radius:6px;">
            مشاهده صورت‌جلسه در سامانه
          </a>
        </div>`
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
        ${openButtonHtml}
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
  closedByName: string;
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
          این صورت‌جلسه توسط دبیر جلسه (<strong>${escapeHtml(toPersianDigits(args.closedByName || 'دبیر جلسه'))}</strong>) در تاریخ <strong>${escapeHtml(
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

const INVITE_ROLE_LABELS: Record<'viewer' | 'commenter' | 'editor', string> = {
  viewer: 'مشاهده‌گر (فقط مشاهده صورت‌جلسه)',
  commenter: 'امکان ثبت نظر (مشاهده و ثبت نظر روی بخش‌ها)',
  editor: 'امکان ویرایش (مشاهده، ثبت نظر و ویرایش محتوا)',
};

export function buildDirectInviteEmailContent(args: {
  title: string;
  fileName: string;
  meetingDate: string;
  groupName: string;
  secretaryName: string;
  role: 'viewer' | 'commenter' | 'editor';
  isAttendee: boolean;
  attendeeAssignedName?: string;
  openUrl: string;
}): { subject: string; htmlBody: string } {
  const docTitle = toPersianDigits(args.title || args.fileName || 'صورت‌جلسه');
  const roleLabel = INVITE_ROLE_LABELS[args.role];
  const subject = args.isAttendee
    ? `دعوت به صورت‌جلسه و تایید حضور: ${docTitle}`
    : `دعوت به صورت‌جلسه: ${docTitle}`;

  const attendeeBlock = args.isAttendee
    ? `<div style="margin:14px 0;background:#ecfdf5;border:1px solid #a7f3d0;border-radius:6px;padding:12px 14px;font-size:12px;color:#065f46;">
        <strong>دعوت به‌عنوان حضار جلسه:</strong> دبیر جلسه شما را${
          args.attendeeAssignedName
            ? ` با نام «${escapeHtml(toPersianDigits(args.attendeeAssignedName))}»`
            : ''
        } در فهرست حضار جلسه قرار داده است. لطفاً پس از ورود به سامانه، حضور خود را تایید کنید تا ارتباط ایمیل شما با نامتان برقرار شود.
      </div>`
    : '';

  const htmlBody = `
    <div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;line-height:1.8;color:#0f172a;background:#f8fafc;padding:24px;">
      <div style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;padding:24px;">
        <div style="font-size:12px;color:#1d4ed8;font-weight:bold;margin-bottom:6px;">دعوت‌نامه مستقیم صورت‌جلسه</div>
        <h2 style="margin:0 0 12px;font-size:18px;color:#0f172a;">${escapeHtml(docTitle)}</h2>
        <p style="margin:0 0 14px;font-size:13px;color:#334155;">
          <strong>${escapeHtml(toPersianDigits(args.secretaryName || 'دبیر جلسه'))}</strong> شما را با سطح دسترسی <strong>${escapeHtml(roleLabel)}</strong> به این صورت‌جلسه دعوت کرده است.
        </p>
        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:12px 14px;font-size:12px;color:#334155;">
          ${args.groupName ? `<div><strong>گروه:</strong> ${escapeHtml(toPersianDigits(args.groupName))}</div>` : ''}
          ${args.meetingDate ? `<div><strong>تاریخ جلسه:</strong> ${escapeHtml(toPersianDigits(args.meetingDate))}</div>` : ''}
          <div><strong>سطح دسترسی:</strong> ${escapeHtml(roleLabel)}</div>
        </div>
        ${attendeeBlock}
        <div style="margin-top:18px;text-align:center;">
          <a href="${escapeHtml(args.openUrl)}" style="display:inline-block;background:#1d4ed8;color:#ffffff;text-decoration:none;font-weight:bold;font-size:13px;padding:10px 22px;border-radius:6px;">
            ${args.isAttendee ? 'مشاهده صورت‌جلسه و تایید حضور' : 'باز کردن صورت‌جلسه'}
          </a>
        </div>
      </div>
    </div>
  `;

  return { subject, htmlBody };
}

export function buildAttendeeConfirmationEmailContent(args: {
  title: string;
  fileName: string;
  meetingDate: string;
  secretaryName: string;
  attendeeName: string;
  attendeeRole: string;
  attendanceStatusLabel: string;
  confirmUrl: string;
}): { subject: string; htmlBody: string } {
  const docTitle = toPersianDigits(args.title || args.fileName || 'صورت‌جلسه');
  const subject = `درخواست تایید حضور در صورت‌جلسه: ${docTitle}`;

  const htmlBody = `
    <div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;line-height:1.8;color:#0f172a;background:#f8fafc;padding:24px;">
      <div style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;padding:24px;">
        <div style="font-size:12px;color:#047857;font-weight:bold;margin-bottom:6px;">تایید حضور در فهرست حضار جلسه</div>
        <h2 style="margin:0 0 12px;font-size:18px;color:#0f172a;">${escapeHtml(docTitle)}</h2>
        <p style="margin:0 0 14px;font-size:13px;color:#334155;">
          دبیر جلسه (<strong>${escapeHtml(toPersianDigits(args.secretaryName || 'دبیر جلسه'))}</strong>) ایمیل شما را به عنوان عضو فهرست حضور و غیاب به نام <strong>«${escapeHtml(
            toPersianDigits(args.attendeeName || 'عضو جلسه')
          )}»</strong> متصل کرده است.
        </p>
        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:12px 14px;font-size:12px;color:#334155;">
          <div><strong>نام ثبت‌شده:</strong> ${escapeHtml(toPersianDigits(args.attendeeName || '—'))}</div>
          ${args.attendeeRole ? `<div><strong>سمت:</strong> ${escapeHtml(toPersianDigits(args.attendeeRole))}</div>` : ''}
          <div><strong>وضعیت ثبت‌شده:</strong> ${escapeHtml(args.attendanceStatusLabel)}</div>
          ${args.meetingDate ? `<div><strong>تاریخ جلسه:</strong> ${escapeHtml(toPersianDigits(args.meetingDate))}</div>` : ''}
        </div>
        <p style="margin:14px 0 0;font-size:12px;color:#475569;">
          با تایید حضور، ارتباط بین ایمیل شما و این نام در صورت‌جلسه برقرار می‌شود و می‌توانید نام/سمت خود را ویرایش کرده و صورت‌جلسه را تایید و امضا نمایید.
        </p>
        <div style="margin-top:18px;text-align:center;">
          <a href="${escapeHtml(args.confirmUrl)}" style="display:inline-block;background:#047857;color:#ffffff;text-decoration:none;font-weight:bold;font-size:13px;padding:10px 22px;border-radius:6px;">
            ورود به سامانه و تایید حضور
          </a>
        </div>
      </div>
    </div>
  `;

  return { subject, htmlBody };
}

