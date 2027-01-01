import { MutationForm } from "./mutation-form";

export type ProposalFormData = {
  title: string; summary: string; description: string; objectives: string; eventType: string;
  proposedStartAt: Date | string | null; proposedEndAt: Date | string | null; venue: string; organizer: string;
  targetAudience: string; expectedAttendance: number; capacity: number | null; eligibility: string; benefits: string;
  learningOutcomes: string; resourcesRequested: string; institutionalBenefits: string; riskLogistics: string;
  agendaJson?: unknown; guestsJson?: unknown; sponsorsJson?: unknown; budgetJson?: unknown;
};

function inputDate(value: Date | string | null | undefined) {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour") === "24" ? "00" : get("hour")}:${get("minute")}`;
}

function text(value: unknown) { return value === null || value === undefined ? "" : String(value); }
function json(value: unknown) { return value === null || value === undefined ? "" : JSON.stringify(value, null, 2); }

function Field({ label, name, value, type = "text", required = false, full = false, placeholder }: { label: string; name: string; value?: unknown; type?: string; required?: boolean; full?: boolean; placeholder?: string }) {
  return <div className={full ? "full" : ""}><label className="label" htmlFor={name}>{label}{required ? " *" : ""}</label><input className="input" id={name} name={name} type={type} defaultValue={type === "datetime-local" ? inputDate(value as Date | string | null) : text(value)} required={required} placeholder={placeholder} min={type === "number" ? "0" : undefined} step={type === "number" ? "1" : undefined} /></div>;
}

function TextArea({ label, name, value, required = false, full = true, rows = 3 }: { label: string; name: string; value?: unknown; required?: boolean; full?: boolean; rows?: number }) {
  return <div className={full ? "full" : ""}><label className="label" htmlFor={name}>{label}{required ? " *" : ""}</label><textarea className="textarea" id={name} name={name} defaultValue={text(value)} required={required} rows={rows} /></div>;
}

export function ProposalForm({ proposal, clubId, proposalId }: { proposal?: ProposalFormData; clubId?: string; proposalId?: string }) {
  const editing = Boolean(proposalId);
  return (
    <MutationForm action={editing ? "proposal.update" : "proposal.create"} hidden={{ ...(clubId ? { clubId } : {}), ...(proposalId ? { proposalId } : {}) }} submitLabel={editing ? "Save revision" : "Create draft"} className="card card-pad">
      <div className="mb-5"><h2 className="section-title">Proposal details</h2><p className="mt-1 text-xs text-slate-400">Fields marked * are required before submission. You can save a draft and return later.</p></div>
      <div className="form-grid">
        <Field label="Event title" name="title" value={proposal?.title} required full placeholder="e.g. Campus Innovation Day" />
        <TextArea label="Summary" name="summary" value={proposal?.summary} required rows={2} />
        <Field label="Event type" name="eventType" value={proposal?.eventType || "Other"} />
        <TextArea label="Description" name="description" value={proposal?.description} required rows={4} />
        <TextArea label="Objectives" name="objectives" value={proposal?.objectives} required rows={3} />
        <Field label="Proposed start" name="proposedStartAt" value={proposal?.proposedStartAt} type="datetime-local" />
        <Field label="Proposed end" name="proposedEndAt" value={proposal?.proposedEndAt} type="datetime-local" />
        <Field label="Venue" name="venue" value={proposal?.venue} required />
        <Field label="Organizer" name="organizer" value={proposal?.organizer} required />
        <Field label="Target audience" name="targetAudience" value={proposal?.targetAudience} required />
        <Field label="Expected attendance" name="expectedAttendance" value={proposal?.expectedAttendance ?? 0} type="number" required />
        <Field label="Capacity (optional)" name="capacity" value={proposal?.capacity} type="number" />
        <TextArea label="Participant eligibility" name="eligibility" value={proposal?.eligibility} required rows={2} />
        <TextArea label="Student benefits" name="benefits" value={proposal?.benefits} rows={3} />
        <TextArea label="Learning outcomes" name="learningOutcomes" value={proposal?.learningOutcomes} rows={3} />
        <TextArea label="Resources requested" name="resourcesRequested" value={proposal?.resourcesRequested} required rows={3} />
        <TextArea label="Expected institutional benefits" name="institutionalBenefits" value={proposal?.institutionalBenefits} required rows={3} />
        <TextArea label="Risk and logistics plan" name="riskLogistics" value={proposal?.riskLogistics} required rows={3} />
        <TextArea label="Agenda JSON (optional)" name="agendaJson" value={json(proposal?.agendaJson)} rows={3} />
        <TextArea label="Guests JSON (optional)" name="guestsJson" value={json(proposal?.guestsJson)} rows={3} />
        <TextArea label="Sponsors JSON (optional)" name="sponsorsJson" value={json(proposal?.sponsorsJson)} rows={3} />
        <TextArea label="Budget JSON (optional)" name="budgetJson" value={json(proposal?.budgetJson)} rows={3} />
      </div>
    </MutationForm>
  );
}
