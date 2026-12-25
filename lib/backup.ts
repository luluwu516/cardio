// The backup CSV: writing its rows, reading them back, and describing an import.
// Kept out of the "use server" actions so it can be tested without a database.

import { csvEscape, parseCsv } from "./csv";

// Full self-contained backup of the user's collection. Carries the entire
// cards row (including `raw`) alongside the owned variant/quantity, so a
// restore can rebuild both `cards` and `user_cards` WITHOUT re-hitting the
// YGOPRODeck / Scryfall APIs. The lighter, human-readable per-game export
// (for Excel / Numbers) is built client-side from data already on the page.
export const BACKUP_HEADER = [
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
] as const;

export interface BackupJoin {
  quantity: number;
  variant: string;
  created_at: string;
  card: {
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
  };
}

export function backupLine(row: BackupJoin): string {
  const c = row.card;
  return [
    c.game,
    csvEscape(c.external_id),
    csvEscape(c.name),
    csvEscape(c.type),
    csvEscape(c.frame_type),
    csvEscape(c.description),
    csvEscape(c.image_url),
    csvEscape(c.mana_cost),
    csvEscape(c.attribute),
    csvEscape(c.raw == null ? "" : JSON.stringify(c.raw)),
    csvEscape(row.variant),
    row.quantity,
    csvEscape(row.created_at),
  ].join(",");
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

export interface ImportResult {
  cards: number;
  entries: number;
  /** Rows skipped because the card isn't in the database and the row has no
   *  valid `raw` to create it from. */
  noCardData: number;
  /** Rows skipped for a missing or invalid game, id, variant or quantity. */
  invalid: number;
}

const rowCount = (n: number) => `${n} row${n === 1 ? "" : "s"}`;

/** Why rows were skipped, or "" when none were. */
export function skippedText({ noCardData, invalid }: ImportResult): string {
  const parts: string[] = [];
  if (noCardData > 0) {
    parts.push(
      ` Skipped ${rowCount(noCardData)}: the card isn't in cardIO yet and the file has no full data for it. Use a file made with Backup, not Export.`,
    );
  }
  if (invalid > 0) {
    parts.push(
      ` Skipped ${rowCount(invalid)} with a missing or invalid game, id, variant or quantity.`,
    );
  }
  return parts.join("");
}
