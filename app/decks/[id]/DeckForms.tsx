"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";

import { SubmitButton } from "@/components/SubmitButton";
import { callAction, LostReplyError } from "@/lib/actionResult";
import { DECK_NAME_MAX, DELETE_LOST_MESSAGE } from "@/lib/cards/deck";
import { savedCopiesChanged, savedCopyDeleted } from "@/lib/savedCopies";
import { useDrafts } from "@/lib/useDrafts";
import { deleteDeck, renameDeck } from "../actions";

// Both forms use onSubmit and show errors in place. A redirect to ?error= would
// rebuild the page and lose the editor's unconfirmed quantities, and an error
// thrown by a form action would replace the whole page with app/error.tsx.

export function RenameDeckForm({
  id,
  name,
  isWishlist,
}: {
  id: string;
  name: string;
  isWishlist: boolean;
}) {
  const stored = useMemo(() => new Map([[id, name]]), [id, name]);
  const names = useDrafts(
    stored,
    async (deckId, text) => {
      await callAction(renameDeck, deckId, text);
      savedCopiesChanged([`/decks/${deckId}`, "/decks"]);
    },
    () => `New name for "${name}"`,
  );
  const { text, saving, error } = names.view(id);

  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          names.save(id);
        }}
        className="flex items-center gap-2"
      >
        <input
          value={text}
          onChange={(e) => names.type(id, e.target.value)}
          required
          maxLength={DECK_NAME_MAX}
          placeholder={isWishlist ? "Wishlist name" : "Deck name"}
          className="flex-1 rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-base font-medium outline-none focus:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-900"
        />
        <SubmitButton
          disabled={saving}
          className="shrink-0 rounded-md border border-zinc-300 px-3 py-1.5 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
        >
          {saving ? "Saving…" : "Save"}
        </SubmitButton>
      </form>
      {error ? <FormError>{error}</FormError> : null}
    </>
  );
}

export function DeleteDeckForm({
  id,
  name,
  isWishlist,
}: {
  id: string;
  name: string;
  isWishlist: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const kind = isWishlist ? "wishlist" : "deck";

  function submit() {
    setError(null);
    startTransition(async () => {
      try {
        await callAction(deleteDeck, id);
      } catch (e) {
        setError(
          e instanceof LostReplyError
            ? DELETE_LOST_MESSAGE
            : (e as Error).message,
        );
        return;
      }
      savedCopyDeleted(`/decks/${id}`);
      savedCopiesChanged(["/decks"]);
      router.push("/decks");
      // Drops saved copies of the list that still show the deck.
      router.refresh();
    });
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="mt-8 border-t border-zinc-200 pt-4 dark:border-zinc-800"
    >
      <SubmitButton
        disabled={pending}
        confirmText={`Delete the ${kind} "${name}"? This can't be undone.`}
        className="rounded-md border border-red-500/40 px-3 py-1.5 text-sm font-medium text-red-600 hover:bg-red-500/10 dark:text-red-400"
      >
        {pending ? "Deleting…" : `Delete ${kind}`}
      </SubmitButton>
      {error ? <FormError>{error}</FormError> : null}
    </form>
  );
}

function FormError({ children }: { children: string }) {
  return (
    <p
      role="alert"
      className="mt-2 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300"
    >
      {children}
    </p>
  );
}
