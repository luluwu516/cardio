"use client";

import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, use, useEffect, useState, useSyncExternalStore } from "react";

import {
  MAX_SEARCH_RESULTS,
  parseGameParam,
  type Game,
} from "@/lib/cards/types";
import {
  filtersForGame,
  hasAnyFilter,
  readFiltersFromParams,
  writeFiltersToParams,
  type SearchFilters,
} from "@/lib/cards/filters";
import { MTG_COLOR_CHIPS, toggleColor as toggleColorChip } from "@/lib/cards/mtgColors";
import { SearchInput } from "@/components/SearchInput";
import { useOnlineStatus } from "@/lib/useOnlineStatus";
import { useSearchResults, type SearchRequest } from "@/lib/useSearchResults";
import { useUrlChange } from "@/lib/useUrlChange";

const GAMES: Game[] = ["YGO", "MTG"];

// Full YGOPRODeck `type=` enumeration. Ordered: Main Deck monsters →
// Extra Deck monsters → Spell/Trap → other.
const YGO_TYPES = [
  // Main Deck
  "Effect Monster",
  "Flip Effect Monster",
  "Flip Tuner Effect Monster",
  "Gemini Monster",
  "Normal Monster",
  "Normal Tuner Monster",
  "Pendulum Effect Monster",
  "Pendulum Effect Ritual Monster",
  "Pendulum Flip Effect Monster",
  "Pendulum Normal Monster",
  "Pendulum Tuner Effect Monster",
  "Ritual Effect Monster",
  "Ritual Monster",
  "Spirit Monster",
  "Toon Monster",
  "Tuner Monster",
  "Union Effect Monster",
  // Extra Deck
  "Fusion Monster",
  "Link Monster",
  "Pendulum Effect Fusion Monster",
  "Synchro Monster",
  "Synchro Pendulum Effect Monster",
  "Synchro Tuner Monster",
  "XYZ Monster",
  "XYZ Pendulum Effect Monster",
  // Non-monster
  "Spell Card",
  "Trap Card",
  // Other
  "Skill Card",
  "Token",
];
const YGO_ATTRIBUTES = ["DARK", "LIGHT", "EARTH", "WATER", "FIRE", "WIND", "DIVINE"];
// `value` packs both sort field and direction into one select option:
//   ""        → no sort
//   "atk:desc" → sort=atk dir=desc
const YGO_SORTS: Array<{ value: string; label: string }> = [
  { value: "", label: "Relevance" },
  { value: "name:asc", label: "Name ↑" },
  { value: "name:desc", label: "Name ↓" },
  { value: "atk:asc", label: "ATK ↑" },
  { value: "atk:desc", label: "ATK ↓" },
  { value: "def:asc", label: "DEF ↑" },
  { value: "def:desc", label: "DEF ↓" },
  { value: "level:asc", label: "Level ↑" },
  { value: "level:desc", label: "Level ↓" },
];

const MTG_TYPES = [
  "Creature",
  "Instant",
  "Sorcery",
  "Enchantment",
  "Artifact",
  "Planeswalker",
  "Land",
  "Battle",
];
const MTG_SORTS: Array<{ value: string; label: string }> = [
  // Scryfall has no relevance ranking: without a sort it goes by name.
  { value: "", label: "Default" },
  { value: "name:asc", label: "Name ↑" },
  { value: "name:desc", label: "Name ↓" },
  { value: "cmc:asc", label: "Mana ↑" },
  { value: "cmc:desc", label: "Mana ↓" },
  { value: "power:asc", label: "Power ↑" },
  { value: "power:desc", label: "Power ↓" },
  { value: "toughness:asc", label: "Toughness ↑" },
  { value: "toughness:desc", label: "Toughness ↓" },
  { value: "usd:asc", label: "Price ↑" },
  { value: "usd:desc", label: "Price ↓" },
  { value: "released:asc", label: "Released ↑" },
  { value: "released:desc", label: "Released ↓" },
];

function packSort(filters: SearchFilters): string {
  if (!filters.sort) return "";
  return `${filters.sort}:${filters.dir ?? "asc"}`;
}

function keyOf(hit: { game: Game; external_id: string }): string {
  return `${hit.game}:${hit.external_id}`;
}

/** What the results on the page belong to. */
interface Committed {
  game: Game;
  query: string;
  filters: SearchFilters;
  /** The address that repeats this search. */
  pageUrl: string;
  /** Null when there is nothing to search for. */
  request: SearchRequest | null;
}

// Makes a new request object each time, so the same words can search again.
function commit(game: Game, query: string, filters: SearchFilters): Committed {
  const text = query.trim();
  const own = filtersForGame(filters, game);
  const params = new URLSearchParams();
  if (text) params.set("q", text);
  writeFiltersToParams(params, own);
  const request =
    text.length >= 2 || hasAnyFilter(own)
      ? { url: `/api/search/${game}?${params}` }
      : null;
  if (game !== "YGO") params.set("game", game);
  const search = params.toString();
  const pageUrl = search ? `/search?${search}` : "/search";
  return { game, query, filters, pageUrl, request };
}

function readSearch(params: { get: (key: string) => string | null }): Committed {
  return commit(
    parseGameParam(params.get("game")),
    params.get("q") ?? "",
    readFiltersFromParams(params),
  );
}

const neverChanges = () => () => {};

type ServerParams = Promise<Record<string, string | string[] | undefined>>;

/** `serverParams` is the query the server rendered. The first render must repeat it
 *  rather than read the URL: offline, the service worker answers with a copy saved
 *  under another search. */
function SearchInner({ serverParams }: { serverParams: ServerParams }) {
  const searchParams = useSearchParams();
  const rendered = use(serverParams);
  const online = useOnlineStatus();

  // The form state ("draft") and the search state ("committed") are kept
  // separate. Typing/toggling only updates the draft; results don't move
  // until the user presses Search / Enter / Apply / Reset. This is a different
  // model from earlier where every keystroke re-searched.
  const [committed, setCommitted] = useState(() =>
    readSearch({ get: (key) => [rendered[key]].flat()[0] ?? null }),
  );
  const [query, setQuery] = useState(committed.query);
  const [filters, setFilters] = useState(committed.filters);
  const [showAdvanced, setShowAdvanced] = useState(() =>
    hasAnyFilter(committed.filters),
  );

  const { game, pageUrl, request } = committed;

  // Repeats the search in the URL, unless it is the one on the page: that would
  // send it again and drop what the user is typing.
  function followUrl(params: URLSearchParams) {
    const next = readSearch(params);
    if (next.pageUrl === pageUrl) return;
    setCommitted(next);
    setQuery(next.query);
    setFilters(next.filters);
    setShowAdvanced(hasAnyFilter(next.filters));
  }

  const hydrated = useSyncExternalStore(
    neverChanges,
    () => true,
    () => false,
  );
  const [followsUrl, setFollowsUrl] = useState(false);
  if (hydrated && !followsUrl) {
    setFollowsUrl(true);
    followUrl(searchParams);
  }

  const { loading, hits, error, noMatches } = useSearchResults(request);
  // While the first search after switching games loads, `hits` is still the
  // other game's.
  const display = hits[0]?.game === game ? hits : [];
  const committedTrimmed = committed.query.trim();
  const hasFiltersCommitted = hasAnyFilter(
    filtersForGame(committed.filters, game),
  );
  const hasFiltersDraft = hasAnyFilter(filtersForGame(filters, game));

  // Mirror committed state → URL, so Back and a reload repeat the search. Not
  // with router.replace: this also runs when the page opens, and that would ask
  // the server for the page again. When such a request fails, Next reloads the
  // whole page, which then asks again: offline it never stopped. Not before the URL
  // has been read, or this would erase its search.
  useEffect(() => {
    if (!followsUrl) return;
    const { pathname, search } = window.location;
    if (pathname + search !== pageUrl) {
      window.history.replaceState(null, "", pageUrl);
    }
  }, [followsUrl, pageUrl]);

  // The Search tab clears the search from the URL.
  useUrlChange((params) => {
    if (followsUrl) followUrl(params);
  });

  function handleGameChange(g: Game) {
    if (g === game) return;
    // Filters between games are mostly disjoint; clear to avoid sending
    // YGO-only fields to Scryfall and vice-versa.
    setFilters({});
    setCommitted((prev) => commit(g, prev.query, {}));
  }

  function setField(key: keyof SearchFilters, value: string | undefined) {
    setFilters((prev) => {
      const next = { ...prev };
      if (!value) {
        delete next[key];
      } else {
        (next as Record<string, string>)[key] = value;
      }
      return next;
    });
  }

  function applySortValue(value: string) {
    // Sort is outside the Advanced panel and applies immediately to both the
    // form and the committed search.
    const mutate = (prev: SearchFilters): SearchFilters => {
      const next = { ...prev };
      delete next.sort;
      delete next.dir;
      if (value) {
        const [s, d] = value.split(":");
        next.sort = s;
        if (d === "desc") next.dir = "desc";
      }
      return next;
    };
    setFilters(mutate);
    setCommitted((prev) => commit(prev.game, prev.query, mutate(prev.filters)));
  }

  function toggleColor(c: string) {
    setFilters((prev) => {
      const nextStr = toggleColorChip(prev.colors ?? "", c);
      const next = { ...prev };
      if (nextStr) next.colors = nextStr;
      else delete next.colors;
      return next;
    });
  }

  function submitAll() {
    if (!online) return; // search needs the card APIs
    const next = commit(game, query, filters);
    // Holding Enter repeats the key; don't restart the same search each time.
    if (loading && next.request?.url === request?.url) return;
    setCommitted(next);
  }

  function resetFilters() {
    // Reset wipes the advanced-search form AND clears any committed filters,
    // so the user immediately sees a search with no filters. Sort is preserved
    // because it lives outside the Advanced panel.
    const keep: SearchFilters = {};
    if (filters.sort) keep.sort = filters.sort;
    if (filters.dir) keep.dir = filters.dir;
    setFilters(keep);
    setCommitted((prev) => commit(prev.game, prev.query, keep));
  }

  return (
    <main className="mx-auto w-full max-w-5xl px-4 pb-24 pt-6">
      <h1 className="mb-4 text-2xl font-semibold tracking-tight">Search</h1>

      <div className="mb-3 inline-flex rounded-md border border-zinc-300 p-0.5 dark:border-zinc-700">
        {GAMES.map((g) => (
          <button
            key={g}
            onClick={() => handleGameChange(g)}
            aria-pressed={game === g}
            disabled={!online}
            className={
              "rounded px-3 py-1 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 " +
              (game === g
                ? "bg-zinc-900 text-white dark:bg-white dark:text-black"
                : "text-zinc-700 dark:text-zinc-300")
            }
          >
            {g}
          </button>
        ))}
      </div>

      <div className="mb-2 flex items-stretch gap-2">
        <SearchInput
          value={query}
          onChange={setQuery}
          onKeyDown={(e) => {
            if (e.key === "Enter") submitAll();
          }}
          placeholder={
            game === "MTG"
              ? "Search MTG (e.g. Black Lotus)"
              : "Search YGO (e.g. Blue-Eyes White Dragon)"
          }
          className="flex-1"
        />
        <button
          onClick={submitAll}
          disabled={!online}
          title={online ? undefined : "Search is unavailable offline"}
          className="shrink-0 rounded-md bg-zinc-900 px-4 text-sm font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
        >
          Search
        </button>
      </div>

      {!online ? (
        <p className="mb-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-300">
          You&apos;re offline — search needs a connection. Your collection is
          still available to browse.
        </p>
      ) : null}

      <div className="mb-3 flex items-center justify-between gap-3">
        <button
          onClick={() => setShowAdvanced((v) => !v)}
          aria-expanded={showAdvanced}
          className="text-xs font-medium text-zinc-600 underline decoration-dotted hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
        >
          {showAdvanced ? "Hide advanced" : "Advanced search"}
        </button>
        <label className="flex items-center gap-1 text-xs text-zinc-600 dark:text-zinc-400">
          <span className="hidden sm:inline">Sort by</span>
          <select
            aria-label="Sort by"
            value={packSort(filters)}
            onChange={(e) => applySortValue(e.target.value)}
            disabled={!online}
            className="rounded-md border border-zinc-300 bg-white px-2 py-1 text-xs outline-none focus:border-zinc-500 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900"
          >
            {(game === "YGO" ? YGO_SORTS : MTG_SORTS).map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {showAdvanced ? (
        <section className="mb-4 rounded-lg border border-zinc-300 bg-white p-3 shadow-sm dark:border-zinc-700 dark:bg-zinc-900">
          {game === "YGO" ? (
            <YgoFilterPanel
              filters={filters}
              onField={setField}
            />
          ) : (
            <MtgFilterPanel
              filters={filters}
              onField={setField}
              onToggleColor={toggleColor}
            />
          )}
          <div className="mt-3 flex items-center justify-end gap-2 border-t border-zinc-200 pt-3 dark:border-zinc-800">
            <button
              onClick={resetFilters}
              disabled={!online || (!hasFiltersDraft && !hasFiltersCommitted)}
              className="rounded-md border border-zinc-300 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              Reset
            </button>
            <button
              onClick={submitAll}
              disabled={!online}
              className="rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
            >
              Apply
            </button>
          </div>
        </section>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="mb-3 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300"
        >
          {error}
        </p>
      ) : null}

      {loading ? (
        <p className="text-sm text-zinc-500">Searching…</p>
      ) : noMatches ? (
        <div className="text-sm text-zinc-500">
          <p className="font-medium text-zinc-700 dark:text-zinc-300">
            {committedTrimmed ? `No results for “${committedTrimmed}”.` : "No results."}
          </p>
          <p className="mt-1">
            Check the spelling, try fewer words, or switch to the{" "}
            {game === "YGO" ? "MTG" : "YGO"} tab.
          </p>
        </div>
      ) : hits.length >= MAX_SEARCH_RESULTS ? (
        <p className="mb-3 text-sm text-zinc-500">
          Showing the first {MAX_SEARCH_RESULTS}. Add more of the name or a
          filter to narrow it down.
        </p>
      ) : null}

      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
        {display.map((hit) => {
          const key = keyOf(hit);
          const owned = hit.owned;
          const detailHref = `/cards/${hit.game}/${encodeURIComponent(hit.external_id)}`;
          // When the user clicks "Add" from a card not yet in their collection
          // the detail page should land with the variant picker pre-opened
          // and the default variant (Common / Nonfoil) primed to +1.
          const addHref = `${detailHref}?action=add`;

          return (
            <li
              key={key}
              className="overflow-hidden rounded-lg border border-zinc-300 bg-white shadow-sm dark:border-zinc-700 dark:bg-zinc-900"
            >
              <Link href={detailHref} className="block">
                <div className="relative aspect-[5/7] w-full bg-zinc-100 dark:bg-zinc-800">
                  {hit.image_url ? (
                    <Image
                      src={hit.image_url}
                      alt={hit.name}
                      fill
                      sizes="(min-width:1024px) 200px, (min-width:640px) 240px, 50vw"
                      className="object-contain"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-xs text-zinc-500">
                      No image
                    </div>
                  )}
                </div>
                <div className="space-y-1 px-2 pt-2">
                  <p className="truncate text-sm font-medium">{hit.name}</p>
                  <p className="truncate text-xs text-zinc-500">{hit.type}</p>
                  <p className="truncate text-xs tabular-nums text-zinc-700 dark:text-zinc-300">
                    {hit.price ?? "No price"}
                  </p>
                </div>
              </Link>

              <div className="px-2 pb-2 pt-1">
                {owned === 0 ? (
                  <Link
                    href={addHref}
                    className="flex h-8 w-full items-center justify-center rounded-md border border-zinc-300 px-2 text-xs font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                  >
                    Add
                  </Link>
                ) : (
                  <Link
                    href={detailHref}
                    className="flex h-8 w-full items-center justify-center rounded-md bg-emerald-50 px-2 text-xs font-medium text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-900/30 dark:text-emerald-300 dark:hover:bg-emerald-900/50"
                  >
                    In collection · {owned}
                  </Link>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </main>
  );
}

function FilterField({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
        {label}
      </span>
      {children}
    </label>
  );
}

const inputCls =
  "w-full rounded-md border border-zinc-300 bg-white px-2 py-1.5 text-sm outline-none focus:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-900";

function YgoFilterPanel({
  filters,
  onField,
}: {
  filters: SearchFilters;
  onField: (k: keyof SearchFilters, v: string | undefined) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <FilterField label="Type">
        <select
          value={filters.type ?? ""}
          onChange={(e) => onField("type", e.target.value || undefined)}
          className={inputCls}
        >
          <option value="">Any</option>
          {YGO_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </FilterField>
      <FilterField label="Attribute">
        <select
          value={filters.attribute ?? ""}
          onChange={(e) => onField("attribute", e.target.value || undefined)}
          className={inputCls}
        >
          <option value="">Any</option>
          {YGO_ATTRIBUTES.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      </FilterField>
      <FilterField label="Race">
        <input
          type="text"
          value={filters.race ?? ""}
          onChange={(e) => onField("race", e.target.value || undefined)}
          placeholder="e.g. Dragon"
          className={inputCls}
        />
      </FilterField>
      <FilterField label="Level">
        <input
          type="number"
          inputMode="numeric"
          min={0}
          max={12}
          value={filters.level ?? ""}
          onChange={(e) => onField("level", e.target.value || undefined)}
          placeholder="0–12"
          className={inputCls}
        />
      </FilterField>
      <FilterField label="Set">
        <input
          type="text"
          value={filters.set ?? ""}
          onChange={(e) => onField("set", e.target.value || undefined)}
          placeholder="e.g. Chaos Origins"
          className={inputCls}
        />
      </FilterField>
      <FilterField label="Keyword">
        <input
          type="text"
          value={filters.desc ?? ""}
          onChange={(e) => onField("desc", e.target.value || undefined)}
          placeholder="e.g. negate"
          className={inputCls}
        />
      </FilterField>
      {/* sm+ row-fillers so ATK/DEF wrap to their own row instead of trailing
          behind Set / Keyword. */}
      <div className="hidden sm:block" aria-hidden />
      <div className="hidden sm:block" aria-hidden />
      <FilterField label="ATK ≥">
        <input
          type="number"
          inputMode="numeric"
          min={0}
          max={5000}
          value={filters.atkMin ?? ""}
          onChange={(e) => onField("atkMin", e.target.value || undefined)}
          className={inputCls}
        />
      </FilterField>
      <FilterField label="ATK ≤">
        <input
          type="number"
          inputMode="numeric"
          min={0}
          max={5000}
          value={filters.atkMax ?? ""}
          onChange={(e) => onField("atkMax", e.target.value || undefined)}
          className={inputCls}
        />
      </FilterField>
      <FilterField label="DEF ≥">
        <input
          type="number"
          inputMode="numeric"
          min={0}
          max={5000}
          value={filters.defMin ?? ""}
          onChange={(e) => onField("defMin", e.target.value || undefined)}
          className={inputCls}
        />
      </FilterField>
      <FilterField label="DEF ≤">
        <input
          type="number"
          inputMode="numeric"
          min={0}
          max={5000}
          value={filters.defMax ?? ""}
          onChange={(e) => onField("defMax", e.target.value || undefined)}
          className={inputCls}
        />
      </FilterField>
    </div>
  );
}

function MtgFilterPanel({
  filters,
  onField,
  onToggleColor,
}: {
  filters: SearchFilters;
  onField: (k: keyof SearchFilters, v: string | undefined) => void;
  onToggleColor: (color: string) => void;
}) {
  const colors = filters.colors ?? "";
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <FilterField label="Type">
        <select
          value={filters.type ?? ""}
          onChange={(e) => onField("type", e.target.value || undefined)}
          className={inputCls}
        >
          <option value="">Any</option>
          {MTG_TYPES.map((t) => (
            <option key={t} value={t.toLowerCase()}>
              {t}
            </option>
          ))}
        </select>
      </FilterField>
      <FilterField label="Set">
        <input
          type="text"
          value={filters.set ?? ""}
          onChange={(e) => onField("set", e.target.value || undefined)}
          placeholder="e.g. Lorwyn Eclipsed"
          className={inputCls}
        />
      </FilterField>
      <FilterField label="Keyword">
        <input
          type="text"
          value={filters.desc ?? ""}
          onChange={(e) => onField("desc", e.target.value || undefined)}
          placeholder="e.g. draw a card"
          className={inputCls}
        />
      </FilterField>
      <div className="col-span-2 sm:col-span-4">
        <FilterField label="Colors">
          <div className="flex gap-1">
            {MTG_COLOR_CHIPS.map((c) => {
              const active = colors.includes(c);
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => onToggleColor(c)}
                  aria-pressed={active}
                  aria-label={`Toggle ${c}`}
                  className={
                    "flex h-9 flex-1 items-center justify-center rounded-md border transition-colors " +
                    (active
                      ? "border-zinc-900 bg-zinc-200 ring-2 ring-zinc-900 ring-offset-1 dark:border-white dark:bg-zinc-700 dark:ring-white"
                      : "border-zinc-300 bg-white hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800")
                  }
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`https://svgs.scryfall.io/card-symbols/${c}.svg`}
                    alt={c}
                    width={22}
                    height={22}
                  />
                </button>
              );
            })}
          </div>
        </FilterField>
      </div>
      <FilterField label="Mana value ≥">
        <input
          type="number"
          inputMode="numeric"
          min={0}
          max={16}
          value={filters.cmcMin ?? ""}
          onChange={(e) => onField("cmcMin", e.target.value || undefined)}
          className={inputCls}
        />
      </FilterField>
      <FilterField label="Mana value ≤">
        <input
          type="number"
          inputMode="numeric"
          min={0}
          max={16}
          value={filters.cmcMax ?? ""}
          onChange={(e) => onField("cmcMax", e.target.value || undefined)}
          className={inputCls}
        />
      </FilterField>
      <FilterField label="Power ≥">
        <input
          type="number"
          inputMode="numeric"
          min={0}
          max={20}
          value={filters.powerMin ?? ""}
          onChange={(e) => onField("powerMin", e.target.value || undefined)}
          className={inputCls}
        />
      </FilterField>
      <FilterField label="Power ≤">
        <input
          type="number"
          inputMode="numeric"
          min={0}
          max={20}
          value={filters.powerMax ?? ""}
          onChange={(e) => onField("powerMax", e.target.value || undefined)}
          className={inputCls}
        />
      </FilterField>
      <FilterField label="Toughness ≥">
        <input
          type="number"
          inputMode="numeric"
          min={0}
          max={20}
          value={filters.toughMin ?? ""}
          onChange={(e) => onField("toughMin", e.target.value || undefined)}
          className={inputCls}
        />
      </FilterField>
      <FilterField label="Toughness ≤">
        <input
          type="number"
          inputMode="numeric"
          min={0}
          max={20}
          value={filters.toughMax ?? ""}
          onChange={(e) => onField("toughMax", e.target.value || undefined)}
          className={inputCls}
        />
      </FilterField>
    </div>
  );
}

export default function SearchPage({
  searchParams,
}: {
  searchParams: ServerParams;
}) {
  return (
    <Suspense fallback={null}>
      <SearchInner serverParams={searchParams} />
    </Suspense>
  );
}
