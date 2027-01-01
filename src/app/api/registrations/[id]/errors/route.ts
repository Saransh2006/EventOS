import { NextResponse } from "next/server";
import { DomainError } from "@/lib/domain";
import { exportImportErrors } from "@/lib/services/registrations";
import { requireActor } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  try {
    const actor = await requireActor();
    const csv = await exportImportErrors(actor, params.id);
    return new NextResponse(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="import-errors-${params.id}.csv"`, "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof DomainError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Export failed" }, { status: 500 });
  }
}
