import type {
  MeetingMinutesData,
  MinutesApproval,
  TemplateConfig,
} from '../types/minutes';

export async function exportMinutesToPdf(
  data: MeetingMinutesData,
  config: TemplateConfig,
  approvals?: MinutesApproval[],
  fileName?: string
): Promise<Blob> {
  const res = await fetch('/api/export-pdf', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      data,
      config,
      approvals,
      fileName: fileName || data.title || 'صورت-جلسه',
    }),
  });

  if (!res.ok) {
    if (res.status === 404 || res.status === 405) {
      throw new Error(
        'سرویس تولید PDF سمت سرور روی این دامنه فعال نیست. می‌توانید از دکمه «چاپ سند» (و ذخیره به صورت PDF در مرورگر) یا خروجی Word استفاده کنید.'
      );
    }
    let errorMsg = 'خطا در تولید فایل PDF در سرور';
    try {
      const rawText = (await res.text()).trim();
      if (rawText) {
        const payload = JSON.parse(rawText) as { error?: string };
        if (payload.error) {
          errorMsg = payload.error;
        }
      }
    } catch {
      // Non-JSON error response
    }
    throw new Error(errorMsg);
  }

  return res.blob();
}
