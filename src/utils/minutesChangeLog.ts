import type {
  Attendee,
  AttendeeStatus,
  MeetingMinutesData,
  ParticipantInfo,
  SavedMinutesFile,
} from '../types/minutes';
import { normalizeEmail } from '../firebase/schemas';
import { toPersianDigits } from './persianNumbers';

function cleanVal(raw: string | undefined | null): string {
  return toPersianDigits(String(raw || ''))
    .replace(/\s+/g, ' ')
    .trim();
}

function shortQuote(raw: string, maxLen = 44): string {
  const c = cleanVal(raw);
  if (!c) return 'خالی';
  return c.length > maxLen ? `${c.slice(0, maxLen)}…` : c;
}

function getAttendeeStatus(att: Attendee): AttendeeStatus {
  if (att.status === 'absent' || att.status === 'late' || att.status === 'present') {
    return att.status;
  }
  return att.present === false ? 'absent' : 'present';
}

function statusLabel(status: AttendeeStatus): string {
  switch (status) {
    case 'absent':
      return 'غایب';
    case 'late':
      return 'با تأخیر';
    case 'present':
    default:
      return 'حاضر';
  }
}

export interface ComparableMinutesSnapshot {
  fileName: string;
  title: string;
  groupId: string;
  groupName: string;
  chairpersonEmail: string;
  chairpersonName: string;
  participants: ParticipantInfo[];
  minutesData: MeetingMinutesData;
}

/**
 * Produces human-readable Persian change items comparing two snapshots of a shared minutes.
 * Intentionally ignores ALL template/visual settings (templateConfig) and export timestamps.
 */
export function buildMinutesChangeDescriptions(
  prev: Pick<
    SavedMinutesFile,
    | 'fileName'
    | 'title'
    | 'groupId'
    | 'groupName'
    | 'chairpersonEmail'
    | 'chairpersonName'
    | 'participants'
    | 'minutesData'
  >,
  next: ComparableMinutesSnapshot
): string[] {
  const changes: string[] = [];
  const push = (msg: string) => {
    const clean = toPersianDigits(msg).trim().slice(0, 235);
    if (clean && !changes.includes(clean)) {
      changes.push(clean);
    }
  };

  // 1. File name / Title
  const prevTitle = cleanVal(prev.minutesData?.title || prev.title);
  const nextTitle = cleanVal(next.minutesData?.title || next.title);
  if (prevTitle !== nextTitle) {
    push(`تغییر عنوان صورت‌جلسه از «${shortQuote(prevTitle)}» به «${shortQuote(nextTitle)}»`);
  } else if (cleanVal(prev.fileName) !== cleanVal(next.fileName)) {
    push(
      `تغییر نام فایل از «${shortQuote(prev.fileName)}» به «${shortQuote(next.fileName)}»`
    );
  }

  // 2. Group & Chairperson assignment
  if ((prev.groupId || '') !== (next.groupId || '')) {
    if (next.groupName) {
      push(`تغییر گروه جلسه به «${shortQuote(next.groupName)}»`);
    } else {
      push('حذف اتصال صورت‌جلسه به گروه');
    }
  }

  const prevChairEmail = normalizeEmail(prev.chairpersonEmail);
  const nextChairEmail = normalizeEmail(next.chairpersonEmail);
  if (prevChairEmail !== nextChairEmail) {
    if (!prevChairEmail && nextChairEmail) {
      push(`تعیین «${shortQuote(next.chairpersonName || nextChairEmail)}» به‌عنوان رئیس جلسه`);
    } else if (prevChairEmail && !nextChairEmail) {
      push(`حذف انتخاب رئیس جلسه («${shortQuote(prev.chairpersonName || prevChairEmail)}»)`);
    } else {
      push(
        `تغییر رئیس جلسه از «${shortQuote(prev.chairpersonName || prevChairEmail)}» به «${shortQuote(
          next.chairpersonName || nextChairEmail
        )}»`
      );
    }
  }

  // 3. Access Participants (add / remove / rename)
  const prevPartMap = new Map<string, string>();
  for (const p of prev.participants || []) {
    const em = normalizeEmail(p.email);
    if (em) prevPartMap.set(em, cleanVal(p.name));
  }
  const nextPartMap = new Map<string, string>();
  for (const p of next.participants || []) {
    const em = normalizeEmail(p.email);
    if (em) nextPartMap.set(em, cleanVal(p.name));
  }

  for (const [em, name] of nextPartMap.entries()) {
    if (!prevPartMap.has(em)) {
      push(`افزودن عضو «${shortQuote(name || em)}» به افراد دارای دسترسی`);
    } else {
      const oldName = prevPartMap.get(em) || '';
      if (oldName !== name && (oldName || name)) {
        push(`تغییر نام عضو از «${shortQuote(oldName || em)}» به «${shortQuote(name || em)}»`);
      }
    }
  }
  for (const [em, name] of prevPartMap.entries()) {
    if (!nextPartMap.has(em)) {
      push(`حذف عضو «${shortQuote(name || em)}» از افراد دارای دسترسی`);
    }
  }

  // 4. Core metadata inside minutesData
  const pm = prev.minutesData;
  const nm = next.minutesData;

  if (cleanVal(pm.documentNumber) !== cleanVal(nm.documentNumber)) {
    push(
      `تغییر شماره صورت‌جلسه از «${shortQuote(pm.documentNumber)}» به «${shortQuote(
        nm.documentNumber
      )}»`
    );
  }
  if (cleanVal(pm.date) !== cleanVal(nm.date)) {
    push(`تغییر تاریخ جلسه از «${shortQuote(pm.date)}» به «${shortQuote(nm.date)}»`);
  }
  if (
    cleanVal(pm.startTime) !== cleanVal(nm.startTime) ||
    cleanVal(pm.endTime) !== cleanVal(nm.endTime)
  ) {
    const nextTime = [cleanVal(nm.startTime), cleanVal(nm.endTime)].filter(Boolean).join(' تا ');
    push(`تغییر ساعت جلسه به «${shortQuote(nextTime)}»`);
  }
  if (cleanVal(pm.location) !== cleanVal(nm.location)) {
    push(`تغییر محل برگزاری به «${shortQuote(nm.location)}»`);
  }
  if (cleanVal(pm.attachment) !== cleanVal(nm.attachment)) {
    push(`تغییر پیوست به «${shortQuote(nm.attachment)}»`);
  }
  if (cleanVal(pm.chairperson) !== cleanVal(nm.chairperson)) {
    push(`تغییر نام رئیس جلسه در متن سند به «${shortQuote(nm.chairperson)}»`);
  }
  if (cleanVal(pm.secretary) !== cleanVal(nm.secretary)) {
    push(`تغییر دبیر جلسه به «${shortQuote(nm.secretary)}»`);
  }

  // 5. Attendees (add / remove / attendance status / name / role / signatory toggle)
  const prevAtts = (pm.attendees || []).filter(
    (a) => cleanVal(a.name) || normalizeEmail(a.email || '')
  );
  const nextAtts = (nm.attendees || []).filter(
    (a) => cleanVal(a.name) || normalizeEmail(a.email || '')
  );

  const prevAttById = new Map<string, Attendee>();
  for (const a of prevAtts) {
    if (a.id) prevAttById.set(a.id, a);
  }
  const matchedPrevIds = new Set<string>();

  for (const na of nextAtts) {
    const nName = cleanVal(na.name) || normalizeEmail(na.email || '');
    const nEmail = normalizeEmail(na.email || '');
    const nStatus = getAttendeeStatus(na);

    let matched = na.id ? prevAttById.get(na.id) : undefined;
    if (!matched && nEmail) {
      matched = prevAtts.find(
        (pa) => !matchedPrevIds.has(pa.id) && normalizeEmail(pa.email || '') === nEmail
      );
    }
    if (!matched && nName) {
      matched = prevAtts.find(
        (pa) => !matchedPrevIds.has(pa.id) && cleanVal(pa.name) === nName
      );
    }

    if (!matched) {
      push(`افزودن «${shortQuote(nName)}» به فهرست حضار (وضعیت: ${statusLabel(nStatus)})`);
    } else {
      matchedPrevIds.add(matched.id);
      const pName = cleanVal(matched.name) || normalizeEmail(matched.email || '');
      const pStatus = getAttendeeStatus(matched);

      if (pName !== nName) {
        push(`تغییر نام عضو در فهرست حضار از «${shortQuote(pName)}» به «${shortQuote(nName)}»`);
      }
      if (pStatus !== nStatus) {
        push(
          `تغییر وضعیت حضور «${shortQuote(nName)}» از ${statusLabel(pStatus)} به ${statusLabel(
            nStatus
          )}`
        );
      }
      if (cleanVal(matched.role) !== cleanVal(na.role)) {
        push(
          `تغییر سمت «${shortQuote(nName)}» از «${shortQuote(matched.role)}» به «${shortQuote(
            na.role
          )}»`
        );
      }
      if (Boolean(matched.isSignatory) !== Boolean(na.isSignatory)) {
        push(
          na.isSignatory
            ? `افزودن «${shortQuote(nName)}» به امضاکنندگان سند`
            : `حذف «${shortQuote(nName)}» از امضاکنندگان سند`
        );
      }
    }
  }

  for (const pa of prevAtts) {
    if (!matchedPrevIds.has(pa.id)) {
      const pName = cleanVal(pa.name) || normalizeEmail(pa.email || '');
      push(`حذف «${shortQuote(pName)}» از فهرست حضار`);
    }
  }

  // 6. Agenda items
  const prevAgenda = (pm.agendaItems || []).map((a) => cleanVal(a.text)).filter(Boolean);
  const nextAgenda = (nm.agendaItems || []).map((a) => cleanVal(a.text)).filter(Boolean);
  if (JSON.stringify(prevAgenda) !== JSON.stringify(nextAgenda)) {
    if (nextAgenda.length > prevAgenda.length) {
      push(
        `افزودن ${toPersianDigits(nextAgenda.length - prevAgenda.length)} مورد به دستور جلسه`
      );
    } else if (nextAgenda.length < prevAgenda.length) {
      push(
        `حذف ${toPersianDigits(prevAgenda.length - nextAgenda.length)} مورد از دستور جلسه`
      );
    } else {
      push('ویرایش بندهای دستور جلسه');
    }
  }

  // 7. Summary
  if (cleanVal(pm.summary) !== cleanVal(nm.summary)) {
    push('ویرایش خلاصه مذاکرات جلسه');
  }

  // 8. Resolutions
  const prevRes = (pm.resolutions || []).map((r) => cleanVal(r.text)).filter(Boolean);
  const nextRes = (nm.resolutions || []).map((r) => cleanVal(r.text)).filter(Boolean);
  if (JSON.stringify(prevRes) !== JSON.stringify(nextRes)) {
    if (nextRes.length > prevRes.length) {
      push(`افزودن ${toPersianDigits(nextRes.length - prevRes.length)} مصوبه جدید`);
    } else if (nextRes.length < prevRes.length) {
      push(`حذف ${toPersianDigits(prevRes.length - nextRes.length)} مصوبه`);
    } else {
      push('ویرایش متن مصوبات جلسه');
    }
  }

  // 9. Decisions / Action items
  const prevDec = (pm.decisions || []).map((d) => ({
    title: cleanVal(d.title),
    owner: cleanVal(d.owner),
    deadline: cleanVal(d.deadline),
    status: cleanVal(d.status),
  }));
  const nextDec = (nm.decisions || []).map((d) => ({
    title: cleanVal(d.title),
    owner: cleanVal(d.owner),
    deadline: cleanVal(d.deadline),
    status: cleanVal(d.status),
  }));
  if (JSON.stringify(prevDec) !== JSON.stringify(nextDec)) {
    if (nextDec.length > prevDec.length) {
      push(
        `افزودن ${toPersianDigits(nextDec.length - prevDec.length)} اقدام به جدول پیگیری`
      );
    } else if (nextDec.length < prevDec.length) {
      push(`حذف ${toPersianDigits(prevDec.length - nextDec.length)} اقدام از جدول پیگیری`);
    } else {
      push('ویرایش جدول پیگیری اقدامات و مسئولین');
    }
  }

  // 10. Next meeting notes
  if (cleanVal(pm.nextMeeting) !== cleanVal(nm.nextMeeting)) {
    push('ویرایش توضیحات جلسه بعدی');
  }

  // 11. Signatories list (legacy/explicit list)
  const prevSigs = (pm.signatories || []).map((s) => ({
    name: cleanVal(s.name),
    role: cleanVal(s.role),
    email: normalizeEmail(s.email || ''),
  }));
  const nextSigs = (nm.signatories || []).map((s) => ({
    name: cleanVal(s.name),
    role: cleanVal(s.role),
    email: normalizeEmail(s.email || ''),
  }));
  if (JSON.stringify(prevSigs) !== JSON.stringify(nextSigs)) {
    push('ویرایش فهرست امضاکنندگان نهایی');
  }

  return changes.slice(0, 25);
}
