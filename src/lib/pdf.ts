import PDFDocument from "pdfkit";

function render(document: PDFKit.PDFDocument, build: () => void): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    document.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
    document.on("end", () => resolve(Buffer.concat(chunks)));
    document.on("error", reject);
    build();
    document.end();
  });
}

function heading(document: PDFKit.PDFDocument, text: string) {
  document.moveDown(0.8).fontSize(15).fillColor("#1e40af").text(text).moveDown(0.3).fillColor("#000000");
}

function field(document: PDFKit.PDFDocument, label: string, value: unknown) {
  document.fontSize(10).text(`${label}: ${value === null || value === undefined || value === "" ? "Not provided" : String(value)}`, { continued: false });
}

export async function proposalPdf(input: {
  title: string;
  versionNumber: number;
  versionId: string;
  snapshot: Record<string, unknown>;
}): Promise<Buffer> {
  const document = new PDFDocument({ margin: 50, size: "A4" });
  return render(document, () => {
    document.fontSize(22).fillColor("#1e40af").text("EventOS Proposal", { align: "left" });
    document.moveDown(0.4).fontSize(11).fillColor("#000000").text(`Version ${input.versionNumber} · ${input.versionId}`);
    heading(document, input.title);
    const labels: Array<[string, string]> = [
      ["Summary", "summary"],
      ["Description", "description"],
      ["Objectives", "objectives"],
      ["Event type", "eventType"],
      ["Proposed start", "proposedStartAt"],
      ["Proposed end", "proposedEndAt"],
      ["Venue", "venue"],
      ["Organizer", "organizer"],
      ["Target audience", "targetAudience"],
      ["Expected attendance (projection)", "expectedAttendance"],
      ["Eligibility", "eligibility"],
      ["Student benefits", "benefits"],
      ["Learning outcomes", "learningOutcomes"],
      ["Requested college resources", "resourcesRequested"],
      ["Institutional benefits", "institutionalBenefits"],
      ["Risk and logistics", "riskLogistics"],
    ];
    for (const [label, key] of labels) field(document, label, input.snapshot[key]);
  });
}

export async function impactReportPdf(input: {
  eventTitle: string;
  eventCode: string;
  reportVersion: number;
  reportId: string;
  payload: {
    narrative?: Record<string, unknown>;
    comparison?: Array<Record<string, unknown>>;
    financial?: Record<string, unknown>;
  };
}): Promise<Buffer> {
  const document = new PDFDocument({ margin: 50, size: "A4" });
  return render(document, () => {
    document.fontSize(22).fillColor("#1e40af").text("EventOS Impact Report");
    document.moveDown(0.4).fontSize(11).fillColor("#000000").text(`${input.eventTitle} · ${input.eventCode}`);
    document.text(`Report version ${input.reportVersion} · ${input.reportId}`);
    heading(document, "1. Event summary");
    field(document, "Narrative", input.payload.narrative?.eventSummary);
    heading(document, "2. Proposal versus actual");
    for (const row of input.payload.comparison ?? []) {
      field(document, String(row.label ?? row.metricKey), `${String(row.actualValue ?? "Not provided")} ${String(row.unit ?? "")} (projected: ${String(row.plannedValue ?? "Not provided")}; variance: ${String(row.variance ?? "Not provided")}; ${String(row.verificationStatus ?? "NOT_PROVIDED")})`);
    }
    heading(document, "3. Outcomes and learning");
    field(document, "Outcomes", input.payload.narrative?.outcomes);
    field(document, "Learning benefits", input.payload.narrative?.learningBenefits);
    field(document, "Feedback summary", input.payload.narrative?.feedbackSummary);
    heading(document, "4. Lessons learned");
    field(document, "Lessons", input.payload.narrative?.lessonsLearned);
    heading(document, "5. Evidence and finance");
    field(document, "Financial data", input.payload.financial ? JSON.stringify(input.payload.financial) : "Not provided");
    document.moveDown(1).fontSize(9).fillColor("#555555").text("Projection, actual, verified, self-reported, estimated, and not-provided values are labelled distinctly. No participant contact list is included.");
  });
}
