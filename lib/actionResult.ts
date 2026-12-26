// How Server Actions called from client code report errors. Next.js hides the
// message of anything an action throws in production, so expected errors are
// returned instead.
//
// Types make it hard to miss a failure: an action wrapped in defineAction can't
// be called directly, only through callAction, which throws in the browser when
// the action returned an error.

export type ActionResult<T = null> =
  | { ok: true; data: T }
  | { ok: false; error: string };

export const UNREACHABLE_MESSAGE =
  "Couldn't reach cardIO. Check your connection and try again.";

const UNKNOWN_ERROR = "Something went wrong on the server. Please try again.";

// Supabase's message can be empty, and the UI shows nothing for an empty error.
export function fail(error: string): { ok: false; error: string } {
  return { ok: false, error: error || UNKNOWN_ERROR };
}

type ActionFn<Args extends unknown[], T> = (
  ...args: Args
) => Promise<ActionResult<T>>;

declare const useCallAction: unique symbol;

/** The action itself at runtime, but typed as not callable. */
export interface Action<Args extends unknown[], T> {
  readonly [useCallAction]: ActionFn<Args, T>;
}

export function defineAction<Args extends unknown[], T>(
  fn: ActionFn<Args, T>,
): Action<Args, T> {
  return fn as unknown as Action<Args, T>;
}

/** Thrown when no usable reply came back, so the action may still have saved. */
export class LostReplyError extends Error {}

let answered = 0;
/** How many calls have got their result (lib/pageRefresh.ts). */
export const answeredCalls = () => answered;

/** Runs an action from client code. Returns its data, or throws an Error whose
 *  message can be shown to the user. */
export async function callAction<Args extends unknown[], T>(
  action: Action<Args, T>,
  ...args: Args
): Promise<T> {
  let result: ActionResult<T>;
  try {
    result = await (action as unknown as ActionFn<Args, T>)(...args);
  } catch (e) {
    throw thrownError(e);
  }
  answered += 1;
  if (!result.ok) throw new Error(result.error);
  return result.data;
}

// The action gave no result: the connection dropped, the server crashed, or the
// action redirected.
function thrownError(e: unknown): Error {
  // Browsers reject a failed fetch with a TypeError ("Failed to fetch" in
  // Chrome, "Load failed" in Safari).
  if (e instanceof TypeError) {
    return new LostReplyError(UNREACHABLE_MESSAGE);
  }
  // The page was opened before the latest deployment. Checked by name because
  // Next's own helper can't be imported in a file the server also uses.
  if (e instanceof Error && e.name === "UnrecognizedActionError") {
    return new Error("cardIO was updated. Reload the page and try again.");
  }
  const digest = (e as { digest?: unknown } | null)?.digest;
  // Next's router is already opening the target page; this only shows until then.
  if (typeof digest === "string" && digest.startsWith("NEXT_REDIRECT")) {
    return new Error("Your session has ended. Please sign in again.");
  }
  // A crash, whose text Next hides, or a reply that isn't an action result, such
  // as the proxy's 503.
  return new LostReplyError(UNKNOWN_ERROR);
}
