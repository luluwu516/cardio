"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { mtgPrimaryType } from "@/lib/cards/rawFields";
import { parseGameParam, type Game } from "@/lib/cards/types";
import { callAction } from "@/lib/actionResult";
import { csvEscape, downloadBlob, ymd } from "@/lib/csv";
import { cardPath, savedCopiesChanged } from "@/lib/savedCopies";
import { straightQuotes } from "@/lib/straightQuotes";
import { useQuantityEdits } from "@/lib/useQuantityEdits";
import { QuantityProblems } from "@/components/QuantityProblems";

import { changeQuantity, exportCollectionBackup } from "./actions";
import { AdvancedPanel } from "./AdvancedPanel";
import { CollectionItem } from "./CollectionItem";
import { CollectionToolbar } from "./CollectionToolbar";
import type {
  CollectionRow,
  CollectionState,
  SortDir,
  SortKey,
} from "./types";

const PAGE_SIZE = 20;

// ─── CSV export ──────────────────────────────────────────────────────────────

const CSV_HEADER = [
  "game",
  "external_id",
  "name",
  "type",
  "variant",
  "quantity",
  "set",
  "created_at",
].join(",");

function buildCollectionCsv(rows: CollectionRow[]): string {
  const lines: string[] = [CSV_HEADER];
  for (const row of rows) {
    const card = row.card;
    if (!card) continue;
    lines.push(
      [
        card.game,
        csvEscape(card.external_id),
        csvEscape(card.name),
        csvEscape(card.type),
        csvEscape(row.variant),
        row.quantity,
        csvEscape(card.set),
        row.created_at,
      ].join(","),
    );
  }
  return lines.join("\n");
}

// ─── Sort / filter helpers ──────────────────────────────────────────────────

function compareBySort(
  a: CollectionRow,
  b: CollectionRow,
  key: SortKey,
  dir: SortDir,
): number {
  const sign = dir === "asc" ? 1 : -1;
  let cmp = 0;
  switch (key) {
    case "name":
      cmp = (a.card?.name ?? "").localeCompare(b.card?.name ?? "");
      break;
    case "quantity":
      cmp = a.quantity - b.quantity;
      break;
    case "recent":
      cmp = a.created_at.localeCompare(b.created_at);
      break;
    case "set":
      cmp = (a.card?.set ?? "").localeCompare(b.card?.set ?? "");
      break;
  }
  if (cmp !== 0) return cmp * sign;
  // Stable secondary order: name → variant so same-card variants stay together.
  const byName = (a.card?.name ?? "").localeCompare(b.card?.name ?? "");
  if (byName !== 0) return byName;
  return a.variant.localeCompare(b.variant);
}

// MTG groups by primary type ("Creature" covers "Legendary Creature — Goblin");
// YGO uses the type column verbatim.
function rowPrimaryType(card: NonNullable<CollectionRow["card"]>): string | null {
  return card.game === "MTG" ? mtgPrimaryType(card.type) : card.type;
}

function colorsMatch(cardColors: string[], filter: string): boolean {
  if (!filter) return true;
  if (filter === "C") return cardColors.length === 0;
  // filter is a concatenation of W/U/B/R/G — card must contain ALL of them.
  for (const c of filter) {
    if (!cardColors.includes(c)) return false;
  }
  return true;
}

// ─── URL <-> state restore ──────────────────────────────────────────────────

const SORT_KEYS: SortKey[] = ["name", "quantity", "recent", "set"];

function parseSort(raw: string | null): { sortKey: SortKey; sortDir: SortDir } {
  const [k, d] = (raw ?? "").split(":");
  return {
    sortKey: (SORT_KEYS as string[]).includes(k) ? (k as SortKey) : "name",
    sortDir: d === "desc" ? "desc" : "asc",
  };
}

// ─── Component ──────────────────────────────────────────────────────────────

export function CollectionList({ rows }: { rows: CollectionRow[] }) {
  const searchParams = useSearchParams();

  // Everything page-local lives in one bag of state. Mutations go through
  // `patch`, which collapses what used to be ~13 individual useStates into a
  // single update path. The whole view (query, game, advanced filters, sort)
  // seeds from the URL so a back-nav from a card detail page restores it — not
  // just the name query. The advanced panel auto-opens when any of its filters
  // is restored so the user can see what's active.
  const [state, setState] = useState<CollectionState>(() => {
    const sp = searchParams;
    const advanced = {
      typeFilter: sp.get("type") ?? "",
      keywordFilter: sp.get("kw") ?? "",
      variantFilter: sp.get("variant") ?? "",
      attributeFilter: sp.get("attr") ?? "",
      raceFilter: sp.get("race") ?? "",
      levelFilter: sp.get("level") ?? "",
      colorsFilter: sp.get("colors") ?? "",
    };
    const { sortKey, sortDir } = parseSort(sp.get("sort"));
    return {
      query: sp.get("q") ?? "",
      gameFilter: parseGameParam(sp.get("game")),
      showAdvanced: Object.values(advanced).some(Boolean),
      ...advanced,
      sortKey,
      sortDir,
      page: 1,
    };
  });
  function patch(p: Partial<CollectionState>) {
    setState((prev) => ({ ...prev, ...p }));
  }
  const {
    query,
    gameFilter,
    showAdvanced,
    typeFilter,
    keywordFilter,
    variantFilter,
    attributeFilter,
    raceFilter,
    levelFilter,
    colorsFilter,
    sortKey,
    sortDir,
    page,
  } = state;

  // Kept here, not in the rows, so paging or filtering doesn't lose a staged
  // change or hide a failed save.
  const quantities = useMemo(
    () => new Map(rows.map((r) => [r.id, r.quantity])),
    [rows],
  );
  const edits = useQuantityEdits(quantities);

  const [backupBusy, setBackupBusy] = useState(false);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [backupMsg, setBackupMsg] = useState<string | null>(null);

  // Reset to page 1 whenever the filter/sort signature changes. Uses the
  // React-recommended "adjust state during render" pattern (see "Storing
  // information from previous renders" in the React docs). `page` is
  // deliberately excluded — otherwise paging would reset itself in a loop.
  const filterSig = JSON.stringify({
    q: query.trim(),
    gameFilter,
    typeFilter,
    kw: keywordFilter.trim(),
    variantFilter,
    attributeFilter,
    raceFilter,
    levelFilter,
    colorsFilter,
    sortKey,
    sortDir,
  });
  const [prevFilterSig, setPrevFilterSig] = useState(filterSig);
  if (prevFilterSig !== filterSig) {
    setPrevFilterSig(filterSig);
    patch({ page: 1 });
  }

  function changeGame(g: Game) {
    if (g === gameFilter) return;
    // Switching games clears the advanced filters — most are game-specific,
    // and even shared ones (Type) won't match the other game's vocabulary.
    patch({
      gameFilter: g,
      typeFilter: "",
      keywordFilter: "",
      variantFilter: "",
      attributeFilter: "",
      raceFilter: "",
      levelFilter: "",
      colorsFilter: "",
    });
  }

  function resetAdvanced() {
    patch({
      typeFilter: "",
      keywordFilter: "",
      variantFilter: "",
      attributeFilter: "",
      raceFilter: "",
      levelFilter: "",
      colorsFilter: "",
    });
  }

  // Mirror the whole view → URL so a back-navigation from a card detail page
  // restores it (name query *and* advanced filters / sort). We write the URL
  // synchronously via the History API rather than a debounced router.replace:
  // client-side filtering shows results instantly, so the user often clicks a
  // card within a debounce window — a pending replace would then be cancelled
  // on unmount, dropping params from the URL. replaceState is cheap and
  // integrates with useSearchParams (see Next "Native History API" docs).
  useEffect(() => {
    const params = new URLSearchParams();
    if (gameFilter !== "YGO") params.set("game", gameFilter);
    const trimmed = query.trim();
    if (trimmed) params.set("q", trimmed);
    if (typeFilter) params.set("type", typeFilter);
    const kw = keywordFilter.trim();
    if (kw) params.set("kw", kw);
    if (variantFilter) params.set("variant", variantFilter);
    if (attributeFilter) params.set("attr", attributeFilter);
    if (raceFilter) params.set("race", raceFilter);
    if (levelFilter) params.set("level", levelFilter);
    if (colorsFilter) params.set("colors", colorsFilter);
    if (sortKey !== "name" || sortDir !== "asc") {
      params.set("sort", `${sortKey}:${sortDir}`);
    }
    const qs = params.toString();
    window.history.replaceState(
      null,
      "",
      qs ? `/collection?${qs}` : "/collection",
    );
  }, [
    gameFilter,
    query,
    typeFilter,
    keywordFilter,
    variantFilter,
    attributeFilter,
    raceFilter,
    levelFilter,
    colorsFilter,
    sortKey,
    sortDir,
  ]);

  // Dropdown options are scoped to the current game and to what the user
  // actually owns — no point offering "Foil" to a YGO-only player or
  // "Creature" when no creature is in the collection.
  const options = useMemo(() => {
    const types = new Set<string>();
    const variants = new Set<string>();
    const attributes = new Set<string>();
    const races = new Set<string>();
    const levels = new Set<number>();
    for (const r of rows) {
      if (!r.card || r.card.game !== gameFilter) continue;
      const t = rowPrimaryType(r.card);
      if (t) types.add(t);
      variants.add(r.variant);
      if (r.card.attribute) attributes.add(r.card.attribute);
      if (r.card.race) races.add(r.card.race);
      if (r.card.level !== null) levels.add(r.card.level);
    }
    return {
      typeOptions: Array.from(types).sort((a, b) => a.localeCompare(b)),
      variantOptions: Array.from(variants).sort((a, b) => a.localeCompare(b)),
      attributeOptions: Array.from(attributes).sort((a, b) => a.localeCompare(b)),
      raceOptions: Array.from(races).sort((a, b) => a.localeCompare(b)),
      levelOptions: Array.from(levels).sort((a, b) => a - b),
    };
  }, [rows, gameFilter]);

  const filtered = useMemo(() => {
    const q = straightQuotes(query).trim().toLowerCase();
    const kw = straightQuotes(keywordFilter).trim().toLowerCase();
    return rows.filter((row) => {
      if (!row.card) return false;
      if (row.card.game !== gameFilter) return false;
      if (q && !row.card.name.toLowerCase().includes(q)) return false;
      if (typeFilter && rowPrimaryType(row.card) !== typeFilter) return false;
      if (kw && !(row.card.description ?? "").toLowerCase().includes(kw))
        return false;
      if (variantFilter && row.variant !== variantFilter) return false;
      if (row.card.game === "YGO") {
        if (attributeFilter && row.card.attribute !== attributeFilter)
          return false;
        if (raceFilter && row.card.race !== raceFilter) return false;
        if (levelFilter && row.card.level !== Number(levelFilter)) return false;
      } else {
        if (colorsFilter && !colorsMatch(row.card.colors, colorsFilter))
          return false;
      }
      return true;
    });
  }, [
    rows,
    query,
    gameFilter,
    typeFilter,
    keywordFilter,
    variantFilter,
    attributeFilter,
    raceFilter,
    levelFilter,
    colorsFilter,
  ]);

  const sorted = useMemo(
    () => [...filtered].sort((a, b) => compareBySort(a, b, sortKey, sortDir)),
    [filtered, sortKey, sortDir],
  );

  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * PAGE_SIZE;
  const pageRows = sorted.slice(pageStart, pageStart + PAGE_SIZE);
  const showingFrom = sorted.length === 0 ? 0 : pageStart + 1;
  const showingTo = pageStart + pageRows.length;

  function goToPage(p: number) {
    patch({ page: p });
    // Scroll back to the top so the new first row is visible — otherwise on
    // a long page the user lands mid-scroll on stale rows.
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function exportCsv(game: Game) {
    // Human-readable per-game export (for Excel / Numbers). Dumps every row of
    // the chosen game — not just what the filter currently shows. This is the
    // lightweight view, not the restore backup (see backup() below).
    const subset = rows.filter((r) => r.card?.game === game);
    if (subset.length === 0) return;
    const csv = buildCollectionCsv(subset);
    const filename = `cardio-${game.toLowerCase()}-collection-${ymd(new Date())}.csv`;
    downloadBlob(csv, filename, "text/csv;charset=utf-8");
  }

  // Full restore backup: fetches the complete card data (incl. raw) server-side
  // — it isn't on the page — so a future import can rebuild without re-hitting
  // the card APIs. Covers the whole collection (both games), decks and
  // wishlists in one file.
  async function backup() {
    if (backupBusy) return;
    setBackupBusy(true);
    setBackupError(null);
    setBackupMsg(null);
    try {
      const csv = await callAction(exportCollectionBackup);
      downloadBlob(
        csv,
        `cardio-backup-${ymd(new Date())}.csv`,
        "text/csv;charset=utf-8",
      );
      // A download is near-invisible on mobile (it lands in Files), so confirm.
      setBackupMsg("Backup downloaded ✓");
      setTimeout(() => setBackupMsg(null), 4000);
    } catch (e) {
      setBackupError((e as Error).message);
    } finally {
      setBackupBusy(false);
    }
  }

  // One pass instead of two full scans per keystroke — these recompute on every
  // render, and at a few thousand rows the double .filter().length was the kind
  // of work that shows up as input lag on a phone.
  const { ygoCount, mtgCount } = useMemo(() => {
    let ygo = 0;
    let mtg = 0;
    for (const r of rows) {
      if (r.card?.game === "YGO") ygo += 1;
      else if (r.card?.game === "MTG") mtg += 1;
    }
    return { ygoCount: ygo, mtgCount: mtg };
  }, [rows]);
  const advancedActive = !!(
    typeFilter ||
    keywordFilter ||
    variantFilter ||
    attributeFilter ||
    raceFilter ||
    levelFilter ||
    colorsFilter
  );

  const shownIds = new Set(pageRows.map((r) => r.id));
  const problems = (
    <QuantityProblems
      problems={edits.hiddenProblems((id) => shownIds.has(id))}
      onDismiss={edits.dismiss}
    />
  );

  // Rendered here rather than in the page, so a failed change to the last card
  // still has somewhere to show.
  if (rows.length === 0) {
    return (
      <>
        {problems}
        <div className="rounded-lg border border-dashed border-zinc-300 p-6 text-center text-sm text-zinc-500 dark:border-zinc-700">
          <p>No cards yet.</p>
          <Link
            href="/search"
            className="mt-2 inline-block font-medium text-zinc-900 underline dark:text-zinc-100"
          >
            Search and add your first card →
          </Link>
        </div>
      </>
    );
  }

  return (
    <>
      <CollectionToolbar
        state={state}
        patch={patch}
        ygoCount={ygoCount}
        mtgCount={mtgCount}
        advancedActive={advancedActive}
        onGameChange={changeGame}
        onExport={exportCsv}
        onBackup={backup}
        backupBusy={backupBusy}
        backupError={backupError}
        backupMsg={backupMsg}
      />

      {showAdvanced ? (
        <div className="mb-3">
          <AdvancedPanel
            state={state}
            patch={patch}
            options={options}
            advancedActive={advancedActive}
            onReset={resetAdvanced}
          />
        </div>
      ) : null}

      {problems}

      <p className="mb-2 text-xs text-zinc-500">
        {sorted.length === 0
          ? `0 of ${rows.length} card${rows.length === 1 ? "" : "s"}`
          : `Showing ${showingFrom}–${showingTo} of ${sorted.length}${
              sorted.length !== rows.length ? ` (filtered from ${rows.length})` : ""
            }`}
      </p>

      {sorted.length === 0 ? (
        <p className="rounded-lg border border-dashed border-zinc-300 p-4 text-center text-sm text-zinc-500 dark:border-zinc-700">
          No matches.
        </p>
      ) : (
        <>
          <ul className="space-y-2">
            {pageRows.map((row) => (
              <CollectionItem
                key={row.id}
                row={row}
                {...edits.view(row.id)}
                onAdjust={(sign) =>
                  edits.adjust(row.id, `${row.card?.name} (${row.variant})`, sign)
                }
                onConfirm={() =>
                  edits.confirm(row.id, async (change) => {
                    const outcome = await callAction(
                      changeQuantity,
                      row.id,
                      change,
                    );
                    const { game, external_id } = row.card!;
                    savedCopiesChanged(
                      ["/collection", cardPath(game, external_id)],
                      external_id,
                    );
                    return outcome;
                  })
                }
              />
            ))}
          </ul>

          {totalPages > 1 ? (
            <div className="mt-3 flex items-center justify-between gap-3 text-xs">
              <button
                onClick={() => goToPage(Math.max(1, safePage - 1))}
                disabled={safePage === 1}
                className="rounded-md border border-zinc-300 px-3 py-1.5 font-medium hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-800"
              >
                ← Prev
              </button>
              <span className="text-zinc-500">
                Page {safePage} of {totalPages}
              </span>
              <button
                onClick={() => goToPage(Math.min(totalPages, safePage + 1))}
                disabled={safePage === totalPages}
                className="rounded-md border border-zinc-300 px-3 py-1.5 font-medium hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-800"
              >
                Next →
              </button>
            </div>
          ) : null}
        </>
      )}
    </>
  );
}
