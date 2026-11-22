import { auth } from '../firebase';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function formatFirebaseUserMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  if (raw.includes('Quota exceeded')) {
    return 'سهمیه روزانه پایگاه‌داده تکمیل شده است و فردا به‌صورت خودکار بازنشانی می‌شود.';
  }
  if (raw.includes('cancelled-popup-request')) {
    return 'درخواست ورود قبلی لغو شد. لطفاً یک‌بار دیگر دکمه ورود با گوگل را بزنید.';
  }
  if (raw.includes('popup-closed-by-user')) {
    return 'پنجره ورود گوگل پیش از تکمیل بسته شد. لطفاً از فعال نبودن مسدودکننده پنجره بازشو (Popup Blocker) اطمینان حاصل کنید و دوباره تلاش کنید.';
  }
  if (raw.includes('popup-blocked')) {
    return 'مرورگر پنجره بازشو (Popup) را مسدود کرده است. لطفاً اجازه باز شدن پنجره را بدهید.';
  }
  if (raw.includes('unauthorized-domain')) {
    return 'دامنه فعلی در تنظیمات احراز هویت گوگل مجاز نشده است.';
  }
  if (raw.includes('operation-not-allowed')) {
    return 'ورود با حساب گوگل در تنظیمات پروژه Firebase فعال نشده است.';
  }
  if (raw.includes('user-disabled')) {
    return 'این حساب کاربری غیرفعال شده است.';
  }
  if (raw.includes('account-exists-with-different-credential')) {
    return 'حسابی با همین ایمیل و روش ورود متفاوت قبلاً ثبت شده است.';
  }
  if (raw.includes('internal-error')) {
    return 'خطای موقت در برقراری ارتباط با سرویس احراز هویت گوگل رخ داد. لطفاً دوباره تلاش کنید.';
  }
  if (raw.includes('network-request-failed') || raw.includes('the client is offline')) {
    return 'ارتباط با سرور ابری برقرار نشد. لطفاً اتصال اینترنت خود را بررسی کنید.';
  }
  if (raw.includes('Missing or insufficient permissions')) {
    return 'دسترسی به این بخش مجاز نیست یا نشست کاربری شما منقضی شده است.';
  }
  const trimmed = raw.trim();
  const hasPersian = /[\u0600-\u06FF]/.test(trimmed);
  const looksTechnical =
    trimmed.startsWith('{') ||
    trimmed.includes('FirebaseError') ||
    trimmed.includes('auth/') ||
    trimmed.includes('firestore/');
  if (hasPersian && !looksTechnical && trimmed.length <= 400) {
    return trimmed;
  }
  return 'خطایی در ارتباط با حساب کاربری یا پایگاه‌داده رخ داد. لطفاً دوباره تلاش کنید.';
}
