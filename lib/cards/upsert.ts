// Shared helpers for turning external API card payloads into rows for the
// `cards` table. Used by both the collection (search/actions.ts) and the
// deck builder (decks/actions.ts) when caching a freshly-seen card.

import {
  getScryfallById,
  scryfallImage,
  type ScryfallCard,
} from "./scryfall";
import { getYgoById, ygoImage, type YgoCard } from "./ygoprodeck";
import { decodeEntities } from "./entities";
import {
  pickMtgFields,
  pickSetName,
  pickYgoLevel,
  pickYgoRace,
} from "./rawFields";
import type { Game } from "./types";
import { fail, type ActionResult } from "@/lib/actionResult";
import { loadFailed } from "@/lib/dbError";

export interface CardRow {
  game: Game;
  external_id: string;
  name: string;
  type: string | null;
  frame_type: string | null;
  description: string | null;
  image_url: string | null;
  mana_cost: string | null;
  attribute: string | null;
  // Derived-from-raw columns, persisted so /collection can sort/filter without
  // fetching the raw blob. Kept in lockstep with the SQL backfill in schema.sql
  // by deriving through the same rawFields helpers.
  set_name: string | null;
  race: string | null;
  level: number | null;
  colors: string[] | null;
  raw: ScryfallCard | YgoCard;
}

export function mtgRow(c: ScryfallCard): CardRow {
  return {
    game: "MTG",
    external_id: c.id,
    name: c.name,
    frame_type: c.frame ?? null,
    image_url: scryfallImage(c),
    attribute: null,
    set_name: pickSetName("MTG", c),
    race: null,
    level: null,
    ...pickMtgFields(c), // type, mana_cost, description, colors
    raw: c,
  };
}

export function ygoRow(c: YgoCard): CardRow {
  return {
    game: "YGO",
    external_id: String(c.id),
    name: decodeEntities(c.name),
    type: c.type ?? null,
    frame_type: c.frameType ?? null,
    description: c.desc ?? null,
    image_url: ygoImage(c),
    mana_cost: null,
    attribute: c.attribute ?? null,
    set_name: pickSetName("YGO", c),
    race: pickYgoRace(c),
    level: pickYgoLevel(c),
    colors: null,
    raw: c,
  };
}

export async function fetchCardRow(
  game: Game,
  externalId: string,
): Promise<ActionResult<CardRow>> {
  try {
    if (game === "MTG") {
      const c = await getScryfallById(externalId);
      return c ? { ok: true, data: mtgRow(c) } : fail("MTG card not found");
    }
    const c = await getYgoById(externalId);
    return c ? { ok: true, data: ygoRow(c) } : fail("YGO card not found");
  } catch (e) {
    // The card API failed or timed out.
    return fail(loadFailed("this card's details", e));
  }
}
