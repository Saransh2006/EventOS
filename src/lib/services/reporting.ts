import { z } from "zod";
import { prisma } from "../db";
import { createNotification, recordAudit } from "../audit";
import { conflict, forbidden, invalid, notFound, type Actor } from "../domain";
import { requireEvent, requireProposal, type DbClient } from "../rbac";
import { metricSchema, reportReviewSchema, reportSchema, parseInput } from "../validation";

function parse<S extends z.ZodTypeAny>(schema: S, input: unknown): z.infer<S> {
  const result = schema.safeParse(input);
  if (!result.success) invalid("Validation failed", result.error.issues);
  return result.data;
}

type ReportAccess = Awaited<ReturnType<typeof requireEvent>>;

async function requireReportAccess(actor: Actor, eventId: string, db: DbClient = prisma): Promise<ReportAccess> {
  const access = await requireEvent(actor, eventId, db);
  if (!access.canAudit) notFound("Event not found");
  return access;
}

function jsonInput(value: unknown) {
  return JSON.parse(JSON.stringify(value)) as import("@/generated/prisma/client").Prisma.InputJsonValue;
}

async function eventContext(db: DbClient, eventId: string) {
  const event = await db.event.findUnique({
    where: { id: eventId },
    include: { approvedProposalVersion: true, proposal: true },
  });
  if (!event) notFound("Event not found");
  return event;
}

function requireManager(access: ReportAccess) {
  if (!access.canManage) forbidden("Only event organizers can change this report or close the event");
}

async function notifyReportOwners(db: DbClient, access: ReportAccess, reportId: string, decision: string) {
  const owners = await db.membership.findMany({
    where: {
      organizationId: access.event.organizationId,
      status: "ACTIVE",
      OR: [
        { scopeType: "ORGANIZATION", scopeId: access.event.organizationId, role: { in: ["ORG_ADMIN", "PLATFORM_ADMIN"] } },
        { scopeType: "CLUB", scopeId: access.event.proposal.clubId, role: { in: ["CLUB_ADMIN", "COORDINATOR"] } },
        { scopeType: "EVENT", scopeId: access.event.id, role: { in: ["CLUB_ADMIN", "COORDINATOR"] } },
      ],
    },
    select: { userId: true }, distinct: ["userId"],
  });
  for (const owner of owners) {
    if (owner.userId === access.context.userId) continue;
    await createNotification({ recipientUserId: owner.userId, organizationId: access.event.organizationId, eventId: access.event.id, type: "report.decision", title: `Report ${decision.toLowerCase().replaceAll("_", " ")}`, body: `${access.event.title} report ${reportId} was ${decision.toLowerCase().replaceAll("_", " ")}.` }, db);
  }
}

export async function upsertImpactMetric(actor: Actor, eventId: string, input: unknown) {
  const data = parse(metricSchema, input);
  if (data.actualValue !== null && data.actualValue !== undefined) {
    if (data.verificationStatus === "NOT_PROVIDED" || !data.source.trim()) invalid("An actual claim needs a source and a verification status");
  }
  if (data.verificationStatus === "VERIFIED" && !data.source.trim()) invalid("Verified claims require a source");
  return prisma.$transaction(async (db) => {
    const access = await requireReportAccess(actor, eventId, db);
    requireManager(access);
    const metric = await db.impactMetric.upsert({
      where: { eventId_metricKey: { eventId, metricKey: data.metricKey } },
      create: { eventId, ...data, source: data.source || null, updatedById: actor.id },
      update: { ...data, source: data.source || null, updatedById: actor.id },
    });
    await recordAudit({ organizationId: access.event.organizationId, eventId, actorId: actor.id, action: "impact.metric_updated", entityType: "ImpactMetric", entityId: metric.id, after: metric }, db);
    return metric;
  });
}

export async function buildImpactComparison(actor: Actor, eventId: string, db: DbClient = prisma) {
  await requireReportAccess(actor, eventId, db);
  const event = await eventContext(db, eventId);
  const snapshot = event.approvedProposalVersion.contentSnapshot as unknown as Record<string, unknown>;
  const [metrics, attendanceRecords, schedule, sponsors, budgetItems] = await Promise.all([
    db.impactMetric.findMany({ where: { eventId } }),
    db.attendance.findMany({ where: { eventId }, select: { participantId: true, checkpointKey: true, status: true } }),
    db.scheduleItem.findMany({ where: { eventId } }),
    db.sponsor.findMany({ where: { eventId } }),
    db.budgetItem.findMany({ where: { eventId } }),
  ]);
  const rows: Array<Record<string, unknown>> = [];
  const add = (row: Record<string, unknown>) => rows.push(row);
  const checkedIn = attendanceRecords.filter((record) => record.status === "CHECKED_IN");
  const actualAttendance = new Set(checkedIn.map((record) => record.participantId)).size;
  const plannedAttendance = typeof snapshot.expectedAttendance === "number" ? snapshot.expectedAttendance : null;
  add({
    metricKey: "attendance",
    label: "Checked-in attendance",
    plannedValue: plannedAttendance,
    actualValue: attendanceRecords.length ? actualAttendance : null,
    variance: attendanceRecords.length && plannedAttendance !== null ? actualAttendance - plannedAttendance : null,
    unit: "participants",
    source: attendanceRecords.length ? "Attendance records" : null,
    verificationStatus: attendanceRecords.length ? "VERIFIED" : "NOT_PROVIDED",
  });
  const agenda = Array.isArray(snapshot.agendaJson) ? snapshot.agendaJson : [];
  const completedActivities = schedule.filter((item) => item.status === "COMPLETED").length;
  add({
    metricKey: "activities",
    label: "Activities delivered",
    plannedValue: agenda.length ? agenda.length : null,
    actualValue: schedule.length ? completedActivities : null,
    variance: agenda.length && schedule.length ? completedActivities - agenda.length : null,
    unit: "activities",
    source: schedule.length ? "Run-of-show records" : null,
    verificationStatus: schedule.length ? "SELF_REPORTED" : "NOT_PROVIDED",
  });
  const guests = Array.isArray(snapshot.guestsJson) ? snapshot.guestsJson : [];
  const guestMetric = metrics.find((metric) => metric.metricKey === "guests");
  add({
    metricKey: "guests",
    label: "Speakers and guests",
    plannedValue: guests.length ? guests.length : null,
    actualValue: guestMetric?.actualValue ?? null,
    variance: guests.length && guestMetric?.actualValue != null ? guestMetric.actualValue - guests.length : null,
    unit: "people",
    source: guestMetric?.source ?? null,
    verificationStatus: guestMetric?.verificationStatus ?? "NOT_PROVIDED",
  });
  const proposedSponsors = Array.isArray(snapshot.sponsorsJson) ? snapshot.sponsorsJson : [];
  add({
    metricKey: "sponsors",
    label: "Sponsors engaged",
    plannedValue: proposedSponsors.length ? proposedSponsors.length : null,
    actualValue: sponsors.length ? sponsors.length : null,
    variance: proposedSponsors.length && sponsors.length ? sponsors.length - proposedSponsors.length : null,
    unit: "sponsors",
    source: sponsors.length ? "Sponsor records" : null,
    verificationStatus: sponsors.length ? "VERIFIED" : "NOT_PROVIDED",
  });
  const automaticKeys = new Set(["attendance", "activities", "guests", "sponsors"]);
  for (const metric of metrics.filter((metric) => !automaticKeys.has(metric.metricKey))) {
    add({
      metricKey: metric.metricKey,
      label: metric.label,
      plannedValue: metric.plannedValue,
      actualValue: metric.actualValue,
      variance: metric.plannedValue != null && metric.actualValue != null ? metric.actualValue - metric.plannedValue : null,
      unit: metric.unit,
      source: metric.source,
      verificationStatus: metric.verificationStatus,
      notes: metric.notes,
    });
  }
  const estimates = budgetItems.filter((item) => item.itemType === "ESTIMATE");
  const actuals = budgetItems.filter((item) => item.itemType === "ACTUAL");
  const financial = {
    currency: budgetItems[0]?.currency ?? sponsors[0]?.currency ?? null,
    estimatedMinor: estimates.length ? estimates.reduce((sum, item) => sum + item.amountMinor, 0) : null,
    actualMinor: actuals.length ? actuals.reduce((sum, item) => sum + item.amountMinor, 0) : null,
    sponsors: sponsors.map((sponsor) => ({
      name: sponsor.name,
      committedMinor: sponsor.committedValueMinor,
      receivedMinor: sponsor.receivedValueMinor,
      inKindMinor: sponsor.inKindValueMinor,
    })),
  };
  const evidence = await db.fileAsset.findMany({
    where: { eventId, entityType: { in: ["REPORT", "METRIC", "OUTCOME", "BUDGET", "SPONSOR_DELIVERABLE"] } },
    select: { id: true, originalFilename: true, mimeType: true, entityType: true, entityId: true, uploadedById: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  return { rows, financial, evidence, proposalVersionId: event.approvedProposalVersionId, reportEventId: event.id };
}

export async function saveReportDraft(actor: Actor, eventId: string, input: unknown) {
  const data = parse(reportSchema, input);
  return prisma.$transaction(async (db) => {
    const access = await requireReportAccess(actor, eventId, db);
    requireManager(access);
    if (access.event.status === "CLOSED") conflict("A closed event report cannot be edited");
    const latest = await db.eventReport.findFirst({ where: { eventId }, orderBy: { versionNumber: "desc" } });
    let report;
    if (latest?.status === "DRAFT") {
      report = await db.eventReport.update({ where: { id: latest.id }, data: { narrativeJson: jsonInput({ narrative: data.narrative }) } });
    } else {
      const versionNumber = (latest?.versionNumber ?? 0) + 1;
      report = await db.eventReport.create({ data: { eventId, versionNumber, narrativeJson: jsonInput({ narrative: data.narrative }), status: "DRAFT" } });
    }
    await recordAudit({ organizationId: access.event.organizationId, eventId, actorId: actor.id, action: "report.draft_saved", entityType: "EventReport", entityId: report.id, after: { versionNumber: report.versionNumber } }, db);
    return report;
  });
}

export async function submitReport(actor: Actor, eventId: string) {
  return prisma.$transaction(async (db) => {
    const access = await requireReportAccess(actor, eventId, db);
    requireManager(access);
    if (access.event.status === "CLOSED") conflict("A closed event report cannot be submitted");
    const latest = await db.eventReport.findFirst({ where: { eventId }, orderBy: { versionNumber: "desc" } });
    if (!latest) invalid("Save a report draft before submitting");
    if (latest.status === "SUBMITTED") conflict("Report is already submitted");
    const existingPayload = latest.narrativeJson as unknown as { narrative?: Record<string, unknown> };
    const narrative = parse(reportSchema, { narrative: existingPayload.narrative ?? {} }).narrative;
    for (const key of ["eventSummary", "outcomes", "learningBenefits", "feedbackSummary", "lessonsLearned"] as const) {
      if (!narrative[key].trim()) invalid(`Report section ${key} is required before submission`);
    }
    const comparison = await buildImpactComparison(actor, eventId, db);
    const payload = { narrative, comparison: comparison.rows, financial: comparison.financial, evidence: comparison.evidence, submittedAt: new Date().toISOString() };
    let report;
    if (latest.status === "DRAFT") {
      report = await db.eventReport.update({
        where: { id: latest.id },
        data: { narrativeJson: jsonInput(payload), status: "SUBMITTED", submittedAt: new Date(), submittedById: actor.id },
      });
    } else {
      report = await db.eventReport.create({
        data: { eventId, versionNumber: latest.versionNumber + 1, narrativeJson: jsonInput(payload), status: "SUBMITTED", submittedAt: new Date(), submittedById: actor.id },
      });
    }
    await recordAudit({ organizationId: access.event.organizationId, eventId, actorId: actor.id, action: "report.submitted", entityType: "EventReport", entityId: report.id, before: { versionNumber: latest.versionNumber, status: latest.status }, after: { versionNumber: report.versionNumber, status: "SUBMITTED", proposalVersionId: comparison.proposalVersionId } }, db);
    const reviewers = await db.membership.findMany({
      where: {
        organizationId: access.event.organizationId,
        status: "ACTIVE",
        OR: [
          { scopeType: "ORGANIZATION", scopeId: access.event.organizationId, role: { in: ["ORG_ADMIN", "PLATFORM_ADMIN"] } },
          { scopeType: "DEPARTMENT", scopeId: access.event.proposal.departmentId, role: { in: ["REVIEWER", "DEPARTMENT_ADMIN"] } },
        ],
      },
      select: { userId: true }, distinct: ["userId"],
    });
    for (const reviewer of reviewers) {
      if (reviewer.userId === actor.id) continue;
      await createNotification({ recipientUserId: reviewer.userId, organizationId: access.event.organizationId, eventId, type: "report.submitted", title: "Impact report awaiting review", body: `${access.event.title} report version ${report.versionNumber} was submitted.` }, db);
    }
    return report;
  });
}

export async function reviewReport(actor: Actor, reportId: string, input: unknown) {
  const data = parse(reportReviewSchema, input);
  if (data.decision !== "ACCEPTED" && !data.comments.trim()) invalid("Review comments are required for changes or incomplete status");
  return prisma.$transaction(async (db) => {
    const report = await db.eventReport.findUnique({ where: { id: reportId }, include: { event: true } });
    if (!report) notFound("Report not found");
    const access = await requireReportAccess(actor, report.eventId, db);
    if (!access.canReview) forbidden("Department reviewer access is required");
    if (report.status !== "SUBMITTED") conflict("Only a submitted report can be reviewed");
    const review = await db.reportReview.create({ data: { reportId, reviewerId: actor.id, decision: data.decision, comments: data.comments || null } });
    const updated = await db.eventReport.update({ where: { id: reportId }, data: { status: data.decision, reviewedById: actor.id, reviewComments: data.comments || null } });
    await recordAudit({ organizationId: access.event.organizationId, eventId: report.eventId, actorId: actor.id, action: "report.reviewed", entityType: "ReportReview", entityId: review.id, before: { status: report.status, reportVersion: report.versionNumber }, after: { status: data.decision, comments: data.comments || null, reportVersion: report.versionNumber } }, db);
    await notifyReportOwners(db, access, reportId, data.decision);
    return { ...updated, review };
  });
}

export async function getReportVersions(actor: Actor, eventId: string) {
  await requireReportAccess(actor, eventId);
  return prisma.eventReport.findMany({ where: { eventId }, include: { reviews: { orderBy: { createdAt: "asc" } } }, orderBy: { versionNumber: "desc" } });
}

export async function closeEvent(actor: Actor, eventId: string, input: { waiverReason?: string; waiverApprovedById?: string } = {}) {
  const data = parseInput(z.object({ waiverReason: z.string().trim().max(5000).optional(), waiverApprovedById: z.string().uuid().optional() }), input);
  return prisma.$transaction(async (db) => {
    const access = await requireReportAccess(actor, eventId, db);
    const event = await eventContext(db, eventId);
    if (event.status === "CLOSED") conflict("Event is already closed");
    const reports = await db.eventReport.findMany({ where: { eventId }, orderBy: { versionNumber: "desc" } });
    const latestReport = reports[0];
    const accepted = latestReport?.status === "ACCEPTED";
    const latestPayload = latestReport?.narrativeJson as unknown as { narrative?: Record<string, string> } | undefined;
    const narrative = latestPayload?.narrative ?? {};
    const comparison = await buildImpactComparison(actor, eventId, db);
    const attendance = comparison.rows.find((row) => row.metricKey === "attendance");
    const checklist = [
      { key: "report_accepted", label: "Latest final report accepted by department reviewer", complete: Boolean(accepted) },
      { key: "outcomes", label: "Outcomes and lessons learned recorded", complete: Boolean(narrative.outcomes?.trim() && narrative.lessonsLearned?.trim()) },
      { key: "attendance", label: "Actual attendance recorded or explicitly not provided", complete: attendance?.actualValue !== null && attendance?.actualValue !== undefined },
    ];
    const missing = checklist.filter((item) => !item.complete);
    const waiverReason = data.waiverReason?.trim();
    let waiverApproverId: string | null = null;
    if (missing.length) {
      if (!waiverReason || waiverReason.length < 3) conflict(`Close-out checklist incomplete: ${missing.map((item) => item.label).join("; ")}`);
      if (data.waiverApprovedById) {
        const approverMembership = await db.membership.findFirst({
          where: {
            userId: data.waiverApprovedById,
            organizationId: access.event.organizationId,
            status: "ACTIVE",
            OR: [
              { scopeType: "ORGANIZATION", scopeId: access.event.organizationId, role: { in: ["ORG_ADMIN", "PLATFORM_ADMIN"] } },
              { scopeType: "DEPARTMENT", scopeId: event.proposal.departmentId, role: { in: ["REVIEWER", "DEPARTMENT_ADMIN"] } },
            ],
          },
        });
        const approver = await db.user.findFirst({ where: { id: data.waiverApprovedById, accountStatus: "ACTIVE", deletedAt: null } });
        if (!approverMembership || !approver) forbidden("A department reviewer must authorize this closure waiver");
        waiverApproverId = approver.id;
      } else if (access.canReview) {
        waiverApproverId = actor.id;
      } else {
        forbidden("A department reviewer must authorize this closure waiver");
      }
    }
    if (!access.canManage && !(missing.length && waiverApproverId && access.canReview)) forbidden("Only event organizers can close an event");
    const updated = await db.event.update({
      where: { id: eventId },
      data: { status: "CLOSED", closedAt: new Date(), closedById: actor.id, closureWaiverJson: waiverReason ? jsonInput({ reason: waiverReason, missing: missing.map((item) => item.key), authorizedById: waiverApproverId }) : event.closureWaiverJson ?? undefined },
    });
    await recordAudit({ organizationId: access.event.organizationId, eventId, actorId: actor.id, action: "event.closed", entityType: "Event", entityId: eventId, before: { status: event.status }, after: { status: "CLOSED", checklist, waiverReason: waiverReason ?? null, waiverApprovedById: waiverApproverId } }, db);
    return { event: updated, checklist };
  });
}

export async function getReportPdf(actor: Actor, reportId: string): Promise<Buffer> {
  const report = await prisma.eventReport.findUnique({ where: { id: reportId }, include: { event: true } });
  if (!report) notFound("Report not found");
  await requireReportAccess(actor, report.eventId);
  const payload = report.narrativeJson as unknown as {
    narrative?: Record<string, unknown>;
    comparison?: Array<Record<string, unknown>>;
    financial?: Record<string, unknown>;
    evidence?: Array<Record<string, unknown>>;
  };
  const { impactReportPdf } = await import("../pdf");
  return impactReportPdf({ eventTitle: report.event.title, eventCode: report.event.eventCode, reportVersion: report.versionNumber, reportId: report.id, payload });
}

export async function getProposalPdf(actor: Actor, proposalId: string, versionId?: string): Promise<Buffer> {
  const access = await requireProposal(actor, proposalId);
  const version = versionId
    ? await prisma.proposalVersion.findFirst({ where: { id: versionId, proposalId } })
    : await prisma.proposalVersion.findUnique({ where: { id: access.proposal.currentVersionId ?? "" } });
  if (!version) notFound("Proposal version not found");
  const { proposalPdf } = await import("../pdf");
  return proposalPdf({ title: access.proposal.title, versionNumber: version.versionNumber, versionId: version.id, snapshot: version.contentSnapshot as unknown as Record<string, unknown> });
}
