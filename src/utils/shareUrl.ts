/**
 * Builds canonical shareable URLs for invites and direct minutes links
 * based on the current active application origin.
 */
export function getShareableBaseUrl(): URL | null {
  if (typeof window === 'undefined') return null;
  const pathname = window.location.pathname || '/';
  return new URL(pathname, window.location.origin);
}

export function buildInviteShareUrl(token: string): string {
  const base = getShareableBaseUrl();
  if (!base) return `/?invite=${encodeURIComponent(token)}`;
  base.searchParams.set('invite', token);
  return base.toString();
}

export function buildDirectMinutesShareUrl(minutesId: string, confirmAttendee = false): string {
  const base = getShareableBaseUrl();
  if (!base) {
    return `/?minutes=${encodeURIComponent(minutesId)}${confirmAttendee ? '&confirmAttendee=1' : ''}`;
  }
  base.searchParams.set('minutes', minutesId);
  if (confirmAttendee) {
    base.searchParams.set('confirmAttendee', '1');
  }
  return base.toString();
}
