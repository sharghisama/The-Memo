import { DEFAULT_SECTIONS, DEFAULT_TEMPLATE_CONFIG } from '../data/presets';
import type {
  Attendee,
  CommentSectionKey,
  DecisionStatus,
  GroupMember,
  MeetingMinutesData,
  ParticipantInfo,
  SavedMinutesFile,
  Signatory,
  TemplateConfig,
} from '../types/minutes';
import {
  normalizeMeetingMinutesDigits,
  normalizeTemplateDigits,
  toPersianDigits,
} from '../utils/persianNumbers';

// Synchronized verbatim with firebase-blueprint.json & firestore.rules
export const BLUEPRINT_LIMITS = {
  ID_MAX: 128,
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  FILE_NAME_MAX: 200,
  TEMPLATE_NAME_MAX: 150,
  GROUP_NAME_MAX: 150,
  GROUP_DESC_MAX: 500,
  TITLE_MAX: 300,
  DOC_NUMBER_MAX: 100,
  DATE_MAX: 60,
  TIME_MAX: 40,
  LOCATION_MAX: 300,
  ATTACHMENT_MAX: 200,
  PERSON_MAX: 200,
  SUMMARY_MAX: 50000,
  NEXT_MEETING_MAX: 4000,
  ORG_MAX: 200,
  TOP_PHRASE_MAX: 200,
  LOGO_DATA_URL_MAX: 350000,
  ACCENT_COLOR_MAX: 20,
  FOOTER_TEXT_MAX: 400,
  EMAIL_MAX: 254,
  DISPLAY_NAME_MAX: 120,
  PHOTO_URL_MAX: 1024,
  COMMENT_TEXT_MAX: 2000,
  ATTENDEES_MAX: 100,
  AGENDA_MAX: 60,
  RESOLUTIONS_MAX: 60,
  DECISIONS_MAX: 100,
  SIGNATORIES_MAX: 30,
  SECTIONS_MAX: 12,
  GROUP_MEMBERS_MAX: 50,
  PARTICIPANTS_MAX: 60,
} as const;

function clampStr(val: unknown, maxLen: number): string {
  const s = toPersianDigits(typeof val === 'string' ? val : '');
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function clampPlainStr(val: unknown, maxLen: number): string {
  const s = typeof val === 'string' ? val : '';
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

export function normalizeEmail(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase().slice(0, BLUEPRINT_LIMITS.EMAIL_MAX);
}

export function isValidEmailFormat(raw: string): boolean {
  const email = normalizeEmail(raw);
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

const VALID_STATUSES: DecisionStatus[] = ['مصوب', 'در حال پیگیری', 'نیاز به بررسی'];
export const VALID_COMMENT_SECTIONS: CommentSectionKey[] = [
  'agenda',
  'summary',
  'resolutions',
  'decisions',
];

export function generateFirestoreDocId(prefix: string): string {
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '') || 'doc';
  const rand = Math.random().toString(36).slice(2, 9);
  const id = `${safePrefix}-${Date.now()}-${rand}`;
  return id.slice(0, BLUEPRINT_LIMITS.ID_MAX);
}

export function isValidFirestoreId(id: string): boolean {
  return (
    typeof id === 'string' &&
    id.length >= 1 &&
    id.length <= BLUEPRINT_LIMITS.ID_MAX &&
    BLUEPRINT_LIMITS.ID_PATTERN.test(id)
  );
}

export function isValidInviteToken(token: string): boolean {
  return (
    typeof token === 'string' &&
    token.length >= 16 &&
    token.length <= BLUEPRINT_LIMITS.ID_MAX &&
    BLUEPRINT_LIMITS.ID_PATTERN.test(token)
  );
}

export function generateInviteToken(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let randomPart = '';
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(28);
    crypto.getRandomValues(bytes);
    for (let i = 0; i < bytes.length; i += 1) {
      randomPart += alphabet[bytes[i] % alphabet.length];
    }
  } else {
    while (randomPart.length < 28) {
      randomPart += Math.random().toString(36).slice(2);
    }
    randomPart = randomPart.slice(0, 28);
  }
  return `inv_${randomPart}`;
}

export function sanitizeMinutesDataForFirestore(input: MeetingMinutesData): MeetingMinutesData {
  const normalized = normalizeMeetingMinutesDigits(input);

  return {
    title: clampStr(normalized.title, BLUEPRINT_LIMITS.TITLE_MAX),
    documentNumber: clampStr(normalized.documentNumber, BLUEPRINT_LIMITS.DOC_NUMBER_MAX),
    date: clampStr(normalized.date, BLUEPRINT_LIMITS.DATE_MAX),
    startTime: clampStr(normalized.startTime, BLUEPRINT_LIMITS.TIME_MAX),
    endTime: clampStr(normalized.endTime, BLUEPRINT_LIMITS.TIME_MAX),
    location: clampStr(normalized.location, BLUEPRINT_LIMITS.LOCATION_MAX),
    attachment: clampStr(normalized.attachment, BLUEPRINT_LIMITS.ATTACHMENT_MAX),
    chairperson: clampStr(normalized.chairperson, BLUEPRINT_LIMITS.PERSON_MAX),
    secretary: clampStr(normalized.secretary, BLUEPRINT_LIMITS.PERSON_MAX),
    attendees: (Array.isArray(normalized.attendees) ? normalized.attendees : [])
      .slice(0, BLUEPRINT_LIMITS.ATTENDEES_MAX)
      .map((a, idx) => {
        const rawStatus = (a as { status?: string })?.status;
        const rawPresent = (a as { present?: boolean })?.present;
        const status = ['present', 'absent', 'late'].includes(rawStatus as string)
          ? (rawStatus as 'present' | 'absent' | 'late')
          : rawPresent === false
            ? 'absent'
            : 'present';
        const normalizedEmail = (a as { email?: string })?.email
          ? normalizeEmail((a as { email?: string }).email)
          : '';
        const rawConfirmed = (a as { attendanceConfirmed?: boolean })?.attendanceConfirmed;
        const attendanceConfirmed = normalizedEmail
          ? typeof rawConfirmed === 'boolean'
            ? rawConfirmed
            : true
          : false;
        return {
          id: clampPlainStr((a as { id?: string })?.id || `att-${idx}`, 80),
          name: clampStr((a as { name?: string })?.name, BLUEPRINT_LIMITS.PERSON_MAX),
          role: clampStr((a as { role?: string })?.role, BLUEPRINT_LIMITS.PERSON_MAX),
          status,
          present: status === 'present' || status === 'late',
          isSignatory: status === 'absent' ? false : Boolean((a as { isSignatory?: boolean })?.isSignatory),
          email: normalizedEmail,
          attendanceConfirmed,
        };
      }),
    signatories: (Array.isArray(normalized.signatories) && normalized.signatories.length > 0
      ? normalized.signatories
      : (Array.isArray(normalized.attendees) ? normalized.attendees : []).filter(
          (a: { isSignatory?: boolean; status?: string; present?: boolean }) =>
            Boolean(a?.isSignatory) && a?.status !== 'absent' && !(!a?.status && a?.present === false)
        )
    )
      .slice(0, BLUEPRINT_LIMITS.SIGNATORIES_MAX)
      .map((s, idx) => ({
        id: clampPlainStr((s as { id?: string })?.id || `sig-${idx}`, 80),
        name: clampStr((s as { name?: string })?.name, BLUEPRINT_LIMITS.PERSON_MAX),
        role: clampStr((s as { role?: string })?.role, BLUEPRINT_LIMITS.PERSON_MAX),
        email: (s as { email?: string })?.email ? normalizeEmail((s as { email?: string }).email) : '',
      })),
    agendaItems: (Array.isArray(normalized.agendaItems) ? normalized.agendaItems : [])
      .slice(0, BLUEPRINT_LIMITS.AGENDA_MAX)
      .map((item, idx) => ({
        id: clampPlainStr(item?.id || `ag-${idx}`, 80),
        text: clampStr(item?.text, 1000),
      })),
    summary: clampStr(normalized.summary, BLUEPRINT_LIMITS.SUMMARY_MAX),
    resolutions: (Array.isArray(normalized.resolutions) ? normalized.resolutions : [])
      .slice(0, BLUEPRINT_LIMITS.RESOLUTIONS_MAX)
      .map((item, idx) => ({
        id: clampPlainStr(item?.id || `res-${idx}`, 80),
        text: clampStr(item?.text, 1000),
      })),
    decisions: (Array.isArray(normalized.decisions) ? normalized.decisions : [])
      .slice(0, BLUEPRINT_LIMITS.DECISIONS_MAX)
      .map((d, idx) => ({
        id: clampPlainStr(d?.id || `dec-${idx}`, 80),
        title: clampStr(d?.title, 1000),
        owner: clampStr(d?.owner, BLUEPRINT_LIMITS.PERSON_MAX),
        deadline: clampStr(d?.deadline, BLUEPRINT_LIMITS.DATE_MAX),
        status: VALID_STATUSES.includes(d?.status) ? d.status : 'مصوب',
      })),
    nextMeeting: clampStr(normalized.nextMeeting, BLUEPRINT_LIMITS.NEXT_MEETING_MAX),
  };
}

export function sanitizeTemplateConfigForFirestore(input: TemplateConfig): TemplateConfig {
  const normalized = normalizeTemplateDigits({
    ...DEFAULT_TEMPLATE_CONFIG,
    ...input,
    showMetaFields: {
      ...DEFAULT_TEMPLATE_CONFIG.showMetaFields,
      ...(input?.showMetaFields || {}),
    },
    sections:
      Array.isArray(input?.sections) && input.sections.length > 0
        ? input.sections
        : DEFAULT_SECTIONS,
  });

  const validPresets = ['official', 'modern', 'minimal', 'classic'] as const;
  const validLogoPos = ['right', 'left', 'center'] as const;
  const validHeaderStyles = ['two-column', 'centered', 'accent-bar', 'minimal-line'] as const;
  const validPageSizes = ['A4', 'A5', 'Letter'] as const;
  const validMargins = ['normal', 'narrow', 'wide'] as const;
  const validBorders = ['none', 'single', 'double'] as const;
  const validFonts = ['vazirmatn', 'naskh', 'tahoma'] as const;
  const validSpacing = ['compact', 'normal', 'relaxed'] as const;
  const validAttendeesDisplay = ['table', 'inline'] as const;
  const validSigCols = [2, 3, 4] as const;

  const rawLogo = normalized.logoDataUrl;
  const safeLogo =
    typeof rawLogo === 'string' && rawLogo.length <= BLUEPRINT_LIMITS.LOGO_DATA_URL_MAX
      ? rawLogo
      : null;

  const logoSizeNum = Number(normalized.logoSize);
  const safeLogoSize = Number.isFinite(logoSizeNum)
    ? Math.min(200, Math.max(20, Math.round(logoSizeNum)))
    : 64;

  const fontSizeNum = Number(normalized.fontSizePt);
  const safeFontSize = Number.isFinite(fontSizeNum)
    ? Math.min(24, Math.max(8, Math.round(fontSizeNum)))
    : 11;

  const rawAccent = clampPlainStr(normalized.accentColor || '#1E3A8A', BLUEPRINT_LIMITS.ACCENT_COLOR_MAX);
  const safeAccent = rawAccent.length >= 4 ? rawAccent : '#1E3A8A';

  return {
    presetId: validPresets.includes(normalized.presetId) ? normalized.presetId : 'official',
    organizationName: clampStr(normalized.organizationName, BLUEPRINT_LIMITS.ORG_MAX),
    departmentName: clampStr(normalized.departmentName, BLUEPRINT_LIMITS.ORG_MAX),
    topPhrase: clampStr(normalized.topPhrase, BLUEPRINT_LIMITS.TOP_PHRASE_MAX),
    logoDataUrl: safeLogo,
    logoPosition: validLogoPos.includes(normalized.logoPosition) ? normalized.logoPosition : 'right',
    logoSize: safeLogoSize,
    headerStyle: validHeaderStyles.includes(normalized.headerStyle)
      ? normalized.headerStyle
      : 'two-column',
    showMetaFields: {
      number: Boolean(normalized.showMetaFields.number),
      date: Boolean(normalized.showMetaFields.date),
      time: Boolean(normalized.showMetaFields.time),
      location: Boolean(normalized.showMetaFields.location),
      attachment: Boolean(normalized.showMetaFields.attachment),
    },
    pageSize: validPageSizes.includes(normalized.pageSize) ? normalized.pageSize : 'A4',
    margins: validMargins.includes(normalized.margins) ? normalized.margins : 'normal',
    pageBorder: validBorders.includes(normalized.pageBorder) ? normalized.pageBorder : 'single',
    accentColor: safeAccent,
    fontFamily: validFonts.includes(normalized.fontFamily) ? normalized.fontFamily : 'vazirmatn',
    fontSizePt: safeFontSize,
    lineSpacing: validSpacing.includes(normalized.lineSpacing) ? normalized.lineSpacing : 'normal',
    attendeesDisplay: validAttendeesDisplay.includes(normalized.attendeesDisplay)
      ? normalized.attendeesDisplay
      : 'inline',
    signatureColumns: validSigCols.includes(Number(normalized.signatureColumns) as 2 | 3 | 4)
      ? (Number(normalized.signatureColumns) as 2 | 3 | 4)
      : 3,
    footerText: clampStr(normalized.footerText, BLUEPRINT_LIMITS.FOOTER_TEXT_MAX),
    showPageNumber: Boolean(normalized.showPageNumber),
    sections: normalized.sections
      .filter((sec) => Boolean(sec && typeof sec === 'object' && typeof sec.id === 'string'))
      .slice(0, BLUEPRINT_LIMITS.SECTIONS_MAX)
      .map((sec) => ({
        id: sec.id,
        label: clampStr(sec.label, 100),
        visible: Boolean(sec.visible),
      })),
  };
}

export function sanitizeFileName(raw: string, fallbackTitle: string): string {
  const candidate = toPersianDigits((raw || fallbackTitle || 'صورت‌جلسه بدون عنوان').trim());
  const nonEmpty = candidate || 'صورت‌جلسه';
  return nonEmpty.slice(0, BLUEPRINT_LIMITS.FILE_NAME_MAX);
}

export function sanitizeTemplateName(raw: string): string {
  const candidate = toPersianDigits((raw || 'قالب ذخیره شده').trim());
  const nonEmpty = candidate || 'قالب ذخیره شده';
  return nonEmpty.slice(0, BLUEPRINT_LIMITS.TEMPLATE_NAME_MAX);
}

export function sanitizeGroupMembersList(
  membersInput: GroupMember[],
  requiredEntries: GroupMember[],
  maxItems: number = BLUEPRINT_LIMITS.GROUP_MEMBERS_MAX
): { memberEmails: string[]; members: GroupMember[] } {
  const map = new Map<string, string>();
  const addEntry = (entry: GroupMember) => {
    const email = normalizeEmail(entry?.email);
    if (!email || email.length < 3) return;
    const name = clampStr(entry?.name || '', BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
    const prev = map.get(email);
    if (prev === undefined || (!prev && name)) {
      map.set(email, name);
    }
  };

  for (const req of requiredEntries) {
    addEntry(req);
  }
  for (const m of membersInput) {
    addEntry(m);
  }

  const members: ParticipantInfo[] = [];
  for (const [email, name] of map.entries()) {
    if (members.length >= maxItems) break;
    members.push({ email, name });
  }
  return {
    memberEmails: members.map((m) => m.email),
    members,
  };
}

export const DEFAULT_GROUP_TEMPLATE_ID = 'default';
export const DEFAULT_GROUP_TEMPLATE_NAME = 'قالب پیش‌فرض (رسمی اداری)';

export function sanitizeGroupPayload(input: {
  name: string;
  description?: string;
  ownerEmail: string;
  ownerName: string;
  defaultChairpersonEmail?: string;
  defaultTemplateId?: string;
  defaultTemplateName?: string;
  defaultTemplateConfig?: TemplateConfig;
  members: GroupMember[];
}) {
  const name = clampStr((input.name || 'گروه جدید').trim(), BLUEPRINT_LIMITS.GROUP_NAME_MAX) || 'گروه جدید';
  const description = clampStr((input.description || '').trim(), BLUEPRINT_LIMITS.GROUP_DESC_MAX);
  const ownerEmail = normalizeEmail(input.ownerEmail);
  const ownerName = clampStr(input.ownerName || ownerEmail, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
  const { memberEmails, members } = sanitizeGroupMembersList(
    input.members,
    [{ email: ownerEmail, name: ownerName }],
    BLUEPRINT_LIMITS.GROUP_MEMBERS_MAX
  );

  const defaultChairpersonEmail = '';

  const rawTemplateId = clampPlainStr(
    (input.defaultTemplateId || DEFAULT_GROUP_TEMPLATE_ID).trim(),
    BLUEPRINT_LIMITS.ID_MAX
  );
  const defaultTemplateId = rawTemplateId || DEFAULT_GROUP_TEMPLATE_ID;
  const defaultTemplateName =
    clampStr(
      (input.defaultTemplateName || DEFAULT_GROUP_TEMPLATE_NAME).trim(),
      BLUEPRINT_LIMITS.TEMPLATE_NAME_MAX
    ) || DEFAULT_GROUP_TEMPLATE_NAME;
  const defaultTemplateConfig = sanitizeTemplateConfigForFirestore(
    input.defaultTemplateConfig || DEFAULT_TEMPLATE_CONFIG
  );

  return {
    name,
    description,
    ownerEmail,
    ownerName,
    defaultChairpersonEmail,
    defaultTemplateId,
    defaultTemplateName,
    defaultTemplateConfig,
    memberEmails,
    members,
  };
}

export function sanitizeCommentText(raw: string): string {
  return clampStr(raw.trim(), BLUEPRINT_LIMITS.COMMENT_TEXT_MAX);
}

export function isUserSecretaryOfFile(
  file: Pick<
    SavedMinutesFile,
    'source' | 'secretaryEmail' | 'creatorUid' | 'creatorEmail' | 'participantEmails'
  >,
  uid: string,
  email: string
): boolean {
  if (file.source === 'personal') {
    return Boolean(uid && file.creatorUid === uid);
  }
  const normEmail = normalizeEmail(email);
  const activeSecEmail = normalizeEmail(file.secretaryEmail);
  if (!normEmail || !activeSecEmail) return false;
  return activeSecEmail === normEmail && file.participantEmails.includes(normEmail);
}

export function validateSharedMinutesPayload(payload: {
  id: string;
  fileName: string;
  title: string;
  organizationName: string;
  meetingDate: string;
  lastExportedAt: string;
  status: 'open' | 'closed';
  groupId: string;
  groupName: string;
  creatorUid: string;
  creatorEmail: string;
  creatorName: string;
  secretaryEmail?: string;
  secretaryName?: string;
  chairpersonEmail: string;
  chairpersonName: string;
  participantEmails: string[];
  participants: ParticipantInfo[];
  minutesData: MeetingMinutesData;
  templateConfig: TemplateConfig;
  createdAtLabel?: string;
}): string | null {
  if (!isValidFirestoreId(payload.id)) return 'شناسه صورت‌جلسه معتبر نیست.';
  if (!isValidFirestoreId(payload.creatorUid)) return 'شناسه کاربر سازنده معتبر نیست.';
  if (payload.fileName.length < 1 || payload.fileName.length > BLUEPRINT_LIMITS.FILE_NAME_MAX) {
    return 'نام فایل باید بین ۱ تا ۲۰۰ کاراکتر باشد.';
  }
  if (payload.groupId && !isValidFirestoreId(payload.groupId)) {
    return 'شناسه گروه انتخاب‌شده معتبر نیست.';
  }
  if (payload.creatorEmail.length < 3 || payload.creatorEmail.length > BLUEPRINT_LIMITS.EMAIL_MAX) {
    return 'ایمیل ایجادکننده معتبر نیست.';
  }
  const activeSecretaryEmail =
    typeof payload.secretaryEmail === 'string'
      ? normalizeEmail(payload.secretaryEmail)
      : normalizeEmail(payload.creatorEmail);
  if (
    activeSecretaryEmail &&
    (activeSecretaryEmail.length < 3 || activeSecretaryEmail.length > BLUEPRINT_LIMITS.EMAIL_MAX)
  ) {
    return 'ایمیل دبیر جلسه معتبر نیست.';
  }
  if (
    payload.chairpersonEmail &&
    (payload.chairpersonEmail.length < 3 ||
      payload.chairpersonEmail.length > BLUEPRINT_LIMITS.EMAIL_MAX)
  ) {
    return 'ایمیل رئیس جلسه معتبر نیست.';
  }
  if (
    payload.participantEmails.length < 1 ||
    payload.participantEmails.length > BLUEPRINT_LIMITS.PARTICIPANTS_MAX ||
    payload.participantEmails.some((em) => typeof em !== 'string' || em.length < 3 || em.length > BLUEPRINT_LIMITS.EMAIL_MAX)
  ) {
    return 'فهرست ایمیل اعضای جلسه باید حداقل شامل ۱ و حداکثر ۶۰ عضو با ایمیل معتبر باشد.';
  }
  if (activeSecretaryEmail && !payload.participantEmails.includes(activeSecretaryEmail)) {
    return 'ایمیل دبیر جلسه باید در فهرست اعضای جلسه قرار داشته باشد.';
  }
  if (
    payload.participants.length < 1 ||
    payload.participants.length > BLUEPRINT_LIMITS.PARTICIPANTS_MAX
  ) {
    return 'فهرست اعضای جلسه معتبر نیست.';
  }
  if (
    payload.templateConfig.logoDataUrl !== null &&
    (typeof payload.templateConfig.logoDataUrl !== 'string' ||
      payload.templateConfig.logoDataUrl.length > BLUEPRINT_LIMITS.LOGO_DATA_URL_MAX)
  ) {
    return 'حجم لوگوی انتخاب‌شده بیش از حد مجاز است.';
  }
  if (
    typeof payload.templateConfig.accentColor !== 'string' ||
    payload.templateConfig.accentColor.length < 4 ||
    payload.templateConfig.accentColor.length > BLUEPRINT_LIMITS.ACCENT_COLOR_MAX
  ) {
    return 'رنگ سازمانی انتخاب‌شده معتبر نیست.';
  }
  return null;
}

export interface QuorumAttendeeEntry {
  key: string;
  name: string;
  email: string;
  status: 'present' | 'late';
  confirmed: boolean;
  approved: boolean;
  approvedAtLabel: string;
}

export interface ApprovalQuorumStatus {
  totalPresent: number;
  approvedCount: number;
  requiredApprovals: number;
  remainingApprovals: number;
  canClose: boolean;
  presentEntries: QuorumAttendeeEntry[];
}

export function getNormalizedAttendanceStatus(
  att: Attendee | undefined | null
): 'present' | 'late' | 'absent' {
  if (!att) return 'absent';
  if (att.status === 'absent' || (!att.status && att.present === false)) return 'absent';
  if (att.status === 'late') return 'late';
  return 'present';
}

export function isAttendeePresentOrLate(att: Attendee | undefined | null): boolean {
  if (!att) return false;
  return getNormalizedAttendanceStatus(att) !== 'absent';
}

export function findLinkedAttendeeForEmail(
  attendees: Attendee[] | undefined,
  email: string
): Attendee | null {
  const norm = normalizeEmail(email);
  if (!norm || !Array.isArray(attendees)) return null;
  return attendees.find((att) => normalizeEmail(att.email || '') === norm) || null;
}

export function isUserConfirmedPresentOrLateAttendee(
  attendees: Attendee[] | undefined,
  email: string
): boolean {
  const linked = findLinkedAttendeeForEmail(attendees, email);
  if (!linked) return false;
  if (linked.attendanceConfirmed === false) return false;
  return isAttendeePresentOrLate(linked);
}

/**
 * Returns ONLY present or late attendees who are designated as signatories.
 * Absent attendees and non-attendees never have signatory rights.
 */
export function resolveEffectiveSignatories(
  attendees: Attendee[] | undefined,
  legacySignatories?: Signatory[]
): Array<{ id: string; name: string; role: string; email?: string }> {
  const attList = Array.isArray(attendees) ? attendees : [];
  if (attList.length === 0) return [];

  const explicitSignatories = attList.filter(
    (a) => Boolean(a.isSignatory) && isAttendeePresentOrLate(a)
  );
  if (explicitSignatories.length > 0) {
    return explicitSignatories.map((a) => ({
      id: a.id,
      name: a.name,
      role: a.role,
      email: a.email,
    }));
  }

  // Legacy fallback: ONLY if none of the attendees have an explicit boolean `isSignatory` flag
  const hasExplicitFlags = attList.some((a) => typeof a.isSignatory === 'boolean');
  if (!hasExplicitFlags && Array.isArray(legacySignatories) && legacySignatories.length > 0) {
    return legacySignatories
      .filter((s) => {
        const sEmail = normalizeEmail(s.email || '');
        const sName = normalizePersonKey(s.name);
        const match = attList.find(
          (at) =>
            (sEmail && normalizeEmail(at.email || '') === sEmail) ||
            (sName && normalizePersonKey(at.name) === sName)
        );
        return Boolean(match && isAttendeePresentOrLate(match));
      })
      .map((s) => ({
        id: s.id,
        name: s.name,
        role: s.role,
        email: s.email,
      }));
  }

  return [];
}

/**
 * Returns true ONLY when substantive meeting minutes content changed
 * (title, metadata, agendaItems, summary, resolutions, decisions, nextMeeting).
 * Adding/removing participants/attendees, matching emails, toggling signatories,
 * or tweaking visual layout does NOT count as content change.
 */
export function hasMinutesContentChanged(
  prevMinutes: MeetingMinutesData,
  nextMinutes: MeetingMinutesData
): boolean {
  const prev = sanitizeMinutesDataForFirestore(prevMinutes);
  const next = sanitizeMinutesDataForFirestore(nextMinutes);
  const pickContent = (m: MeetingMinutesData) => ({
    title: m.title,
    documentNumber: m.documentNumber,
    date: m.date,
    startTime: m.startTime,
    endTime: m.endTime,
    location: m.location,
    attachment: m.attachment,
    chairperson: m.chairperson,
    secretary: m.secretary,
    agendaItems: m.agendaItems.map((a) => a.text),
    summary: m.summary,
    resolutions: m.resolutions.map((r) => r.text),
    decisions: m.decisions.map((d) => ({
      title: d.title,
      owner: d.owner,
      deadline: d.deadline,
      status: d.status,
    })),
    nextMeeting: m.nextMeeting,
  });
  return JSON.stringify(pickContent(prev)) !== JSON.stringify(pickContent(next));
}

/**
 * Detects linked attendees whose attendance status (حاضر / با تأخیر / غایب)
 * was changed by the Secretary between saved and incoming attendee lists.
 */
export function getAttendanceStatusChangedEmails(
  prevAttendees: Attendee[] | undefined,
  nextAttendees: Attendee[] | undefined
): string[] {
  const prevList = Array.isArray(prevAttendees) ? prevAttendees : [];
  const nextList = Array.isArray(nextAttendees) ? nextAttendees : [];
  const changed: string[] = [];

  for (const prevAtt of prevList) {
    const email = normalizeEmail(prevAtt.email || '');
    if (!email) continue;
    const nextMatch = nextList.find((a) => normalizeEmail(a.email || '') === email);
    if (!nextMatch) continue;
    if (getNormalizedAttendanceStatus(prevAtt) !== getNormalizedAttendanceStatus(nextMatch)) {
      if (!changed.includes(email)) {
        changed.push(email);
      }
    }
  }

  return changed;
}

function normalizePersonKey(val: string | undefined): string {
  if (!val) return '';
  return toPersianDigits(val)
    .replace(/[\u200C\u200F\u200E]/g, ' ')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Computes whether at least 2/3 of the present attendees (حاضرین و با تأخیر)
 * defined in the minutes have approved it.
 * Uses exact integer arithmetic (approvedCount * 3 >= totalPresent * 2).
 * Approval matching relies strictly on email linkage so unlinked names never carry an email's approval.
 */
export function computeApprovalQuorum(
  attendees: Attendee[] | undefined,
  approvals: Array<{ email: string; name?: string; approvedAtLabel?: string }>,
  _participants?: ParticipantInfo[],
  _signatories?: Signatory[]
): ApprovalQuorumStatus {
  const normalizedApprovals = (approvals || []).map((a) => ({
    email: normalizeEmail(a.email),
    approvedAtLabel: a.approvedAtLabel || '',
  }));

  const seenKeys = new Set<string>();
  const presentEntries: QuorumAttendeeEntry[] = [];

  for (const att of attendees || []) {
    const hasIdentity = Boolean(
      (att.name && att.name.trim()) || (att.email && att.email.trim())
    );
    if (!hasIdentity) continue;

    if (!isAttendeePresentOrLate(att)) continue;

    const attNameNorm = normalizePersonKey(att.name);
    const resolvedEmail = normalizeEmail(att.email || '');
    const matchedApproval = resolvedEmail
      ? normalizedApprovals.find((app) => app.email === resolvedEmail)
      : undefined;
    const isConfirmed = Boolean(
      resolvedEmail && (att.attendanceConfirmed !== false || matchedApproval)
    );

    const dedupeKey = resolvedEmail || `id:${att.id || attNameNorm}`;
    if (!dedupeKey || seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    presentEntries.push({
      key: dedupeKey,
      name: toPersianDigits((att.name || '').trim() || resolvedEmail),
      email: resolvedEmail,
      status: att.status === 'late' ? 'late' : 'present',
      confirmed: isConfirmed,
      approved: Boolean(matchedApproval),
      approvedAtLabel: matchedApproval?.approvedAtLabel || '',
    });
  }

  const totalPresent = presentEntries.length;
  const approvedCount = presentEntries.filter((e) => e.approved).length;
  const requiredApprovals = totalPresent > 0 ? Math.ceil((totalPresent * 2) / 3) : 0;
  const remainingApprovals = Math.max(0, requiredApprovals - approvedCount);
  const canClose = totalPresent > 0 && approvedCount * 3 >= totalPresent * 2;

  return {
    totalPresent,
    approvedCount,
    requiredApprovals,
    remainingApprovals,
    canClose,
    presentEntries,
  };
}



