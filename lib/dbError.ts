// Turns failed database and card API calls into text for the user. Server only: the
// original error goes to the server log, where it helps, and never to the page.

interface CallError {
  message: string;
  /** Set by the database. Missing when no answer came from it. */
  code?: string;
}

const RETRY = "Please try again in a few minutes.";

/** For writes that are safe to repeat. The others need their own text. */
const MAY_BE_SAVED =
  "The database didn't answer, so this may already be saved. Open the page again to check, or try again: it won't be saved twice.";

/** Logs the error without personal data. `details` and `hint` are left out because
 *  they can hold whole rows, and so is the rejected value that Postgres quotes. */
export function logError(error: unknown) {
  const { code, message } = error as CallError;
  const text = String(message).replace(/: "[^]*"/, ': "…"').slice(0, 200);
  console.error("[cardio]", code || "no code", text);
}

export function loadFailed(what: string, error: unknown): string {
  logError(error);
  return `Couldn't load ${what}. ${RETRY}`;
}

/** Something failed before the write was sent. */
export function notSaved(error: CallError): string {
  logError(error);
  return `This wasn't saved because the database had a problem. ${RETRY}`;
}

/** The write itself failed. Without a code its answer was lost, so it may have
 *  worked: `mayBeSaved` tells the user what to check. */
export function saveFailed(error: CallError, mayBeSaved = MAY_BE_SAVED): string {
  if (error.code) return notSaved(error);
  logError(error);
  return mayBeSaved;
}
