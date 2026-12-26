import { loadFailed } from "@/lib/dbError";
import { renderTime } from "@/lib/renderTime";
import { createClient } from "@/lib/supabase/server";
import { LoadError } from "@/components/LoadError";
import { PageContent } from "@/components/PageContent";
import { SavedCopyNotice } from "@/components/SavedCopyNotice";
import { parseKindParam } from "@/lib/cards/deck";
import { parseGameParam } from "@/lib/cards/types";
import { CreateDeckForm } from "./CreateDeckForm";
import { DecksList, type DeckListRow } from "./DecksList";

export default async function DecksPage({
  searchParams,
}: {
  searchParams: Promise<{ game?: string; kind?: string }>;
}) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("decks")
    .select("id, name, game, is_wishlist, updated_at")
    .order("updated_at", { ascending: false });

  const decks = (data ?? []) as DeckListRow[];
  const { game, kind } = await searchParams;

  return (
    <PageContent failed={!!error} className="mx-auto w-full max-w-3xl px-4 pb-24 pt-6">
      <SavedCopyNotice renderedAt={renderTime()} />
      <h1 className="mb-4 text-2xl font-semibold tracking-tight">Decks</h1>

      <CreateDeckForm />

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
