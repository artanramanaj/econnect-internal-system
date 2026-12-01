import { ProjectStatus } from '../../core/models/project.model';

/**
 * Pill colours per status, shared by the list and the project page. Before
 * work starts neutral/blue, running green, paused amber, ended grey or red.
 */
export const PROJECT_STATUS_CLASSES: Record<ProjectStatus, string> = {
  PLANNING: 'bg-grp-user-bg text-grp-user-fg',
  SCHEDULED: 'bg-pill-bg text-pill-fg',
  IN_PROGRESS: 'bg-yes-bg text-yes-fg',
  ON_HOLD: 'bg-grp-tl-bg text-grp-tl-fg',
  COMPLETED: 'bg-yes-bg text-yes-fg',
  CLOSED: 'bg-grp-tech-bg text-grp-tech-fg',
  CANCELLED: 'bg-danger/10 text-danger',
};

/** Statuses in which a passed deadline no longer matters. */
const ENDED: readonly ProjectStatus[] = ['COMPLETED', 'CLOSED', 'CANCELLED'];

/** "2026-12-01" for today, in the user's own time zone — comparable as text. */
export function todayIso(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** The contract deadline has passed and the project is still open. */
export function isOverdue(project: { status: ProjectStatus; contractDeadline: string }): boolean {
  return !ENDED.includes(project.status) && project.contractDeadline < todayIso();
}

/** A calendar day ("2026-12-31") in the given locale: "31 Dec 2026". */
export function formatDay(day: string, locale: string): string {
  // Noon, so no time zone can shift the day.
  return new Date(`${day}T12:00:00`).toLocaleDateString(locale, { dateStyle: 'medium' });
}
