import { compareText } from "../compareText";

const BASE = "https://db.ygoprodeck.com/api/v7";

// Abort upstream calls that hang so a slow YGOPRODeck can't stall a request
// (the deck page waits for prices before it can show anything).
const FETCH_TIMEOUT_MS = 8000;

/** The parts of the API's card that the app reads. `cards.raw` keeps all of it. */
export interface YgoCard {
  id: number; // passcode
  name: string;
  type: string;
  desc: string;
  frameType: string;
  attribute?: string;
  level?: number;
  atk?: number; // -1 means "?"
  def?: number | null; // null for Link monsters
  linkval?: number; // Link monsters only
  archetype?: string;
  card_images: Array<{
    image_url: string;
  }>;
  card_sets?: Array<{
    set_name: string;
    set_rarity?: string;
  }>;
  card_prices?: Array<{
    tcgplayer_price: string;
  }>;
  banlist_info?: {
    ban_tcg?: string;
  };
}

interface YgoSearchResponse {
  data?: YgoCard[];
}

export interface YgoSearchFilters {
  type?: string;
  attribute?: string;
  race?: string;
  level?: number; // exact match (0–12)
  atkMin?: number;
  atkMax?: number;
  defMin?: number;
  defMax?: number;
  set?: string;
  desc?: string; // card-text substring (YGOPRODeck `desc=`)
  sort?: string; // name | atk | def | level
  dir?: "asc" | "desc";
}

// "?" (-1) isn't a low number, and cards without the number don't match either.
// YGOPRODeck's own `lte` does return "?".
const isAtMost = (value: number | null | undefined, max: number) =>
  value != null && value >= 0 && value <= max;

/** The number to sort by, or null when the card has none: Spells and Traps, "?"
 *  (sent as -1), and Link monsters, whose level is sent as 0. */
function sortValue(c: YgoCard, field: "atk" | "def" | "level"): number | null {
  if (field === "level" && c.linkval) return null;
  const value = c[field] ?? -1;
  return value < 0 ? null : value;
}

// Sorted here rather than upstream, because the results of two requests are
// merged. Cards without a number come last in both directions, and equal ones go
// by name, so the order (and what the limit cuts off) is always the same.
function sortYgo(
  cards: YgoCard[],
  field: string | undefined,
  dir: "asc" | "desc" | undefined,
): YgoCard[] {
  const sign = dir === "desc" ? -1 : 1;
  if (field === "name") {
    return [...cards].sort((a, b) => sign * compareText(a.name, b.name));
  }
  if (field !== "atk" && field !== "def" && field !== "level") return cards;
  return [...cards].sort((a, b) => {
    const x = sortValue(a, field);
    const y = sortValue(b, field);
    if (x !== y) {
      if (x === null) return 1;
      if (y === null) return -1;
      return sign * (x - y);
    }
    return compareText(a.name, b.name);
  });
}

// Archetype-name fallback: lets users find e.g. "Evil★Twin" archetype cards by
// typing "Evil Twin", and "@Ignister" by typing "Ignister", without entering
// the special characters that appear in the actual card names.
async function fetchYgoArchetypes(): Promise<string[]> {
  try {
    const res = await fetch(`${BASE}/archetypes.php`, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      next: { revalidate: 86400 },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as Array<{ archetype_name: string }>;
    return data.map((a) => a.archetype_name);
  } catch {
    return [];
  }
}

function normalizeForArchetype(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function findMatchingArchetype(
  query: string,
  archetypes: string[],
): string | null {
  const nq = normalizeForArchetype(query);
  // 4+ chars to avoid spurious wide matches like "dark" → "Dark Magician".
  if (nq.length < 4) return null;
  for (const a of archetypes) {
    if (normalizeForArchetype(a) === nq) return a;
  }
  // Then accept "archetype is a prefix of query" (e.g. typing
  // "Evil Twin Lil-la" still hits Evil★Twin). Skip very short archetype names.
  for (const a of archetypes) {
    const na = normalizeForArchetype(a);
    if (na.length >= 4 && nq.startsWith(na)) return a;
  }
  return null;
}

function buildBaseYgoParams(filters: YgoSearchFilters): URLSearchParams {
  const params = new URLSearchParams();
  // YGOPRODeck's `num` / `offset` parameters are currently broken upstream:
  // pairing them with `fname`, `archetype`, or even a plain `type` filter
  // returns HTTP 500 for nearly every query (verified 2026-05-26). Their
  // fname-only and filter-only result sets are bounded enough that we just
  // pull them whole and slice on our side.
  if (filters.type) params.set("type", filters.type);
  if (filters.attribute) params.set("attribute", filters.attribute);
  if (filters.race) params.set("race", filters.race);
  if (filters.set) params.set("cardset", filters.set);
  if (filters.desc) params.set("desc", filters.desc);
  // ATK / DEF support a single comparator each. We use gte for "min" and
  // post-filter to enforce "max" when both are present. A lone "max" is sent as
  // lte, since no comparator would download every card. `level` is sent as an exact
  // match — the UI offers a single dropdown rather than a min/max range.
  if (filters.atkMin !== undefined) params.set("atk", `gte${filters.atkMin}`);
  else if (filters.atkMax !== undefined) params.set("atk", `lte${filters.atkMax}`);
  if (filters.defMin !== undefined) params.set("def", `gte${filters.defMin}`);
  else if (filters.defMax !== undefined) params.set("def", `lte${filters.defMax}`);
  if (filters.level !== undefined) params.set("level", String(filters.level));
  return params;
}

async function fetchYgoCards(
  params: URLSearchParams,
  revalidate = 60,
): Promise<YgoCard[]> {
  const res = await fetch(`${BASE}/cardinfo.php?${params}`, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    next: { revalidate },
  });
  if (res.status === 400) return [];
  if (!res.ok) throw new Error(`YGOPRODeck search ${res.status}`);
  const data = (await res.json()) as YgoSearchResponse;
  return data.data ?? [];
}

export async function searchYgo(
  query: string,
  limit = 20,
  filters: YgoSearchFilters = {},
): Promise<YgoCard[]> {
  const baseParams = buildBaseYgoParams(filters);

  // Fname request: by-name fuzzy search.
  const fnamePromise: Promise<YgoCard[]> = (async () => {
    const p = new URLSearchParams(baseParams);
    if (query) p.set("fname", query);
    return fetchYgoCards(p);
  })();

  // Archetype request: in parallel, look up whether the query maps onto a
  // known archetype with special characters we can't expect users to type.
  const archetypePromise: Promise<YgoCard[]> = (async () => {
    if (!query || normalizeForArchetype(query).length < 4) return [];
    const archetypes = await fetchYgoArchetypes();
    const match = findMatchingArchetype(query, archetypes);
    if (!match) return [];
    const p = new URLSearchParams(baseParams);
    p.set("archetype", match);
    return fetchYgoCards(p);
  })();

  const [fnameCards, archetypeCards] = await Promise.all([
    fnamePromise,
    archetypePromise,
  ]);

  // Merge, dedupe by passcode; fname results listed first.
  const seen = new Set<number>();
  let cards: YgoCard[] = [];
  for (const c of [...fnameCards, ...archetypeCards]) {
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    cards.push(c);
  }

  const { atkMax, defMax } = filters;
  if (atkMax !== undefined) cards = cards.filter((c) => isAtMost(c.atk, atkMax));
  if (defMax !== undefined) cards = cards.filter((c) => isAtMost(c.def, defMax));

  return sortYgo(cards, filters.sort, filters.dir).slice(0, limit);
}

/** Null when no such card exists; throws when YGOPRODeck itself fails. */
export async function getYgoById(
  passcode: string | number,
): Promise<YgoCard | null> {
  const url = `${BASE}/cardinfo.php?id=${encodeURIComponent(String(passcode))}`;
  const res = await fetch(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    next: { revalidate: 3600 },
  });
  if (res.status === 400) return null;
  if (!res.ok) throw new Error(`YGOPRODeck fetch ${res.status}`);
  const data = (await res.json()) as YgoSearchResponse;
  return data.data?.[0] ?? null;
}

/** Several cards in one request: more than 20 per second gets our IP blocked for
 *  an hour. Cards that don't exist or couldn't be fetched are left out; it never
 *  throws. */
export async function getYgoByIds(passcodes: string[]): Promise<YgoCard[]> {
  if (passcodes.length === 0) return [];
  try {
    return await fetchYgoCards(
      new URLSearchParams({ id: passcodes.join(",") }),
      3600,
    );
  } catch {
    return [];
  }
}

/** Each card's place on the current TCG banlist, by passcode. Not read from the
 *  cached `raw`, which has the list from the day the card was cached: Konami
 *  publishes a new one every quarter. Empty when it can't be loaded, so nothing is
 *  flagged; it never throws. */
export async function getYgoBanlist(): Promise<Map<string, string>> {
  const list = new Map<string, string>();
  try {
    const cards = await fetchYgoCards(
      new URLSearchParams({ banlist: "tcg" }),
      86400,
    );
    for (const c of cards) {
      const tag = c.banlist_info?.ban_tcg;
      if (tag) list.set(String(c.id), tag);
    }
  } catch {
    // The deck still opens.
  }
  return list;
}

export function ygoImage(c: YgoCard): string | null {
  return c.card_images?.[0]?.image_url ?? null;
}
