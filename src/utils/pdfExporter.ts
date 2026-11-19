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
    let errorMsg = 'خطا در تولید فایل PDF در سرور';
    try {
      const payload = (await res.json()) as { error?: string };
      if (payload.error) {
        errorMsg = payload.error;
      }
    } catch {
      // Non-JSON error response
    }
    throw new Error(errorMsg);
  }

  return res.blob();
}
