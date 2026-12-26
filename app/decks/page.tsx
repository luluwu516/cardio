import { loadFailed } from "@/lib/dbError";
import { renderTime } from "@/lib/renderTime";
import { createClient } from "@/lib/supabase/server";
import { LoadError } from "@/components/LoadError";
import { PageContent } from "@/components/PageContent";
import { SavedCopyNotice } from "@/components/SavedCopyNotice";
import { SubmitButton } from "@/components/SubmitButton";
import { parseKindParam } from "@/lib/cards/deck";
import { parseGameParam } from "@/lib/cards/types";
import { createDeck } from "./actions";
import { DecksList, type DeckListRow } from "./DecksList";

export default async function DecksPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; game?: string; kind?: string }>;
}) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("decks")
    .select("id, name, game, is_wishlist, updated_at")
    .order("updated_at", { ascending: false });

  const decks = (data ?? []) as DeckListRow[];
  // `error` is set by a create-deck action that failed and redirected here.
  const { error: actionError, game, kind } = await searchParams;

  return (
    <PageContent failed={!!error} className="mx-auto w-full max-w-3xl px-4 pb-24 pt-6">
      <SavedCopyNotice renderedAt={renderTime()} />
      <h1 className="mb-4 text-2xl font-semibold tracking-tight">Decks</h1>

      <form
        action={createDeck}
        className="mb-5 rounded-lg border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900"
      >
        <p className="mb-2 text-sm font-medium">New</p>
        {/* Deck vs wishlist as a segmented control (radios) — more discoverable
            than a checkbox, and works inside the server-action form with no
            client JS. A wishlist is still single-game, so the selector stays. */}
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
            maxLength={80}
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
          <SubmitButton className="rounded-md bg-zinc-900 px-3 py-2 text-sm font-medium text-white hover:bg-zinc-800 dark:bg-white dark:text-black dark:hover:bg-zinc-200">
            Create
          </SubmitButton>
        </div>
      </form>

      {actionError ? (
        <p className="mb-3 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">
          {actionError}
        </p>
      ) : null}

      {error ? (
        <LoadError>{loadFailed("your decks", error)}</LoadError>
      ) : decks.length === 0 ? (
        <p className="rounded-lg border border-dashed border-zinc-300 p-6 text-center text-sm text-zinc-500 dark:border-zinc-700">
          No decks yet — create your first deck above.
        </p>
      ) : (
        <DecksList
          decks={decks}
          initialGame={parseGameParam(game ?? null)}
          initialKind={parseKindParam(kind ?? null)}
        />
      )}
    </PageContent>
  );
}
