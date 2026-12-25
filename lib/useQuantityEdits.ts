"use client";

import { useState, useTransition } from "react";

import {
  cancelMessage,
  CONFLICT_MESSAGE,
  stepEdit,
  type QuantityChange,
  type QuantityEdit,
  type QuantityOutcome,
} from "@/lib/quantity";

interface Entry {
  /** Shown with an error when the card itself isn't on the screen. */
  name: string;
  edit: QuantityEdit | null;
  saving: boolean;
  error: string | null;
  /** The stored quantity from the last reply, until newer page data arrives. */
  known?: number;
}

export interface QuantityProblem {
  key: string;
  name: string;
  message: string;
}

/** An unconfirmed change whose card isn't on the screen. */
export interface HiddenEdit {
  key: string;
  name: string;
  expected: number;
  target: number;
  saving: boolean;
  error: string | null;
}

/**
 * Unconfirmed −/+ changes, one per key. `quantities` holds the page's current
 * numbers (a missing key means none) and must be memoized: a new Map means the
 * server sent new data.
 */
export function useQuantityEdits(quantities: ReadonlyMap<string, number>) {
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [, startTransition] = useTransition();

  const [seen, setSeen] = useState(quantities);
  if (seen !== quantities) {
    setSeen(quantities);
    setEntries((prev) => {
      const next: Record<string, Entry> = {};
      for (const [key, entry] of Object.entries(prev)) {
        const { edit, saving, error } = entry;
        if (saving) next[key] = entry;
        // Already at the target: an earlier try was saved, so drop the edit.
        else if (edit && (quantities.get(key) ?? 0) !== edit.target)
          next[key] = { ...entry, known: undefined };
        else if (!edit && error) next[key] = { ...entry, known: undefined };
      }
      return next;
    });
  }

  const current = (key: string) =>
    entries[key]?.known ?? quantities.get(key) ?? 0;

  function view(key: string) {
    const entry = entries[key];
    return {
      quantity: entry?.edit?.target ?? current(key),
      dirty: !!entry?.edit,
      saving: !!entry?.saving,
      error: entry?.error ?? null,
    };
  }

  function adjust(key: string, name: string, sign: 1 | -1) {
    const now = current(key);
    setEntries((prev) => {
      const entry = prev[key];
      if (entry?.saving) return prev;
      const edit = stepEdit(entry?.edit ?? null, now, sign);
      return {
        ...prev,
        [key]: { name, edit, saving: false, error: null, known: entry?.known },
      };
    });
  }

  function confirm(
    key: string,
    send: (change: QuantityChange) => Promise<QuantityOutcome>,
  ) {
    const entry = entries[key];
    const edit = entry?.edit;
    if (!edit || entry.saving) return;
    const put = (e: Entry) => setEntries((prev) => ({ ...prev, [key]: e }));
    put({ ...entry, saving: true, error: null });
    startTransition(async () => {
      try {
        const { expected, target } = edit;
        const { saved, quantity } = await send({ expected, target });
        put({
          name: entry.name,
          edit: null,
          saving: false,
          error: saved ? null : CONFLICT_MESSAGE,
          known: quantity,
        });
      } catch (e) {
        put({
          ...entry,
          edit: { ...edit, unsure: true },
          saving: false,
          error: (e as Error).message,
        });
      }
    });
  }

  // The card was removed elsewhere, so its row, and the edit on it, are gone
  // from the screen.
  const isGone = (key: string) => {
    const entry = entries[key];
    return (
      !!entry?.edit &&
      !entry.saving &&
      entry.edit.expected > 0 &&
      !quantities.has(key)
    );
  };

  /** Failures the user can't see next to the card they belong to. */
  function hiddenProblems(isShown: (key: string) => boolean) {
    const out: QuantityProblem[] = [];
    for (const [key, { name, error }] of Object.entries(entries)) {
      if (isShown(key)) continue;
      const message = isGone(key) ? CONFLICT_MESSAGE : error;
      if (message) out.push({ key, name, message });
    }
    return out;
  }

  /** Unconfirmed changes the user can't see. Leaves out cards removed elsewhere:
   *  those can't be saved, and hiddenProblems reports them. */
  function hiddenEdits(isShown: (key: string) => boolean) {
    const out: HiddenEdit[] = [];
    for (const [key, { name, edit, saving, error }] of Object.entries(entries)) {
      if (!edit || isShown(key) || isGone(key)) continue;
      const { expected, target } = edit;
      out.push({ key, name, expected, target, saving, error });
    }
    return out;
  }

  function cancel(key: string) {
    setEntries((prev) => {
      const entry = prev[key];
      if (!entry?.edit || entry.saving) return prev;
      const error = cancelMessage(entry.edit);
      return { ...prev, [key]: { ...entry, edit: null, error } };
    });
  }

  function dismiss(key: string) {
    const gone = isGone(key);
    setEntries((prev) => {
      const next = { ...prev };
      if (gone) delete next[key];
      else if (next[key]) next[key] = { ...next[key], error: null };
      return next;
    });
  }

  return {
    current,
    view,
    adjust,
    confirm,
    cancel,
    hasEdits: Object.values(entries).some((entry) => entry.edit),
    hiddenEdits,
    hiddenProblems,
    dismiss,
  };
}
