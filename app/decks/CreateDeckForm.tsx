"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { SubmitButton } from "@/components/SubmitButton";
import { callAction, LostReplyError } from "@/lib/actionResult";
import { CREATE_LOST_MESSAGE, DECK_NAME_MAX } from "@/lib/cards/deck";
import { setOutdated } from "@/lib/pageRefresh";
import { downloadLatest, savedCopiesChanged } from "@/lib/savedCopies";
import { usePageSaves } from "@/lib/usePageSaves";
import { createDeck } from "./actions";

const PATH = "/decks";

// Uses onSubmit, like the forms in [id]/DeckForms.tsx: an error thrown by a form
// action would replace the whole page with app/error.tsx, and the name with it.
export function CreateDeckForm() {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saves = usePageSaves(saving || error ? ["new"] : []);
  // The user may have gone to another page, with changes of its own.
  const isHere = () => window.location.pathname === PATH;

  async function create(form: FormData) {
    setSaving(true);
    setError(null);
    const save = saves.start("new", `New: "${form.get("name")}"`);
    try {
      const id = await callAction(createDeck, form);
      save.saved();
      savedCopiesChanged([PATH]);
      // Stays "Creating…" until the deck opens, so a second tap can't make another.
      if (isHere()) router.push(`${PATH}/${id}`);
    } catch (e) {
      const lost = e instanceof LostReplyError;
      save.failed(lost ? null : (e as Error).message);
      setError(lost ? CREATE_LOST_MESSAGE : (e as Error).message);
      setSaving(false);
      // It may be created after all, so show the newest list. A refresh that fails
      // reloads the whole page and loses the name: first make sure it can work.
      const loaded = await downloadLatest(PATH);
      if (!isHere()) return;
      if (loaded) router.refresh();
      else setOutdated(PATH);
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        create(new FormData(e.currentTarget));
      }}
      className="mb-5 rounded-lg border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900"
    >
      <p className="mb-2 text-sm font-medium">New</p>
      {/* Deck vs wishlist as a segmented control (radios) — more discoverable
          than a checkbox. A wishlist is still single-game, so the selector
          stays. */}
      <div className="mb-2 inline-flex rounded-md border border-zinc-300 p-0.5 dark:border-zinc-700">
        <label className="cursor-pointer">
          <input
            type="radio"
            name="type"
            value="deck"
            defaultChecked
            className="peer sr-only"
          />
          <span className="block rounded px-3 py-1 text-xs font-medium text-zinc-700 peer-checked:bg-zinc-900 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-zinc-500 peer-focus-visible:ring-offset-1 dark:text-zinc-300 dark:peer-checked:bg-white dark:peer-checked:text-black">
            Deck
          </span>
        </label>
        <label className="cursor-pointer">
          <input
            type="radio"
            name="type"
            value="wishlist"
            className="peer sr-only"
          />
          <span className="block rounded px-3 py-1 text-xs font-medium text-zinc-700 peer-checked:bg-zinc-900 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-zinc-500 peer-focus-visible:ring-offset-1 dark:text-zinc-300 dark:peer-checked:bg-white dark:peer-checked:text-black">
            Wishlist
          </span>
        </label>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          name="name"
          required
          maxLength={DECK_NAME_MAX}
          placeholder="Name"
          className="flex-1 rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm outline-none focus:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-900"
        />
        <select
          name="game"
          defaultValue="YGO"
          className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm outline-none focus:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-900"
        >
          <option value="YGO">YGO</option>
          <option value="MTG">MTG</option>
        </select>
        <SubmitButton
          disabled={saving}
          className="rounded-md bg-zinc-900 px-3 py-2 text-sm font-medium text-white hover:bg-zinc-800 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
        >
          {saving ? "Creating…" : "Create"}
        </SubmitButton>
      </div>
      {error ? (
        <p
          role="alert"
          className="mt-2 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300"
        >
          {error}
        </p>
      ) : null}
    </form>
  );
}
