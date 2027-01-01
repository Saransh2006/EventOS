import { NextResponse } from "next/server";
import { DomainError } from "@/lib/domain";
import { readPrivateFile } from "@/lib/storage";
import { requireActor } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  try {
    const actor = await requireActor();
    const file = await readPrivateFile(actor, params.id);
    const filename = file.asset.originalFilename.replace(/[^a-zA-Z0-9._-]/g, "_");
    return new NextResponse(new Uint8Array(file.buffer), { headers: { "Content-Type": file.contentType, "Content-Disposition": `inline; filename="${filename}"`, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof DomainError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "File could not be read" }, { status: 500 });
  }
}
