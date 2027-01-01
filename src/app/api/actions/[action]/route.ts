import { NextResponse } from "next/server";
import { DomainError } from "@/lib/domain";
import { executeMutation, executePublicMutation } from "@/lib/mutations";
import { requireActor } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: { action: string } }) {
  try {
    const formData = await request.formData();
    const publicActions = new Set(["invitation.accept", "password.request", "password.reset"]);
    const result = publicActions.has(params.action)
      ? await executePublicMutation(params.action, formData)
      : await executeMutation(await requireActor(), params.action, formData);
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof DomainError) {
      return NextResponse.json({ error: error.message, code: error.code, details: error.details }, { status: error.status });
    }
    console.error("Mutation failed", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ error: "The operation could not be completed." }, { status: 500 });
  }
}
