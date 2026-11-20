export type DecisionStatus = 'مصوب' | 'در حال پیگیری' | 'نیاز به بررسی';

export type AttendeeStatus = 'present' | 'absent' | 'late';

export interface Attendee {
  id: string;
  name: string;
  role: string;
  present?: boolean;
  status?: AttendeeStatus;
  isSignatory?: boolean;
  email?: string;
  attendanceConfirmed?: boolean;
}

export interface AgendaItem {
  id: string;
  text: string;
}

export interface DecisionItem {
  id: string;
  title: string;
  owner: string;
  deadline: string;
  status: DecisionStatus;
}

export interface Signatory {
  id: string;
  name: string;
  role: string;
  email?: string;
}

export interface MeetingMinutesData {
  title: string;
  documentNumber: string;
  date: string;
  startTime: string;
  endTime: string;
  location: string;
  attachment: string;
  chairperson: string;
  secretary: string;
  attendees: Attendee[];
  agendaItems: AgendaItem[];
  summary: string;
  resolutions: AgendaItem[];
  decisions: DecisionItem[];
  nextMeeting: string;
  signatories: Signatory[];
}

export type LayoutPresetId = 'official' | 'modern' | 'minimal' | 'classic';
export type HeaderStyle = 'two-column' | 'centered' | 'accent-bar' | 'minimal-line';
export type LogoPosition = 'right' | 'left' | 'center';
export type PageSize = 'A4' | 'A5' | 'Letter';
export type MarginPreset = 'normal' | 'narrow' | 'wide';
export type PageBorderStyle = 'none' | 'single' | 'double';
export type DocumentFontFamily = 'vazirmatn' | 'naskh' | 'tahoma';
export type LineSpacingPreset = 'compact' | 'normal' | 'relaxed';

export type SectionKey =
  | 'metadata'
  | 'attendees'
  | 'agenda'
  | 'summary'
  | 'resolutions'
  | 'decisions'
  | 'nextMeeting'
  | 'signatories';

export type CommentSectionKey = 'agenda' | 'summary' | 'resolutions' | 'decisions';

export interface SectionConfig {
  id: SectionKey;
  label: string;
  visible: boolean;
}

export interface TemplateConfig {
  presetId: LayoutPresetId;
  organizationName: string;
  departmentName: string;
  topPhrase: string;
  logoDataUrl: string | null;
  logoPosition: LogoPosition;
  logoSize: number;
  headerStyle: HeaderStyle;
  showMetaFields: {
    number: boolean;
    date: boolean;
    time: boolean;
    location: boolean;
    attachment: boolean;
  };
  pageSize: PageSize;
  margins: MarginPreset;
  pageBorder: PageBorderStyle;
  accentColor: string;
  fontFamily: DocumentFontFamily;
  fontSizePt: number;
  lineSpacing: LineSpacingPreset;
  attendeesDisplay: 'table' | 'inline';
  signatureColumns: 2 | 3 | 4;
  footerText: string;
  showPageNumber: boolean;
  sections: SectionConfig[];
}

export interface SavedTemplateProfile {
  id: string;
  name: string;
  createdAt: string;
  config: TemplateConfig;
}

export type MinutesStatus = 'open' | 'closed';

export interface ParticipantInfo {
  email: string;
  name: string;
}

export interface GroupMember {
  email: string;
  name: string;
}

export interface MeetingGroup {
  id: string;
  name: string;
  description: string;
  ownerId: string;
  ownerEmail: string;
  ownerName: string;
  defaultChairpersonEmail: string;
  defaultTemplateId: string;
  defaultTemplateName: string;
  defaultTemplateConfig: TemplateConfig;
  memberEmails: string[];
  members: GroupMember[];
  createdAtLabel: string;
  createdAtMs: number;
  updatedAtMs: number;
  updatedAtLabel: string;
}

export interface MinutesComment {
  id: string;
  minutesId: string;
  sectionKey: CommentSectionKey;
  authorUid: string;
  authorEmail: string;
  authorName: string;
  text: string;
  participantEmails: string[];
  createdAtLabel: string;
  createdAtMs: number;
}

export interface MinutesApproval {
  id: string;
  minutesId: string;
  uid: string;
  email: string;
  name: string;
  participantEmails: string[];
  approvedAtLabel: string;
  approvedAtMs: number;
}

export type MinutesChangeActionType =
  | 'created'
  | 'updated'
  | 'renamed'
  | 'members_synced'
  | 'secretary_transferred'
  | 'closed';

export interface MinutesChangeLog {
  id: string;
  minutesId: string;
  actorUid: string;
  actorEmail: string;
  actorName: string;
  actionType: MinutesChangeActionType;
  summary: string;
  changes: string[];
  participantEmails: string[];
  createdAtLabel: string;
  createdAtMs: number;
}

export type InviteRole = 'viewer' | 'commenter' | 'editor';

export interface MinutesInvite {
  id: string;
  minutesId: string;
  minutesTitle: string;
  role: InviteRole;
  isAttendee?: boolean;
  createdByUid: string;
  createdByName: string;
  active: boolean;
  createdAtMs: number;
  createdAtLabel: string;
}

export interface SavedMinutesFile {
  id: string;
  source: 'personal' | 'shared';
  ownerId: string;
  fileName: string;
  title: string;
  organizationName: string;
  meetingDate: string;
  lastExportedAt: string;
  status: MinutesStatus;
  groupId: string;
  groupName: string;
  creatorUid: string;
  creatorEmail: string;
  creatorName: string;
  secretaryEmail: string;
  secretaryName: string;
  chairpersonEmail: string;
  chairpersonName: string;
  participantEmails: string[];
  participants: ParticipantInfo[];
  commenterEmails?: string[];
  hasExplicitCommenterEmails?: boolean;
  editorEmails?: string[];
  allowLinkInvites?: boolean;
  minutesData: MeetingMinutesData;
  templateConfig: TemplateConfig;
  createdAtMs: number;
  createdAtLabel: string;
  updatedAtMs: number;
  updatedAtLabel: string;
  closedAtMs: number | null;
  closedAtLabel: string;
  closedByUid: string;
  closedByEmail: string;
  closedByName: string;
}
