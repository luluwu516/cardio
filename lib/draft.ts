// Rules for text the user is typing over a value stored on the server. The draft
// is kept apart from the stored value, so a field nobody typed in always shows
// the latest value and never writes an old one back.

export interface Draft {
  text: string;
  /** Saves waiting for a reply. Next.js runs them one at a time, in order. */
  sending: number;
  /** The text sent last. */
  sent: string;
  /** What our last save stored, until newer page data arrives. */
  known?: string;
  /** The last save failed, so the server may or may not have stored `sent`. */
  unsure: boolean;
  error: string | null;
}

const EMPTY: Draft = {
  text: "",
  sending: 0,
  sent: "",
  unsure: false,
  error: null,
};

export function typeDraft(draft: Draft | undefined, text: string): Draft {
  return { ...(draft ?? EMPTY), text, error: null };
}

/** Whether the draft holds text that is neither stored nor on its way. The
 *  server trims, so spaces around the text don't count. */
export function needsSave(draft: Draft | undefined, stored: string): boolean {
  if (!draft) return false;
  const text = draft.text.trim();
  if (draft.sending > 0) return text !== draft.sent;
  // Also when the text is back at the old value: a failed save may have worked.
  if (draft.unsure) return true;
  return text !== (draft.known ?? stored).trim();
}

export function startSave(draft: Draft): Draft {
  return {
    ...draft,
    sending: draft.sending + 1,
    sent: draft.text.trim(),
    error: null,
  };
}

/** After the reply for `text`. The draft stays, because the page may still hold
 *  the old value and the user may have typed more. */
export function endSave(
  draft: Draft,
  text: string,
  error: string | null,
): Draft {
  const rest = { ...draft, sending: draft.sending - 1 };
  return error === null
    ? { ...rest, known: text, unsure: false, error: null }
    : { ...rest, unsure: true, error };
}

/** The draft once the page has newer data, or undefined when nothing in it is
 *  left to save, so the field shows the stored value again. */
export function refreshDraft(draft: Draft, stored: string): Draft | undefined {
  if (draft.sending > 0) return draft;
  if (draft.text.trim() === stored.trim()) return undefined;
  if (!needsSave(draft, stored)) return undefined;
  return { ...draft, known: undefined };
}
