// The backup CSV: writing its rows, reading them back, and describing an import.
// Kept out of the "use server" actions so it can be tested without a database.

import { DECK_NAME_MAX, DECK_NOTE_MAX, limitText } from "./cards/deck";
import { decodeEntities } from "./cards/entities";
import { csvEscape, parseCsv } from "./csv";
import {
  pickMtgFields,
  pickSetName,
  pickYgoLevel,
  pickYgoRace,
} from "./cards/rawFields";
import type { CardRow } from "./cards/upsert";

// Full self-contained backup of the user's collection, decks and wishlists.
// Carries the entire cards row (including `raw`), so a restore can rebuild every
// table WITHOUT re-hitting the YGOPRODeck / Scryfall APIs. The lighter,
// human-readable per-game export (for Excel / Numbers) is built client-side from
// data already on the page.
//
// Collection rows come first and leave the deck columns blank. After them comes
// one row per card in a deck, with a blank `variant`, so versions from before
// decks were added skip it. A deck without cards gets one row with no card.
const BACKUP_HEADER = [
  "game",
  "external_id",
  "name",
  "type",
  "frame_type",
  "description",
  "image_url",
  "mana_cost",
  "attribute",
  "raw",
  "variant",
  "quantity",
  "created_at",
  "deck_id",
  "deck_name",
  "deck_game",
  "is_wishlist",
  "board",
  "note",
] as const;

export interface BackupCard {
  game: string;
  external_id: string;
  name: string;
  type: string | null;
  frame_type: string | null;
  description: string | null;
  image_url: string | null;
  mana_cost: string | null;
  attribute: string | null;
  raw: unknown;
}

export interface BackupOwned {
  quantity: number;
  variant: string;
  created_at: string;
  card: BackupCard;
}

export interface BackupDeck {
  id: string;
  name: string;
  game: string;
  is_wishlist: boolean;
}

export interface BackupDeckCard {
  quantity: number;
  board: string;
  note: string | null;
  deck: BackupDeck;
  card: BackupCard;
}

function csvLine(
  fields: Partial<
    Record<(typeof BACKUP_HEADER)[number], string | number | null>
  >,
): string {
  return BACKUP_HEADER.map((name) => csvEscape(fields[name])).join(",");
}

const cardFields = (c: BackupCard) => ({
  ...c,
  raw: c.raw == null ? "" : JSON.stringify(c.raw),
});

const deckFields = (d: BackupDeck) => ({
  deck_id: d.id,
  deck_name: d.name,
  deck_game: d.game,
  is_wishlist: String(d.is_wishlist),
});

/** The whole backup file. */
export function buildBackup(
  owned: BackupOwned[],
  decks: BackupDeck[],
  deckCards: BackupDeckCard[],
): string {
  const lines: string[] = [BACKUP_HEADER.join(",")];
  // Cards whose `raw` is already in the file. It is several KB, and restoring
  // from the top creates the card before a later row needs it.
  const written = new Set<string>();
  const keyOf = (c: BackupCard) => `${c.game}:${c.external_id}`;

  for (const { card, variant, quantity, created_at } of owned) {
    lines.push(csvLine({ ...cardFields(card), variant, quantity, created_at }));
    written.add(keyOf(card));
  }

  const filled = new Set<string>();
  for (const { card, deck, quantity, board, note } of deckCards) {
    const c = written.has(keyOf(card)) ? { ...card, raw: null } : card;
    lines.push(
      csvLine({ ...cardFields(c), quantity, ...deckFields(deck), board, note }),
    );
    written.add(keyOf(card));
    filled.add(deck.id);
  }
  for (const deck of decks) {
    if (!filled.has(deck.id)) lines.push(csvLine(deckFields(deck)));
  }
  return lines.join("\n");
}

// One parsed backup row. `raw` is the already-JSON-parsed payload (or null).
export interface ImportRow {
  game: string;
  external_id: string;
  name: string;
  type: string | null;
  frame_type: string | null;
  description: string | null;
  image_url: string | null;
  mana_cost: string | null;
  attribute: string | null;
  raw: unknown;
  variant: string;
  quantity: number;
  created_at: string | null;
  /** Only on rows that belong to a deck or wishlist. */
  deck?: {
    id: string;
    name: string;
    game: string;
    is_wishlist: string;
    board: string;
    note: string;
  };
}

// Map parsed CSV (rows of fields) to ImportRows by header name, so column order
// or extra columns don't matter. Requires the identity + ownership columns; the
// rest are optional. The human-readable export has no raw, so it can only
// restore cards the database already has.
export function rowsFromCsv(text: string): ImportRow[] {
  const table = parseCsv(text);
  if (table.length < 2) return [];
  const header = table[0].map((h) => h.trim());
  const col = (name: string) => header.indexOf(name);
  for (const required of ["game", "external_id", "variant", "quantity"]) {
    if (col(required) === -1) {
      throw new Error(`Missing required column: ${required}`);
    }
  }
  const out: ImportRow[] = [];
  for (let r = 1; r < table.length; r++) {
    const fields = table[r];
    if (fields.length === 1 && fields[0] === "") continue; // blank line
    const get = (name: string) => {
      const i = col(name);
      return i >= 0 ? (fields[i] ?? "") : "";
    };
    let raw: unknown = null;
    const rawStr = get("raw");
    if (rawStr) {
      try {
        raw = JSON.parse(rawStr);
      } catch {
        raw = null;
      }
    }
    out.push({
      game: get("game"),
      external_id: get("external_id"),
      name: get("name"),
      type: get("type") || null,
      frame_type: get("frame_type") || null,
      description: get("description") || null,
      image_url: get("image_url") || null,
      mana_cost: get("mana_cost") || null,
      attribute: get("attribute") || null,
      raw,
      variant: get("variant"),
      quantity: Number(get("quantity")),
      created_at: get("created_at") || null,
      ...(get("deck_id")
        ? {
            deck: {
              id: get("deck_id"),
              name: get("deck_name"),
              game: get("deck_game"),
              is_wishlist: get("is_wishlist"),
              board: get("board"),
              note: get("note"),
            },
          }
        : {}),
    });
  }
  return out;
}

/** Whether a row holds enough to create its card. `cards` rows can never be
 *  corrected from the app, so one without the API payload would stay broken for
 *  every user. */
export function hasCardData(row: ImportRow): boolean {
  const { raw } = row;
  return (
    !!row.name &&
    typeof raw === "object" &&
    raw !== null &&
    !Array.isArray(raw) &&
    Object.keys(raw).length > 0
  );
}

/** The `cards` row a backup row creates, or null when it doesn't hold enough. */
export function cardFromRow(
  row: ImportRow,
): (Omit<CardRow, "raw"> & { raw: unknown }) | null {
  const { game, raw } = row;
  if ((game !== "YGO" && game !== "MTG") || !row.external_id || !hasCardData(row))
    return null;
  // Backups made before double-faced cards were read correctly have these
  // columns blank, but their `raw` is complete.
  const mtg = game === "MTG" ? pickMtgFields(raw) : null;
  // Older backups can also hold the name as YGOPRODeck encoded it. It is then still
  // the same as in `raw`; one that differs has been decoded already.
  const isEncoded =
    game === "YGO" && row.name === (raw as Record<string, unknown>).name;
  return {
    game,
    external_id: row.external_id,
    name: isEncoded ? decodeEntities(row.name) : row.name,
    type: row.type || (mtg?.type ?? null),
    frame_type: row.frame_type,
    description: row.description || (mtg?.description ?? null),
    image_url: row.image_url,
    mana_cost: row.mana_cost || (mtg?.mana_cost ?? null),
    attribute: row.attribute,
    // Not in the file. Derived like the insert path does, so imported cards sort
    // and filter correctly.
    set_name: pickSetName(game, raw),
    race: game === "YGO" ? pickYgoRace(raw) : null,
    level: game === "YGO" ? pickYgoLevel(raw) : null,
    colors: mtg?.colors ?? null,
    raw,
  };
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const BOARDS = ["main", "side", "extra", "commander"];
const INT_MAX = 2147483647; // Postgres int

export interface DeckRow {
  deck: BackupDeck;
  /** Null on the row of a deck without cards. */
  card: { key: string; board: string; quantity: number; note: string | null } | null;
}

/** Checks a deck row before it is written, because one value the database
 *  refuses would fail the whole batch. Returns null when anything is wrong. */
export function readDeckRow(row: ImportRow): DeckRow | null {
  if (!row.deck) return null;
  const id = String(row.deck.id).toLowerCase();
  const name = limitText(String(row.deck.name), DECK_NAME_MAX);
  const game = row.deck.game;
  // Excel rewrites true as TRUE.
  const wishlist = String(row.deck.is_wishlist).toLowerCase();
  if (
    !UUID.test(id) ||
    !name ||
    (game !== "YGO" && game !== "MTG") ||
    (wishlist !== "true" && wishlist !== "false")
  ) {
    return null;
  }
  const deck = { id, name, game, is_wishlist: wishlist === "true" };
  if (!row.game && !row.external_id && !row.quantity) return { deck, card: null };

  const { board, note } = row.deck;
  const { quantity } = row;
  if (
    row.game !== game ||
    !row.external_id ||
    !BOARDS.includes(board) ||
    !Number.isInteger(quantity) ||
    quantity <= 0 ||
    quantity > INT_MAX
  ) {
    return null;
  }
  return {
    deck,
    card: {
      key: `${row.game}:${row.external_id}`,
      board,
      quantity,
      note: limitText(String(note ?? ""), DECK_NOTE_MAX) || null,
    },
  };
}

// A Server Action call may be at most 1 MB, and a card's `raw` can be tens of
// KB, so 100 rows alone don't guarantee that. Leaves room for the encoding.
const BATCH_ROWS = 100;
const BATCH_BYTES = 900_000;

/** Splits rows, in order, into batches small enough for one call each. */
export function importBatches(rows: ImportRow[]): ImportRow[][] {
  const encoder = new TextEncoder();
  const batches: ImportRow[][] = [];
  let bytes = 0;
  for (const row of rows) {
    const size = encoder.encode(JSON.stringify(row)).length + 1;
    const current = batches.at(-1);
    if (
      !current ||
      current.length === BATCH_ROWS ||
      bytes + size > BATCH_BYTES
    ) {
      batches.push([row]);
      bytes = size;
    } else {
      current.push(row);
      bytes += size;
    }
  }
  return batches;
}

export interface ImportResult {
  cards: number;
  entries: number;
  /** Ids, not a count: a deck's rows can be split over several batches. */
  deckIds: string[];
  deckCards: number;
  /** Rows skipped because the card isn't in the database and the row has no
   *  valid `raw` to create it from. */
  noCardData: number;
  /** Collection rows skipped for a missing or invalid game, id, variant or
   *  quantity. */
  invalid: number;
  /** Deck rows skipped by readDeckRow, or because the card's game isn't the
   *  deck's. */
  invalidDeckRows: number;
  /** Deck rows skipped because another user has the deck. */
  foreignDeckRows: number;
}

export const NOTHING_IMPORTED: ImportResult = {
  cards: 0,
  entries: 0,
  deckIds: [],
  deckCards: 0,
  noCardData: 0,
  invalid: 0,
  invalidDeckRows: 0,
  foreignDeckRows: 0,
};

export function addResults(a: ImportResult, b: ImportResult): ImportResult {
  return {
    cards: a.cards + b.cards,
    entries: a.entries + b.entries,
    deckIds: [...new Set([...a.deckIds, ...b.deckIds])],
    deckCards: a.deckCards + b.deckCards,
    noCardData: a.noCardData + b.noCardData,
    invalid: a.invalid + b.invalid,
    invalidDeckRows: a.invalidDeckRows + b.invalidDeckRows,
    foreignDeckRows: a.foreignDeckRows + b.foreignDeckRows,
  };
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** What an import restored. */
export function importedText(result: ImportResult): string {
  const { entries, cards, deckIds, deckCards } = result;
  const collection = `Imported ${entries} entries (${cards} cards).`;
  if (deckIds.length === 0) return collection;
  const decks = deckIds.length === 1 ? "deck or wishlist" : "decks and wishlists";
  return `${collection} Restored ${deckIds.length} ${decks} (${count(deckCards, "card")}).`;
}

/** Why rows were skipped, or "" when none were. */
export function skippedText(result: ImportResult): string {
  const { noCardData, invalid, invalidDeckRows, foreignDeckRows } = result;
  const parts: string[] = [];
  if (noCardData > 0) {
    parts.push(
      ` Skipped ${count(noCardData, "row")}: the card isn't in cardIO yet and the file has no full data for it. Use a file made with Backup, not Export.`,
    );
  }
  if (invalid > 0) {
    parts.push(
      ` Skipped ${count(invalid, "row")} with a missing or invalid game, id, variant or quantity.`,
    );
  }
  if (invalidDeckRows > 0) {
    parts.push(
      ` Skipped ${count(invalidDeckRows, "deck row")} with missing or invalid deck details, board or quantity, or a card from the other game.`,
    );
  }
  if (foreignDeckRows > 0) {
    parts.push(
      ` Skipped ${count(foreignDeckRows, "deck row")}: the deck belongs to another account.`,
    );
  }
  return parts.join("");
}
