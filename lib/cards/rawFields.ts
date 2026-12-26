// Helpers that pluck specific fields out of the cached external-API JSON
// stored on `cards.raw`. Consolidated here so every consumer (collection
// list, card detail, future filters) reaches for the same well-typed
// accessors instead of re-implementing the same type-guard dance.

import { decodeEntities } from "./entities";
import type { Game } from "./types";

export function pickSetName(game: Game, raw: unknown): string | null {
  return pickSetInfo(game, raw).set_name;
}

/** Both fields the card detail page needs: display name + a token suitable
 *  for plugging into a /search?set= query. */
export function pickSetInfo(
  game: Game,
  raw: unknown,
): { set_name: string | null; set_query: string | null } {
  if (!raw || typeof raw !== "object") {
    return { set_name: null, set_query: null };
  }
  const r = raw as Record<string, unknown>;
  if (game === "MTG") {
    const name = typeof r.set_name === "string" ? r.set_name : null;
    const code = typeof r.set === "string" ? r.set : null;
    return { set_name: name ?? code, set_query: code };
  }
  const sets = Array.isArray(r.card_sets)
    ? (r.card_sets as Array<Record<string, unknown>>)
    : [];
  const first = sets[0];
  const name =
    first && typeof first.set_name === "string"
      ? decodeEntities(first.set_name)
      : null;
  return { set_name: name, set_query: name };
}

export function pickYgoRace(raw: unknown): string | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  return typeof r.race === "string" ? r.race : null;
}

export function pickYgoLevel(raw: unknown): number | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  return typeof r.level === "number" ? r.level : null;
}

/** The level to show or filter by. Link monsters have none, but the database holds
 *  the 0 that YGOPRODeck sends for them. A few other monsters really are Level 0. */
export function shownLevel(type: string | null, level: number | null) {
  return type === "Link Monster" ? null : level;
}

/** A monster's numbers as printed on the card. YGOPRODeck sends -1 for "?". */
export function pickYgoStats(raw: unknown): {
  atk: string | null;
  def: string | null;
  level: number | null;
  link: number | null;
} {
  const r = (raw ?? {}) as Record<string, unknown>;
  const stat = (v: unknown) =>
    typeof v !== "number" ? null : v < 0 ? "?" : String(v);
  const link = typeof r.linkval === "number" && r.linkval > 0 ? r.linkval : null;
  return {
    atk: stat(r.atk),
    def: stat(r.def),
    level: link ? null : pickYgoLevel(raw),
    link,
  };
}

const WUBRG = ["W", "U", "B", "R", "G"];

/** The MTG columns that Scryfall keeps in `card_faces` for cards with two faces
 *  or halves (transform, modal_dfc, split, adventure, reversible_card, …). Which
 *  fields move there depends on the layout, so each is looked up on its own: the
 *  card's own value if it has one, otherwise the faces' values together.
 *  The backfill in schema.sql follows the same rules; change both together. */
export function pickMtgFields(raw: unknown): {
  type: string | null;
  mana_cost: string | null;
  description: string | null;
  colors: string[];
} {
  const r = (raw ?? {}) as Record<string, unknown>;
  const faces = (Array.isArray(r.card_faces) ? r.card_faces : []) as Array<
    Record<string, unknown> | null
  >;
  const text = (field: string, separator: string): string | null => {
    const own = r[field];
    if (typeof own === "string") return own;
    const parts = faces.map((f) => f?.[field]).filter((v) => v && typeof v === "string");
    return parts.join(separator) || null;
  };
  const colorsOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  return {
    type: text("type_line", " // "),
    mana_cost: text("mana_cost", " // "),
    description: text("oracle_text", "\n//\n"),
    colors: Array.isArray(r.colors)
      ? r.colors.filter((c): c is string => typeof c === "string")
      : WUBRG.filter((c) => faces.some((f) => colorsOf(f?.colors).includes(c))),
  };
}

// Reduce an MTG type_line (e.g. "Legendary Creature — Human Wizard",
// "Artifact Creature — Golem", "Basic Land — Mountain") to the dominant
// primary type so a dropdown can group all creatures together regardless
// of supertype or subtype. Iteration order matters: Creature wins over
// Artifact for "Artifact Creature" because users mentally file those as
// creatures first. Only the front face counts: "Sorcery // Land" is a sorcery.
const MTG_PRIMARY_TYPES = [
  "Creature",
  "Land",
  "Instant",
  "Sorcery",
  "Enchantment",
  "Artifact",
  "Planeswalker",
  "Battle",
  "Tribal",
];

export function mtgPrimaryType(typeLine: string | null): string | null {
  if (!typeLine) return null;
  const before = typeLine.split(/ — | \/\/ /)[0];
  for (const t of MTG_PRIMARY_TYPES) {
    if (before.includes(t)) return t;
  }
  return null;
}
