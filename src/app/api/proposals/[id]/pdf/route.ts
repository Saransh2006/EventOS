import { NextResponse } from "next/server";
import { DomainError } from "@/lib/domain";
import { getProposalPdf } from "@/lib/services/reporting";
import { requireActor } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: { id: string } }) {
  try {
    const actor = await requireActor();
    const version = new URL(request.url).searchParams.get("version") ?? undefined;
    const buffer = await getProposalPdf(actor, params.id, version);
    return new NextResponse(new Uint8Array(buffer), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="proposal-${params.id}.pdf"`, "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof DomainError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "PDF could not be generated" }, { status: 500 });
  }
}
