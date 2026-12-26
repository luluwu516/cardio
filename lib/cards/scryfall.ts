const BASE = "https://api.scryfall.com";

// Abort upstream calls that hang so a slow Scryfall can't stall a request.
const FETCH_TIMEOUT_MS = 8000;

const headers = {
  // Scryfall asks every client to identify itself.
  "User-Agent": "cardIO/0.1 (https://github.com/luluwu516/cardio)",
  Accept: "application/json;q=0.9,*/*;q=0.8",
};

export interface ScryfallCard {
  id: string;
  name: string;
  type_line?: string;
  oracle_text?: string;
  mana_cost?: string;
  colors?: string[]; // subset of ["W","U","B","R","G"]; [] = colorless
  frame?: string;
  set?: string;
  set_name?: string;
  finishes?: string[]; // ["nonfoil","foil","etched"]
  full_art?: boolean;
  image_uris?: {
    small?: string;
    normal?: string;
    large?: string;
    png?: string;
  };
  card_faces?: Array<{
    name: string;
    type_line?: string;
    oracle_text?: string;
    mana_cost?: string;
    colors?: string[];
    image_uris?: ScryfallCard["image_uris"];
  }>;
  prices?: {
    usd?: string | null;
    usd_foil?: string | null;
    usd_etched?: string | null;
    eur?: string | null;
  };
  purchase_uris?: {
    tcgplayer?: string;
    cardmarket?: string;
  };
  legalities?: Record<string, string>;
}

interface ScryfallSearchResponse {
  data: ScryfallCard[];
  has_more: boolean;
}

export interface MtgSearchFilters {
  type?: string; // Scryfall t: token (e.g. "creature")
  colors?: string; // concatenation of W/U/B/R/G or "C" for colorless
  cmcMin?: number;
  cmcMax?: number;
  powerMin?: number;
  powerMax?: number;
  toughMin?: number;
  toughMax?: number;
  set?: string;
  desc?: string; // oracle-text substring (Scryfall `o:` operator)
  sort?: string; // name | cmc | power | toughness | usd | released
  dir?: "asc" | "desc";
}

// Keep this in sync with the UI options in app/search/page.tsx → MTG_SORTS.
// Anything in the allowlist that the UI doesn't expose is dead weight that
// could silently slip into a query via a future refactor.
const MTG_SORT_FIELDS = new Set([
  "name",
  "cmc",
  "power",
  "toughness",
  "usd",
  "released",
]);

function buildScryfallQuery(name: string, f: MtgSearchFilters): string {
  const parts: string[] = [];
  if (name) parts.push(quoteOr(name));
  if (f.type) parts.push(`t:${escapeToken(f.type)}`);
  if (f.colors && f.colors.length > 0) {
    // Colorless is exclusive: `c=c` matches exactly-colorless. Otherwise use
    // `c>=wu` (AND semantics — color identity contains at least W and U).
    const upper = f.colors.toUpperCase();
    if (upper === "C") {
      parts.push("c=c");
    } else {
      const concrete = upper.replace(/C/g, "");
      if (concrete) parts.push(`c>=${concrete.toLowerCase()}`);
    }
  }
  if (f.cmcMin !== undefined) parts.push(`cmc>=${f.cmcMin}`);
  if (f.cmcMax !== undefined) parts.push(`cmc<=${f.cmcMax}`);
  if (f.powerMin !== undefined) parts.push(`pow>=${f.powerMin}`);
  if (f.powerMax !== undefined) parts.push(`pow<=${f.powerMax}`);
  if (f.toughMin !== undefined) parts.push(`tou>=${f.toughMin}`);
  if (f.toughMax !== undefined) parts.push(`tou<=${f.toughMax}`);
  if (f.set) parts.push(`set:${escapeToken(f.set)}`);
  if (f.desc) parts.push(`o:${escapeToken(f.desc)}`);
  return parts.join(" ");
}

// Scryfall reads a bare "or" as an operator, so "Fact or Fiction" would find every
// card with either word. Parts the user quoted are matched first and kept as is.
function quoteOr(name: string): string {
  return name.replace(/"[^"]*"?|(?<!\S)or(?!\S)/gi, (part) =>
    part.startsWith('"') ? part : `"${part}"`,
  );
}

// Quote a value so Scryfall takes it as a single token: spaces would split it, and
// a bracket or quote would be read as syntax (an unclosed bracket is an error).
function escapeToken(value: string): string {
  if (/^"[^"]*"$/.test(value)) return value; // the user already quoted it
  if (!/[\s()"]/.test(value)) return value;
  if (!value.includes('"')) return `"${value}"`;
  // Scryfall doesn't understand \", but it does accept single quotes around it.
  return value.includes("'") ? `"${value.replace(/"/g, "")}"` : `'${value}'`;
}

export async function searchScryfall(
  query: string,
  filters: MtgSearchFilters = {},
): Promise<ScryfallCard[]> {
  const composed = buildScryfallQuery(query, filters);
  if (!composed) return [];
  // `unique=art` separates printings with distinct artwork (e.g. regular vs.
  // full-art) so users can collect them individually. `unique=cards` would
  // dedupe to a single row per oracle ID and hide full-art variants.
  const params = new URLSearchParams({
    q: composed,
    unique: "art",
  });
  // Without `order` Scryfall sorts by name; it has no relevance ranking. Always
  // send `dir` with it, because the default depends on the field: prices and
  // release dates would come highest or newest first.
  if (filters.sort && MTG_SORT_FIELDS.has(filters.sort)) {
    params.set("order", filters.sort);
    params.set("dir", filters.dir ?? "asc");
  }

  const res = await fetch(`${BASE}/cards/search?${params}`, {
    headers,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    next: { revalidate: 60 },
  });
  if (res.status === 404) return []; // Scryfall returns 404 for no-match
  if (!res.ok) throw new Error(`Scryfall search ${res.status}`);
  const data = (await res.json()) as ScryfallSearchResponse;
  return data.data ?? [];
}

/** Null when no such card exists; throws when Scryfall itself fails. */
export async function getScryfallById(
  id: string,
): Promise<ScryfallCard | null> {
  const url = `${BASE}/cards/${encodeURIComponent(id)}`;
  const res = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    next: { revalidate: 3600 },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Scryfall fetch ${res.status}`);
  return (await res.json()) as ScryfallCard;
}

const COLLECTION_BATCH = 75; // the most /cards/collection accepts
const COLLECTION_GAP_MS = 500; // its limit is 2 requests per second

/** Several cards in as few requests as possible. Cards that don't exist or
 *  couldn't be fetched are left out; it never throws. */
export async function getScryfallByIds(ids: string[]): Promise<ScryfallCard[]> {
  const cards: ScryfallCard[] = [];
  try {
    for (let i = 0; i < ids.length; i += COLLECTION_BATCH) {
      if (i > 0) await new Promise((r) => setTimeout(r, COLLECTION_GAP_MS));
      const batch = ids.slice(i, i + COLLECTION_BATCH);
      const res = await fetch(`${BASE}/cards/collection`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ identifiers: batch.map((id) => ({ id })) }),
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        next: { revalidate: 3600 },
      });
      // Don't send the rest: more requests after a 429 can get the app banned.
      if (!res.ok) break;
      const data = (await res.json()) as ScryfallSearchResponse;
      cards.push(...(data.data ?? []));
    }
  } catch {
    // Timed out or unreachable: return what arrived before.
  }
  return cards;
}

export function scryfallImage(c: ScryfallCard): string | null {
  return (
    c.image_uris?.normal ??
    c.image_uris?.large ??
    c.image_uris?.small ??
    c.card_faces?.[0]?.image_uris?.normal ??
    null
  );
}
