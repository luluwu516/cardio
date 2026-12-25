// Rules for changing a card quantity safely. The browser sends the quantity the
// user wants (`target`) and the one they saw when they started (`expected`), and
// the server writes only if the stored quantity is still `expected`. So sending
// the same change twice, after its reply was lost, can't add it twice, and two
// devices can't overwrite each other.

export interface QuantityChange {
  expected: number;
  target: number;
}

/** An unconfirmed change on the screen. `expected` is fixed by the first press:
 *  taking it from newer page data would add a change that was already saved. */
export interface QuantityEdit extends QuantityChange {
  /** A save failed, so the server may or may not have stored `target`. */
  unsure?: boolean;
}

export interface QuantityOutcome {
  /** False: the quantity was changed elsewhere and nothing was written. */
  saved: boolean;
  /** The stored quantity now; 0 when there is no row. */
  quantity: number;
}

/** Postgres: the row an insert would create already exists. */
export const UNIQUE_VIOLATION = "23505";

export const CONFLICT_MESSAGE =
  "The quantity was changed somewhere else, so your change wasn't saved. The latest quantity is shown.";

/** The edit after one press of − or +, or null when nothing is left to save. */
export function stepEdit(
  edit: QuantityEdit | null,
  current: number,
  sign: 1 | -1,
): QuantityEdit | null {
  const base = edit ?? { expected: current, target: current };
  const target = base.target + sign;
  if (target < 0) return edit;
  // Back at the start is still worth sending after a failed save: `target` may
  // have been stored, and only the server can tell.
  if (target === base.expected && !base.unsure) return null;
  return { ...base, target };
}

/** What is left after the user cancels an edit: a message when a failed save may
 *  have stored it anyway, or null when nothing was sent. */
export function cancelMessage(edit: QuantityEdit): string | null {
  return edit.unsure
    ? "Cancelled, but an earlier try may have been saved. Open this page again to check."
    : null;
}

/** Server Action arguments aren't checked at runtime, so check them here. */
export function isValidChange(change: QuantityChange): boolean {
  const ok = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
  return ok(change?.expected) && ok(change?.target);
}

/** Which write to try. Update and delete must also match `expected` in the same
 *  query; insert relies on the table's unique key. */
export function planWrite(
  change: QuantityChange,
): "insert" | "update" | "delete" {
  if (change.target === 0) return "delete";
  return change.expected === 0 ? "insert" : "update";
}

/** The result when the write matched no row, from the quantity read afterwards
 *  (undefined when there is no row). Already at `target` means an earlier try
 *  was saved. */
export function outcomeWithoutWrite(
  target: number,
  stored: number | undefined,
): QuantityOutcome {
  const quantity = stored ?? 0;
  return { saved: quantity === target, quantity };
}
