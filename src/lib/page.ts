import { notFound, redirect } from "next/navigation";
import { DomainError } from "./domain";

/** Convert expected domain denials into framework responses at page boundaries.
 * API routes handle the same errors with their original 401/403/404 statuses. */
export function withPageErrors<Args extends unknown[], Result>(page: (...args: Args) => Promise<Result>) {
  return async (...args: Args): Promise<Result> => {
    try {
      return await page(...args);
    } catch (error) {
      if (error instanceof DomainError) {
        if (error.status === 401) redirect("/login");
        if (error.status === 403 || error.status === 404) notFound();
      }
      throw error;
    }
  };
}
