export async function readApiJson<T extends { error?: string }>(
  res: Response,
  fallbackError: string
): Promise<T> {
  const rawText = await res.text();
  const trimmed = rawText.trim();

  if (!trimmed) {
    if (res.status === 404 || res.status === 405) {
      throw new Error(
        'سرویس سرور (API) روی این دامنه فعال نیست. در صورت استقرار روی Cloudflare Pages، مطمئن شوید پوشه functions منتشر شده و متغیر GEMINI_API_KEY در تنظیمات Environment Variables ثبت شده است.'
      );
    }
    if (res.status === 413) {
      throw new Error(
        'حجم اطلاعات ارسالی بیش از حد مجاز است. لطفاً تعداد صورت‌جلسات انتخاب‌شده را کمتر کنید و دوباره تلاش کنید.'
      );
    }
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      throw new Error(
        'پاسخ‌دهی سرور با تاخیر یا خطای موقت مواجه شد. لطفاً چند لحظه دیگر دوباره تلاش کنید.'
      );
    }
    throw new Error(`${fallbackError} (پاسخ خالی از سرور — کد ${res.status})`);
  }

  let parsed: T;
  try {
    parsed = JSON.parse(trimmed) as T;
  } catch {
    if (res.status === 404 || res.status === 405) {
      throw new Error(
        'سرویس سرور (API) روی این دامنه در دسترس نیست. لطفاً تنظیمات سرور یا Cloudflare Pages Functions را بررسی کنید.'
      );
    }
    if (res.status === 413) {
      throw new Error(
        'حجم داده‌های ارسالی بیش از حد مجاز سرور است. لطفاً تعداد منابع انتخابی را کاهش دهید.'
      );
    }
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      throw new Error(
        'زمان پاسخ‌دهی سرور به پایان رسید یا سرور موقتاً در دسترس نیست. لطفاً دوباره تلاش کنید.'
      );
    }
    throw new Error(`${fallbackError} (پاسخ غیرمعتبر از سرور — کد ${res.status})`);
  }

  if (!res.ok) {
    throw new Error(parsed?.error || fallbackError);
  }

  return parsed;
}
