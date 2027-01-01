import { redirect } from "next/navigation";
import { getActor } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  redirect(await getActor() ? "/dashboard" : "/login");
}
