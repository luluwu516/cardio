import { fail, type ActionResult } from "@/lib/actionResult";
import { loadFailed } from "@/lib/dbError";

/** PostgREST silently cuts every answer off at 1000 rows. */
export const PAGE_ROWS = 1000;
export const BEFORE_FIRST_ID = "00000000-0000-0000-0000-000000000000";

/**
 * Reads a query of any length. `page` gets the last row read so far and asks for
 * the PAGE_ROWS rows after it. Not .range(): it counts rows, so deleting one
 * meanwhile would skip another. Any failed page fails the whole read, because rows
 * that are missing would look like rows that don't exist. `what` is for the message.
 */
export async function readAll<T>(
  what: string,
  page: (
    last: T | undefined,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<ActionResult<T[]>> {
  const rows: T[] = [];
  for (;;) {
    const { data, error } = await page(rows.at(-1));
    if (error) return fail(loadFailed(what, error));
    const chunk = (data ?? []) as T[];
    for (const row of chunk) rows.push(row);
    if (chunk.length < PAGE_ROWS) return { ok: true, data: rows };
  }
}
