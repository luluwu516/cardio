import { NextResponse } from "next/server";

import {
  getScryfallById,
  scryfallImage,
  searchScryfall,
  type ScryfallCard,
  type MtgSearchFilters,
} from "@/lib/cards/scryfall";
import {
  getYgoById,
  searchYgo,
  ygoImage,
  type YgoCard,
  type YgoSearchFilters,
} from "@/lib/cards/ygoprodeck";
import { applyAlias, aliasesMatching } from "@/lib/cards/aliases";
import {
  isGame,
  MAX_SEARCH_RESULTS,
  type Game,
  type SearchHit,
} from "@/lib/cards/types";
import { decodeEntities } from "@/lib/cards/entities";
import { mtgPrice, ygoPrice } from "@/lib/cards/price";
import { loadFailed } from "@/lib/dbError";
import { straightQuotes } from "@/lib/straightQuotes";
import { authErrorResponse } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";

function intParam(value: string | null): number | undefined {
  if (!value) return undefined;
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? n : undefined;
}

function textParam(value: string | null): string | undefined {
  return value === null ? undefined : straightQuotes(value);
}

function dirParam(value: string | null): "asc" | "desc" | undefined {
  return value === "asc" || value === "desc" ? value : undefined;
}

function readYgoFilters(p: URLSearchParams): YgoSearchFilters {
  return {
    type: p.get("type") ?? undefined,
    attribute: p.get("attribute") ?? undefined,
    race: p.get("race") ?? undefined,
    level: intParam(p.get("level")),
    atkMin: intParam(p.get("atkMin")),
    atkMax: intParam(p.get("atkMax")),
    defMin: intParam(p.get("defMin")),
    defMax: intParam(p.get("defMax")),
    set: textParam(p.get("set")),
    desc: textParam(p.get("desc")),
    sort: p.get("sort") ?? undefined,
    dir: dirParam(p.get("dir")),
  };
}

function readMtgFilters(p: URLSearchParams): MtgSearchFilters {
  return {
    type: p.get("type") ?? undefined,
    colors: p.get("colors") ?? undefined,
    cmcMin: intParam(p.get("cmcMin")),
    cmcMax: intParam(p.get("cmcMax")),
    powerMin: intParam(p.get("powerMin")),
    powerMax: intParam(p.get("powerMax")),
    toughMin: intParam(p.get("toughMin")),
    toughMax: intParam(p.get("toughMax")),
    set: textParam(p.get("set")),
    desc: textParam(p.get("desc")),
    sort: p.get("sort") ?? undefined,
    dir: dirParam(p.get("dir")),
  };
}

function hasAnyValue(obj: Record<string, unknown>): boolean {
  return Object.values(obj).some(
    (v) => v !== undefined && v !== null && v !== "",
  );
}

function mtgHit(c: ScryfallCard): SearchHit {
  return {
    game: "MTG",
    external_id: c.id,
    name: c.name,
    type: c.type_line ?? "",
    image_url: scryfallImage(c),
    owned: 0,
    price: mtgPrice(c),
  };
}

function ygoHit(c: YgoCard): SearchHit {
  return {
    game: "YGO",
    external_id: String(c.id),
    name: decodeEntities(c.name),
    type: c.type,
    image_url: ygoImage(c),
    owned: 0,
    price: ygoPrice(c),
  };
}

// Fetch a single card as a hit by its external id — used to inject aliased
// cards the upstream fuzzy search can't return under their official name.
async function hitById(
  game: Game,
  externalId: string,
): Promise<SearchHit | null> {
  if (game === "MTG") {
    const c = await getScryfallById(externalId).catch(() => null);
    return c ? mtgHit(c) : null;
  }
  const c = await getYgoById(externalId).catch(() => null);
  return c ? ygoHit(c) : null;
}

interface OwnedJoin {
  quantity: number;
  card: { game: string; external_id: string } | null;
}

async function attachOwnedCounts(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  game: Game,
  hits: SearchHit[],
): Promise<void> {
  if (hits.length === 0) return;

  const externalIds = hits.map((h) => h.external_id);
  const { data, error } = await supabase
    .from("user_cards")
    .select("quantity, card:cards!inner(game, external_id)")
    .eq("user_id", userId)
    .eq("card.game", game)
    .in("card.external_id", externalIds);
  // Fail the search rather than show owned cards as "not owned".
  if (error) throw error;

  const owned = new Map<string, number>();
  for (const row of (data ?? []) as unknown as OwnedJoin[]) {
    const ext = row.card?.external_id;
    if (!ext) continue;
    owned.set(ext, (owned.get(ext) ?? 0) + row.quantity);
  }
  for (const hit of hits) {
    hit.owned = owned.get(hit.external_id) ?? 0;
  }
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ game: string }> },
) {
  const { game } = await params;
  if (!isGame(game)) {
    return NextResponse.json(
      { error: "Invalid game. Use YGO or MTG." },
      { status: 400 },
    );
  }

  // Require a session: this route proxies the external card APIs, so leaving it
  // open would be an unauthenticated proxy anyone could script to burn our
  // compute / trip upstream rate limits.
  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (!user) return authErrorResponse(userError);

  const url = new URL(request.url);
  const q = textParam(url.searchParams.get("q"))?.trim() ?? "";

  // Either a real query (≥ 2 chars) or at least one advanced filter must be
  // present — otherwise an empty filter set would page through everything.
  // Sort order alone narrows nothing, so it doesn't count (see hasAnyFilter).
  const filtersRaw =
    game === "YGO" ? readYgoFilters(url.searchParams) : readMtgFilters(url.searchParams);
  const hasFilters = hasAnyValue({
    ...filtersRaw,
    sort: undefined,
    dir: undefined,
  });
  if (q.length < 2 && !hasFilters) {
    return NextResponse.json({ results: [] });
  }

  try {
    const hits =
      game === "MTG"
        ? (await searchScryfall(q, filtersRaw as MtgSearchFilters))
            .slice(0, MAX_SEARCH_RESULTS)
            .map(mtgHit)
        : (
            await searchYgo(q, MAX_SEARCH_RESULTS, filtersRaw as YgoSearchFilters)
          ).map(ygoHit);

    // Surface cards by their official name even though the upstream search only
    // knows the (outdated) name it carries: fetch any alias whose official name
    // matches the query but that the upstream search didn't already return.
    const present = new Set(hits.map((h) => h.external_id));
    for (const alias of aliasesMatching(game, q)) {
      if (present.has(alias.externalId)) continue;
      const injected = await hitById(game, alias.externalId);
      if (injected) {
        hits.unshift(injected);
        present.add(alias.externalId);
      }
    }

    // Display the official name for every aliased card (upstream-found or injected).
    for (const h of hits) {
      h.name = applyAlias(game, h.external_id, h.name);
    }

    const results = hits.slice(0, MAX_SEARCH_RESULTS);
    await attachOwnedCounts(supabase, user.id, game, results);
    return NextResponse.json({ results });
  } catch (err) {
    return NextResponse.json(
      { error: loadFailed("the search results", err) },
      { status: 502 },
    );
  }
}
