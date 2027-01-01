export const reportStatuses = ['done', 'failed'] as const;
export type ReportStatus = (typeof reportStatuses)[number];

const waitingSuffix = ' is still working on it; its report will land in this chat.';

export function handoffReceipt(recipients: string, language: 'en' | 'fr'): string {
  return language === 'fr'
    ? `Demande transmise à ${recipients}. Le résultat arrivera ici.`
    : `Handed off to ${recipients}. The result will appear here.`;
}

export function waitingNotice(name: string): string {
  return name + waitingSuffix;
}

export function waitingReporter(content: string): string | null {
  return content.endsWith(waitingSuffix) ? content.slice(0, -waitingSuffix.length) : null;
}

export function shortReportId(correlationId: string): string {
  return correlationId
    .replace(/[^0-9a-f]/gi, '')
    .slice(0, 8)
    .toLowerCase();
}

export function reportTag(status: ReportStatus, correlationId: string): string {
  return `task report [${status}] #${shortReportId(correlationId)}`;
}

const tagPattern = /^task report \[(done|failed)\] #([0-9a-f]{1,8})$/;

export function readReportTag(tag: string): { status: ReportStatus; id: string } | null {
  const match = tagPattern.exec(tag);
  if (match === null) {
    return null;
  }
  return { status: match[1] === 'failed' ? 'failed' : 'done', id: match[2] ?? '' };
}
