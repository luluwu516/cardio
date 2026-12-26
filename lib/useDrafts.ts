"use client";

import { useState } from "react";

import { LostReplyError } from "@/lib/actionResult";
import {
  endSave,
  needsSave,
  refreshDraft,
  startSave,
  typeDraft,
  type Draft,
} from "@/lib/draft";
import { usePageSaves } from "@/lib/usePageSaves";

/**
 * Text the user is typing over stored values, one draft per key. `stored` holds
 * the page's current values (a missing key means empty) and must be memoized: a
 * new Map means the server sent new data. `send` must throw when it fails. `labelOf`
 * names a value for the notice about saves that weren't confirmed.
 */
export function useDrafts(
  stored: ReadonlyMap<string, string>,
  send: (key: string, text: string) => Promise<unknown>,
  labelOf: (key: string) => string,
) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});

  const [seen, setSeen] = useState(stored);
  if (seen !== stored) {
    setSeen(stored);
    setDrafts((prev) => {
      const next: Record<string, Draft> = {};
      for (const [key, draft] of Object.entries(prev)) {
        const kept = refreshDraft(draft, stored.get(key) ?? "");
        if (kept) next[key] = kept;
      }
      return next;
    });
  }

  const saves = usePageSaves(
    Object.keys(drafts).filter(
      (key) => drafts[key].sending > 0 || drafts[key].unsure,
    ),
  );

  const unsaved = (key: string) =>
    needsSave(drafts[key], stored.get(key) ?? "");

  function view(key: string) {
    const draft = drafts[key];
    return {
      text: draft?.text ?? stored.get(key) ?? "",
      saving: !!draft?.sending,
      unsaved: unsaved(key),
      error: draft?.error ?? null,
    };
  }

  function type(key: string, text: string) {
    setDrafts((prev) => ({ ...prev, [key]: typeDraft(prev[key], text) }));
  }

  /** Saves the draft if there is anything to save. Returns whether it was saved;
   *  a failure is kept in `view(key).error`. */
  async function save(key: string): Promise<boolean> {
    if (!unsaved(key)) return false;
    const text = drafts[key].text.trim();
    const change = (fn: (draft: Draft) => Draft) =>
      setDrafts((prev) => ({ ...prev, [key]: fn(prev[key]) }));
    change(startSave);
    const save = saves.start(key, labelOf(key));
    try {
      await send(key, text);
    } catch (e) {
      save.failed(e instanceof LostReplyError ? null : (e as Error).message);
      change((draft) => endSave(draft, text, (e as Error).message));
      return false;
    }
    save.saved();
    change((draft) => endSave(draft, text, null));
    return true;
  }

  function saveAll() {
    for (const key of Object.keys(drafts)) save(key);
  }

  return { view, type, save, saveAll };
}

export type Drafts = ReturnType<typeof useDrafts>;
