/** Shown when we can't tell whether the user is signed in. */
export const AUTH_DOWN_MESSAGE =
  "cardIO can't check your sign-in right now. Please try again in a few minutes.";

export const SIGN_OUT_FAILED_MESSAGE =
  "Couldn't sign out. Please try again in a few minutes.";

/** True when Supabase Auth is unreachable, broken or rate limiting us, which says
 *  nothing about whether the user is signed in. */
export function isAuthOutage(error: { status?: number } | null): boolean {
  if (!error) return false;
  return !error.status || error.status === 429 || error.status >= 500;
}
