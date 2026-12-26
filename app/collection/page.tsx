import { Suspense } from "react";

import { loadFailed } from "@/lib/dbError";
import { compareText } from "@/lib/compareText";
import { renderTime } from "@/lib/renderTime";
import { createClient } from "@/lib/supabase/server";
import { applyAlias } from "@/lib/cards/aliases";
import { shownLevel } from "@/lib/cards/rawFields";
import { LoadError } from "@/components/LoadError";
import { PageContent } from "@/components/PageContent";
import { SavedCopyNotice } from "@/components/SavedCopyNotice";
import { CollectionHeading } from "./CollectionHeading";
import { CollectionList } from "./CollectionList";
import type { CollectionRow } from "./types";

interface RawJoin {
  id: string;
  quantity: number;
  variant: string;
  created_at: string;
  card: {
    id: string;
    game: "YGO" | "MTG";
    external_id: string;
    name: string;
    type: string | null;
    image_url: string | null;
    description: string | null;
    attribute: string | null;
    set_name: string | null;
    race: string | null;
    level: number | null;
    colors: string[] | null;
  } | null;
}

// PostgREST caps each request at 1000 rows by default (Supabase managed
// instances). Users with bigger collections lose rows past that cap silently —
// the page-level filter/sort runs client-side over whatever subset survived,
// so missing rows just disappear from search results. Loop in 1000-row chunks,
// each starting after the last `id` of the one before. Not .range(): it counts
// rows, so deleting one meanwhile would skip another.
const FETCH_CHUNK = 1000;
const BEFORE_FIRST_ID = "00000000-0000-0000-0000-000000000000";
// Select the derived columns (set_name/race/level/colors), NOT `raw` — this is
// the landing-page query, and pulling the multi-KB `raw` blob per row was the
// single heaviest cost here. Those columns are filled at insert time from the
// same rawFields helpers (see lib/cards/upsert.ts + schema.sql backfill).
const SELECT_COLS =
  "id, quantity, variant, created_at, card:cards(id, game, external_id, name, type, image_url, description, attribute, set_name, race, level, colors)";

export default async function CollectionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const supabase = await createClient();

  const allRows: RawJoin[] = [];
  let error: { message: string } | null = null;
  for (let lastId = BEFORE_FIRST_ID; ; ) {
    const { data, error: chunkError } = await supabase
      .from("user_cards")
      .select(SELECT_COLS)
      .gt("id", lastId)
      .order("id", { ascending: true })
      .limit(FETCH_CHUNK);
    if (chunkError) {
      error = chunkError;
      break;
    }
    const chunk = (data ?? []) as unknown as RawJoin[];
    allRows.push(...chunk);
    if (chunk.length < FETCH_CHUNK) break;
    lastId = chunk[chunk.length - 1].id;
  }

  // As a string, because the list has to repeat exactly this view (CollectionList).
  const initialSearch = new URLSearchParams(
    Object.entries(await searchParams).flatMap(([key, value]) =>
      [value ?? []].flat().map((v) => [key, v]),
    ),
  ).toString();

  // Sort client-side: PostgREST can't order the top-level rows by a column on
  // an embedded relation, and we want the same card's variants (e.g. Foil +
  // Nonfoil of one printing) to sit next to each other rather than being
  // scattered by insertion time.
  const rows: CollectionRow[] = allRows
    .map((r) => ({
      id: r.id,
      quantity: r.quantity,
      variant: r.variant,
      created_at: r.created_at,
      card: r.card
        ? {
            id: r.card.id,
            game: r.card.game,
            external_id: r.card.external_id,
            name: applyAlias(r.card.game, r.card.external_id, r.card.name),
            type: r.card.type,
            image_url: r.card.image_url,
            set: r.card.set_name,
            description: r.card.description,
            attribute: r.card.attribute,
            race: r.card.race,
            level: shownLevel(r.card.type, r.card.level),
            colors: r.card.colors ?? [],
          }
        : null,
    }))
    .sort((a, b) => {
      const an = a.card?.name ?? "";
      const bn = b.card?.name ?? "";
      const byName = compareText(an, bn);
      if (byName !== 0) return byName;
      return compareText(a.variant, b.variant);
    });

  return (
    <PageContent failed={!!error} className="mx-auto w-full max-w-3xl px-4 pb-24 pt-6">
      <SavedCopyNotice renderedAt={renderTime()} />
      <div className="mb-4">
        <CollectionHeading />
      </div>

      {error ? (
        <LoadError>{loadFailed("your collection", error)}</LoadError>
      ) : (
        <Suspense fallback={null}>
          <CollectionList rows={rows} initialSearch={initialSearch} />
        </Suspense>
      )}
    </PageContent>
  );
}
