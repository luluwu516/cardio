const BASE = "https://db.ygoprodeck.com/api/v7";

// Abort upstream calls that hang so a slow YGOPRODeck can't stall a request
// (the deck page waits for prices before it can show anything).
const FETCH_TIMEOUT_MS = 8000;

export interface YgoCard {
  id: number; // passcode
  name: string;
  type: string;
  desc: string;
  frameType: string;
  attribute?: string;
  level?: number;
  atk?: number;
  def?: number;
  archetype?: string;
  card_images: Array<{
    id: number;
    image_url: string;
    image_url_small: string;
  }>;
  card_sets?: Array<{
    set_name: string;
    set_code: string;
    set_rarity?: string;
    set_price?: string;
  }>;
  card_prices?: Array<{
    tcgplayer_price: string;
    cardmarket_price: string;
    coolstuffinc_price: string;
    ebay_price: string;
    amazon_price: string;
  }>;
  banlist_info?: {
    ban_tcg?: string;
    ban_ocg?: string;
    ban_goat?: string;
  };
}

interface YgoSearchResponse {
  data?: YgoCard[];
  error?: string;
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
  sort?: string; // atk | def | level | name | type | id | new
  dir?: "asc" | "desc";
}

const YGO_SORT_FIELDS = new Set([
  "atk",
  "def",
  "level",
  "name",
  "type",
  "id",
  "new",
]);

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
  if (filters.sort && YGO_SORT_FIELDS.has(filters.sort)) {
    params.set("sort", filters.sort);
  }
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

  if (filters.atkMax !== undefined) {
    const max = filters.atkMax;
    cards = cards.filter((c) => (c.atk ?? 0) <= max);
  }
  if (filters.defMax !== undefined) {
    const max = filters.defMax;
    cards = cards.filter((c) => (c.def ?? 0) <= max);
  }

  // YGOPRODeck's `sort` covers ascending only; flip ourselves for desc.
  if (filters.dir === "desc" && filters.sort) {
    cards = [...cards].reverse();
  }

  return cards.slice(0, limit);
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

export function ygoImage(c: YgoCard): string | null {
  return c.card_images?.[0]?.image_url ?? null;
}
