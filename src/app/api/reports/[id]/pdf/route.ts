import { NextResponse } from "next/server";
import { DomainError } from "@/lib/domain";
import { getReportPdf } from "@/lib/services/reporting";
import { requireActor } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  try {
    const actor = await requireActor();
    const buffer = await getReportPdf(actor, params.id);
    return new NextResponse(new Uint8Array(buffer), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="impact-report-${params.id}.pdf"`, "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof DomainError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "PDF could not be generated" }, { status: 500 });
  }
}
