import { z } from "zod";
import { prisma } from "../db";
import { recordAudit } from "../audit";
import { invalid, minorUnits, notFound, type Actor } from "../domain";
import { requireEventRole, type DbClient } from "../rbac";
import { budgetSchema, sponsorSchema, parseInput } from "../validation";

function parse<S extends z.ZodTypeAny>(schema: S, input: unknown): z.infer<S> {
  const result = schema.safeParse(input);
  if (!result.success) invalid("Validation failed", result.error.issues);
  return result.data;
}

async function assertEvidence(db: DbClient, organizationId: string, eventId: string, fileId?: string | null) {
  if (!fileId) return;
  const file = await db.fileAsset.findFirst({ where: { id: fileId, organizationId, eventId } });
  if (!file) notFound("Evidence file not found in this event");
}

async function assertCurrency(db: DbClient, eventId: string, currency: string, excludeItemId?: string) {
  const [budget, sponsor] = await Promise.all([
    db.budgetItem.findFirst({ where: { eventId, ...(excludeItemId ? { id: { not: excludeItemId } } : {}) }, select: { currency: true } }),
    db.sponsor.findFirst({ where: { eventId }, select: { currency: true } }),
  ]);
  const existing = budget?.currency ?? sponsor?.currency;
  if (existing && existing !== currency) invalid(`Event currency must remain ${existing}`);
}

export async function createBudgetItem(actor: Actor, eventId: string, input: unknown) {
  const data = parse(budgetSchema, input);
  minorUnits(data.amountMinor);
  return prisma.$transaction(async (db) => {
    const access = await requireEventRole(actor, eventId, "finance:write", db);
    await assertCurrency(db, eventId, data.currency);
    await assertEvidence(db, access.event.organizationId, eventId, data.evidenceFileId);
    const item = await db.budgetItem.create({
      data: {
        eventId,
        itemType: data.itemType,
        category: data.category,
        description: data.description,
        amountMinor: data.amountMinor,
        currency: data.currency,
        entryDate: data.entryDate,
        evidenceFileId: data.evidenceFileId,
        enteredById: actor.id,
      },
    });
    await recordAudit({ organizationId: access.event.organizationId, eventId, actorId: actor.id, action: "budget.item_created", entityType: "BudgetItem", entityId: item.id, after: item }, db);
    return item;
  });
}

export async function createSponsor(actor: Actor, eventId: string, input: unknown) {
  const data = parse(sponsorSchema, input);
  if (data.committedValueMinor !== null && data.committedValueMinor !== undefined) minorUnits(data.committedValueMinor, "Committed value");
  if (data.receivedValueMinor !== null && data.receivedValueMinor !== undefined) minorUnits(data.receivedValueMinor, "Received value");
  if (data.inKindValueMinor !== null && data.inKindValueMinor !== undefined) minorUnits(data.inKindValueMinor, "In-kind value");
  if (data.committedValueMinor != null && data.receivedValueMinor != null && data.receivedValueMinor > data.committedValueMinor) {
    invalid("Received cash cannot exceed the committed cash value");
  }
  return prisma.$transaction(async (db) => {
    const access = await requireEventRole(actor, eventId, "finance:write", db);
    await assertCurrency(db, eventId, data.currency);
    const sponsor = await db.sponsor.create({
      data: {
        eventId,
        name: data.name,
        contact: data.contact || null,
        contributionType: data.contributionType,
        committedValueMinor: data.committedValueMinor,
        receivedValueMinor: data.receivedValueMinor,
        inKindValueMinor: data.inKindValueMinor,
        currency: data.currency,
        inKindDescription: data.inKindDescription || null,
        agreedBenefits: data.agreedBenefits || null,
      },
    });
    await recordAudit({ organizationId: access.event.organizationId, eventId, actorId: actor.id, action: "sponsor.created", entityType: "Sponsor", entityId: sponsor.id, after: sponsor }, db);
    return sponsor;
  });
}

export async function createSponsorDeliverable(
  actor: Actor,
  sponsorId: string,
  input: { description: string; dueAt?: Date; status?: "PLANNED" | "IN_PROGRESS" | "DELIVERED"; evidenceFileId?: string },
) {
  const data = parseInput(z.object({ description: z.string().trim().min(1).max(1000), dueAt: z.coerce.date().optional(), status: z.enum(["PLANNED", "IN_PROGRESS", "DELIVERED"]).default("PLANNED"), evidenceFileId: z.string().uuid().optional() }), input);
  return prisma.$transaction(async (db) => {
    const sponsor = await db.sponsor.findUnique({ where: { id: sponsorId }, include: { event: true } });
    if (!sponsor) notFound("Sponsor not found");
    const access = await requireEventRole(actor, sponsor.eventId, "finance:write", db);
    await assertEvidence(db, access.event.organizationId, sponsor.eventId, data.evidenceFileId);
    const deliverable = await db.sponsorDeliverable.create({
      data: {
        sponsorId,
        description: data.description,
        dueAt: data.dueAt,
        status: data.status,
        deliveredAt: data.status === "DELIVERED" ? new Date() : null,
        evidenceFileId: data.evidenceFileId,
      },
    });
    await recordAudit({ organizationId: access.event.organizationId, eventId: sponsor.eventId, actorId: actor.id, action: "sponsor.deliverable_created", entityType: "SponsorDeliverable", entityId: deliverable.id, after: deliverable }, db);
    return deliverable;
  });
}

export async function updateSponsorDeliverable(
  actor: Actor,
  deliverableId: string,
  input: { status: "PLANNED" | "IN_PROGRESS" | "DELIVERED"; evidenceFileId?: string },
) {
  const data = parseInput(z.object({ status: z.enum(["PLANNED", "IN_PROGRESS", "DELIVERED"]), evidenceFileId: z.string().uuid().optional() }), input);
  return prisma.$transaction(async (db) => {
    const deliverable = await db.sponsorDeliverable.findUnique({ where: { id: deliverableId }, include: { sponsor: { include: { event: true } } } });
    if (!deliverable) notFound("Sponsor deliverable not found");
    const access = await requireEventRole(actor, deliverable.sponsor.eventId, "finance:write", db);
    await assertEvidence(db, access.event.organizationId, deliverable.sponsor.eventId, data.evidenceFileId);
    const updated = await db.sponsorDeliverable.update({
      where: { id: deliverableId },
      data: { status: data.status, deliveredAt: data.status === "DELIVERED" ? deliverable.deliveredAt ?? new Date() : null, evidenceFileId: data.evidenceFileId ?? deliverable.evidenceFileId },
    });
    await recordAudit({ organizationId: access.event.organizationId, eventId: deliverable.sponsor.eventId, actorId: actor.id, action: "sponsor.deliverable_updated", entityType: "SponsorDeliverable", entityId: deliverableId, before: deliverable, after: updated }, db);
    return updated;
  });
}

/** A total is null until every relevant value is present; missing never becomes zero. */
function sumMinor(values: Array<number | null>, present: boolean): number | null {
  if (!present || values.length === 0 || values.some((value) => value === null)) return null;
  const total = values.reduce<number>((sum, value) => sum + (value as number), 0);
  if (!Number.isSafeInteger(total)) invalid("Financial total exceeds the supported integer range");
  return total;
}

export async function financeSummary(actor: Actor, eventId: string) {
  await requireEventRole(actor, eventId, "finance");
  const [budgetItems, sponsors, deliverables] = await Promise.all([
    prisma.budgetItem.findMany({ where: { eventId } }),
    prisma.sponsor.findMany({ where: { eventId }, include: { deliverables: true } }),
    prisma.sponsorDeliverable.findMany({ where: { sponsor: { eventId } } }),
  ]);
  const estimates = budgetItems.filter((item) => item.itemType === "ESTIMATE");
  const actuals = budgetItems.filter((item) => item.itemType === "ACTUAL");
  const estimateTotal = sumMinor(estimates.map((item) => item.amountMinor), estimates.length > 0);
  const actualTotal = sumMinor(actuals.map((item) => item.amountMinor), actuals.length > 0);
  // Cash/other commitments and in-kind support are separate measures. A missing
  // value on any relevant row makes that measure incomplete rather than zero.
  const cashSponsors = sponsors.filter((sponsor) => sponsor.contributionType !== "IN_KIND");
  const inKindSponsors = sponsors.filter((sponsor) => sponsor.contributionType === "IN_KIND");
  const committed = sumMinor(cashSponsors.map((sponsor) => sponsor.committedValueMinor), cashSponsors.length > 0);
  const received = sumMinor(cashSponsors.map((sponsor) => sponsor.receivedValueMinor), cashSponsors.length > 0);
  const inKind = sumMinor(inKindSponsors.map((sponsor) => sponsor.inKindValueMinor), inKindSponsors.length > 0);
  const currency = budgetItems[0]?.currency ?? sponsors[0]?.currency ?? null;
  return {
    currency,
    budget: {
      estimateTotalMinor: estimateTotal,
      actualTotalMinor: actualTotal,
      varianceMinor: estimateTotal !== null && actualTotal !== null ? actualTotal - estimateTotal : null,
      estimateProvided: estimateTotal !== null,
      actualProvided: actualTotal !== null,
      items: budgetItems,
    },
    sponsors: {
      committedValueMinor: committed,
      receivedValueMinor: received,
      inKindValueMinor: inKind,
      committedProvided: committed !== null,
      receivedProvided: received !== null,
      inKindProvided: inKind !== null,
      items: sponsors,
      deliverables,
    },
  };
}

export async function listBudgetItems(actor: Actor, eventId: string) {
  await requireEventRole(actor, eventId, "finance");
  return prisma.budgetItem.findMany({ where: { eventId }, orderBy: { createdAt: "asc" } });
}

export async function listSponsors(actor: Actor, eventId: string) {
  await requireEventRole(actor, eventId, "finance");
  return prisma.sponsor.findMany({ where: { eventId }, include: { deliverables: true }, orderBy: { name: "asc" } });
}
