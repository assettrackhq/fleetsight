// The schedulable configuration of a saved report: one durable row per report, in the explicit
// organisation IANA zone. A paused schedule keeps its raw recipient roster; enabling is where the
// saved report, current recipient roster and mail configuration are checked again.
import { can, type ReportSchedule, ROLES, type Role } from '@routly/contract';
import { eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { type ReportScheduleRow, reportSchedule, type User, user } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { mailConfigured } from '../../infra/mail.js';
import { installZone } from '../settings/index.js';
import { recipientsFor } from '../timeAlerts/index.js';
import { expandStoredDriverSpec } from './driverScopes.js';
import { getSavedReport, parseSpec, type SavedTemplate } from './report.js';
import { nextBoundary } from './scheduleBoundary.js';
import {
  type ParsedSchedule,
  parseScheduleInput,
  refuse,
  type ScheduleRefusal,
} from './scheduleInput.js';

export type ScheduleActor = { id: string | null; name: string; role?: string | null };
export type { ScheduleRefusal } from './scheduleInput.js';
export type ScheduleSaveResult = ReportSchedule | ScheduleRefusal;

const PROBE = { from: '2000-01-01', to: '2000-01-01' };

const iso = (value: Date | null | undefined): string | null => value?.toISOString() ?? null;

export function shownSchedule(row: ReportScheduleRow): ReportSchedule {
  return {
    id: row.id,
    reportId: row.reportId,
    cadence: row.cadence,
    atTime: row.atTime,
    dayOfWeek: row.dayOfWeek,
    dayOfMonth: row.dayOfMonth,
    zone: row.zone,
    zoneSource: row.zoneSource,
    recipientIds: row.recipientIds ?? null,
    enabled: row.enabled,
    nextRunAt: iso(row.nextRunAt),
    nextWall: row.nextWall,
    nextDst: row.nextDst,
    lastRunAt: iso(row.lastRunAt),
    lastStatus: row.lastStatus,
    lastError: row.lastError,
    lastRunId: row.lastRunId,
    principalId: row.principalId,
    principalName: row.principalName,
    createdBy: row.createdBy,
    createdByName: row.createdByName,
    updatedBy: row.updatedBy,
    updatedByName: row.updatedByName,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export type ScheduleMember = {
  id: string;
  name: string;
  role: Role;
  measurement?: User['measurement'];
};

export const isActiveConsoleRole = (role: string): role is Role =>
  (ROLES as readonly string[]).includes(role) && !role.startsWith('uiGuest_');

/** Manual retry is an execution of a fixed schedule boundary by the authenticated session
 * member, never by the persisted scheduling principal. The member and role come from the live
 * user row so a stale guard fixture or a demotion/removal cannot carry an old authorization. */
export async function currentRetryMember(
  actor: ScheduleActor | null | undefined,
): Promise<ScheduleMember | ScheduleRefusal> {
  const id = typeof actor?.id === 'string' ? actor.id.trim() : '';
  if (!id)
    return {
      error: 'An authenticated organization member is required to retry a scheduled report.',
      status: 403,
    };
  const [found] = await db
    .select({
      id: user.id,
      name: user.name,
      role: user.role,
      measurement: user.measurement,
    })
    .from(user)
    .where(eq(user.id, id))
    .limit(1);
  if (!found)
    return {
      error: 'Only a current organization member may retry a scheduled report.',
      status: 403,
    };
  if (!isActiveConsoleRole(found.role))
    return {
      error: 'Only an active organization member may retry a scheduled report.',
      status: 403,
    };
  if (!can(found.role, 'report.run'))
    return { error: 'not allowed: report.run', status: 403, forbidden: true };
  return found;
}

async function currentMember(actor: ScheduleActor): Promise<ScheduleMember | ScheduleRefusal> {
  const id = typeof actor.id === 'string' ? actor.id.trim() : '';
  if (!id)
    return {
      error: 'An authenticated organization member is required to schedule a report.',
      status: 403,
    };
  const [found] = await db
    .select({ id: user.id, name: user.name, role: user.role })
    .from(user)
    .where(eq(user.id, id))
    .limit(1);
  if (!found)
    return { error: 'Only a current organization member may schedule a report.', status: 403 };
  if (!isActiveConsoleRole(found.role))
    return { error: 'Only an active organization member may schedule a report.', status: 403 };
  if (!can(found.role, 'report.save'))
    return { error: 'not allowed: report.save', status: 403, forbidden: true };
  return { id: found.id, name: found.name, role: found.role };
}

async function enabledChecks(
  report: SavedTemplate,
  input: ParsedSchedule,
  member: ScheduleMember,
): Promise<{ recipients: string[] } | ScheduleRefusal> {
  if (!can(member.role, 'report.run'))
    return refuse(undefined, 'The scheduling principal must hold report.run.', 403);
  const usable = parseSpec({ ...report.spec, window: PROBE });
  if ('error' in usable) return refuse(undefined, usable.error);
  const expanded = await expandStoredDriverSpec(report.spec, member.role);
  if ('error' in expanded)
    return {
      error: expanded.error,
      status: expanded.forbidden ? 403 : 400,
      ...(expanded.forbidden ? { forbidden: true as const } : {}),
    };
  const recipients = input.recipientIds;
  if (!recipients || recipients.length === 0) {
    return refuse(
      'recipientIds',
      'recipientIds: choose at least one active console recipient before enabling the schedule',
    );
  }
  const checked = await recipientsFor(recipients);
  if ('error' in checked) return refuse('recipientIds', checked.error);
  if (!mailConfigured()) {
    return refuse(
      'mail',
      'mail: mail delivery is not configured on this install. Set FS_SMTP_URL and FS_MAIL_FROM.',
    );
  }
  return { recipients };
}

/** Create or replace the one schedule of a saved report. Pausing never resolves raw recipients. */
export async function saveSchedule(
  reportId: string,
  input: unknown,
  actor: ScheduleActor,
): Promise<ScheduleSaveResult> {
  const parsed = parseScheduleInput(input);
  if ('error' in parsed) return parsed;
  const member = await currentMember(actor);
  if ('error' in member) return member;
  const report = await getSavedReport(reportId);
  if (!report) return { error: 'no such report', status: 404 };
  const zone = await installZone();
  if (parsed.zone !== undefined && parsed.zone !== zone) {
    return refuse(
      'zone',
      `zone: the organisation time zone is ${zone}; a schedule uses the organisation zone`,
    );
  }
  const [existing] = await db
    .select()
    .from(reportSchedule)
    .where(eq(reportSchedule.reportId, reportId))
    .limit(1);
  // The principal is the member who created or last enabled the schedule. Editing an already
  // enabled schedule, or pausing one, keeps that person; only creating enabled or moving from
  // paused to enabled transfers the schedule to the member making that change.
  const principal =
    existing && !(parsed.enabled && !existing.enabled)
      ? { id: existing.principalId, name: existing.principalName }
      : { id: member.id, name: member.name };
  let recipients: string[] | null = null;
  if (parsed.enabled) {
    const checked = await enabledChecks(report, parsed, member);
    if ('error' in checked) return checked;
    recipients = checked.recipients;
  } else {
    recipients = parsed.recipientIds ?? null;
  }
  const now = new Date();
  const boundary = parsed.enabled
    ? nextBoundary(
        {
          cadence: parsed.cadence,
          atTime: parsed.atTime,
          dayOfWeek: parsed.dayOfWeek,
          dayOfMonth: parsed.dayOfMonth,
          zone,
        },
        now.getTime(),
      )
    : null;
  if (parsed.enabled && !boundary) {
    return refuse(
      undefined,
      'No future boundary exists for this schedule in the organisation zone.',
    );
  }
  const created = {
    id: newId(),
    reportId,
    cadence: parsed.cadence,
    atTime: parsed.atTime,
    dayOfWeek: parsed.dayOfWeek,
    dayOfMonth: parsed.dayOfMonth,
    zone,
    zoneSource: 'organization',
    recipientIds: recipients,
    enabled: parsed.enabled,
    nextRunAt: boundary?.at ?? null,
    nextWall: boundary?.wall ?? null,
    nextDst: boundary?.dst ?? null,
    principalId: principal.id,
    principalName: principal.name,
    createdBy: member.id,
    createdByName: member.name,
    updatedBy: member.id,
    updatedByName: member.name,
    createdAt: now,
    updatedAt: now,
  };
  const [row] = await db
    .insert(reportSchedule)
    .values(created)
    .onConflictDoUpdate({
      target: [reportSchedule.orgId, reportSchedule.reportId],
      set: {
        cadence: created.cadence,
        atTime: created.atTime,
        dayOfWeek: created.dayOfWeek,
        dayOfMonth: created.dayOfMonth,
        zone: created.zone,
        zoneSource: created.zoneSource,
        recipientIds: created.recipientIds,
        enabled: created.enabled,
        nextRunAt: created.nextRunAt,
        nextWall: created.nextWall,
        nextDst: created.nextDst,
        principalId: created.principalId,
        principalName: created.principalName,
        updatedBy: created.updatedBy,
        updatedByName: created.updatedByName,
        updatedAt: created.updatedAt,
      },
    })
    .returning();
  return shownSchedule(row!);
}

export async function readSchedule(reportId: string): Promise<ReportSchedule | null> {
  const rows = await db
    .select()
    .from(reportSchedule)
    .where(eq(reportSchedule.reportId, reportId))
    .limit(1);
  return rows[0] ? shownSchedule(rows[0]) : null;
}

export async function deleteSchedule(reportId: string): Promise<boolean> {
  const deleted = await db
    .delete(reportSchedule)
    .where(eq(reportSchedule.reportId, reportId))
    .returning({ id: reportSchedule.id });
  return deleted.length > 0;
}
