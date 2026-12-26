import { NextResponse } from "next/server";

import { loadFailed } from "@/lib/dbError";
import { straightQuotes } from "@/lib/straightQuotes";
import { authErrorResponse } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { applyAlias, aliasesMatching } from "@/lib/cards/aliases";
import {
  isGame,
  MAX_SEARCH_RESULTS,
  type Game,
  type SearchHit,
} from "@/lib/cards/types";

interface JoinedRow {
  quantity: number;
  card: {
    external_id: string;
    name: string;
    type: string | null;
    image_url: string | null;
    game: string;
  } | null;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const game = url.searchParams.get("game") ?? "";
  const q = straightQuotes(url.searchParams.get("q") ?? "").trim();

  if (!isGame(game)) {
    return NextResponse.json(
      { error: "Invalid game. Use YGO or MTG." },
      { status: 400 },
    );
  }
  // Narrowed copy: the isGame guard doesn't carry into the addRow closure below.
  const cardGame: Game = game;
  if (q.length < 2) {
    return NextResponse.json({ results: [] });
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (!user) return authErrorResponse(userError);

  const { data, error } = await supabase
    .from("user_cards")
    .select(
      "quantity, card:cards!inner(external_id, name, type, image_url, game)",
    )
    .eq("user_id", user.id)
    .eq("card.game", game)
    .ilike("card.name", `%${q}%`)
    // Keep each card's variant rows together so the limit can't cut some off
    // and undercount `owned` for the hits we return.
    .order("card(name)")
    .order("card_id")
    .limit(100);
  if (error) {
    return NextResponse.json(
      { error: loadFailed("the search results", error) },
      { status: 500 },
    );
  }

  // Roll up multiple variant rows (e.g. Common + Secret Rare of the same
  // YGO card) into one hit so the deck builder doesn't list duplicates.
  const ownedByExt = new Map<string, SearchHit>();
  function addRow(row: JoinedRow) {
    if (!row.card) return;
    const ext = row.card.external_id;
    const existing = ownedByExt.get(ext);
    if (existing) {
      existing.owned += row.quantity;
    } else {
      ownedByExt.set(ext, {
        game: cardGame,
        external_id: ext,
        name: row.card.name,
        type: row.card.type ?? "",
        image_url: row.card.image_url,
        owned: row.quantity,
      });
    }
  }

  // Also match owned cards by their official name — the cached card.name is the
  // upstream name, which the ilike above won't match for aliased cards. Added
  // first, like /api/search does, so the final slice can't drop them.
  const aliasExts = aliasesMatching(game, q).map((a) => a.externalId);
  if (aliasExts.length > 0) {
    const { data: aliasRows, error: aliasError } = await supabase
      .from("user_cards")
      .select(
        "quantity, card:cards!inner(external_id, name, type, image_url, game)",
      )
      .eq("user_id", user.id)
      .eq("card.game", game)
      .in("card.external_id", aliasExts);
    if (aliasError) {
      return NextResponse.json(
        { error: loadFailed("the search results", aliasError) },
        { status: 500 },
      );
    }
    for (const row of (aliasRows ?? []) as unknown as JoinedRow[]) addRow(row);
  }
  for (const row of (data ?? []) as unknown as JoinedRow[]) {
    // Aliased cards are already fully counted above.
    if (row.card && aliasExts.includes(row.card.external_id)) continue;
    addRow(row);
  }

  // Display the official name for every aliased hit.
  for (const hit of ownedByExt.values()) {
    hit.name = applyAlias(game, hit.external_id, hit.name);
  }

  const results = Array.from(ownedByExt.values()).slice(0, MAX_SEARCH_RESULTS);
  return NextResponse.json({ results });
}
