"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { mtgPrimaryType } from "@/lib/cards/rawFields";
import type { Game } from "@/lib/cards/types";
import { callAction } from "@/lib/actionResult";
import { changeView, readView, viewUrl } from "@/lib/collectionView";
import { compareText } from "@/lib/compareText";
import { csvEscape, downloadBlob, ymd } from "@/lib/csv";
import { cardPath, savedCopiesChanged } from "@/lib/savedCopies";
import { nameMatcher } from "@/lib/searchText";
import { straightQuotes } from "@/lib/straightQuotes";
import { useQuantityEdits } from "@/lib/useQuantityEdits";
import { useUrlChange } from "@/lib/useUrlChange";
import { QuantityProblems } from "@/components/QuantityProblems";

import { changeQuantity, exportCollectionBackup } from "./actions";
import { AdvancedPanel } from "./AdvancedPanel";
import { CollectionItem } from "./CollectionItem";
import { BackupButton, BackupStatus, CollectionToolbar } from "./CollectionToolbar";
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
      cmp = compareText(a.card?.name ?? "", b.card?.name ?? "");
      break;
    case "quantity":
      cmp = a.quantity - b.quantity;
      break;
    case "recent":
      cmp = compareText(a.created_at, b.created_at);
      break;
    case "set":
      cmp = compareText(a.card?.set ?? "", b.card?.set ?? "");
      break;
  }
  if (cmp !== 0) return cmp * sign;
  // Stable secondary order: name → variant so same-card variants stay together.
  const byName = compareText(a.card?.name ?? "", b.card?.name ?? "");
  if (byName !== 0) return byName;
  return compareText(a.variant, b.variant);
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

const neverChanges = () => () => {};

// ─── Component ──────────────────────────────────────────────────────────────

/** `initialSearch` is the query string the server rendered. The first render must
 *  repeat that view rather than read the URL: offline, the service worker answers
 *  with a copy saved under other filters. */
export function CollectionList({
  rows,
  initialSearch,
}: {
  rows: CollectionRow[];
  initialSearch: string;
}) {
  const searchParams = useSearchParams();

  // The whole view (query, game, filters, sort, page) seeds from the URL, so Back
  // from a card restores it. Every change goes through `patch`.
  const [state, setState] = useState(() =>
    readView(new URLSearchParams(initialSearch)),
  );
  const patch = (p: Partial<CollectionState>) =>
    setState((prev) => changeView(prev, p));

  const hydrated = useSyncExternalStore(
    neverChanges,
    () => true,
    () => false,
  );
  const [followsUrl, setFollowsUrl] = useState(false);
  if (hydrated && !followsUrl) {
    setFollowsUrl(true);
    setState(readView(searchParams));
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
      typeOptions: Array.from(types).sort(compareText),
      variantOptions: Array.from(variants).sort(compareText),
      attributeOptions: Array.from(attributes).sort(compareText),
      raceOptions: Array.from(races).sort(compareText),
      levelOptions: Array.from(levels).sort((a, b) => a - b),
    };
  }, [rows, gameFilter]);

  const filtered = useMemo(() => {
    const matchesName = query.trim() ? nameMatcher(query) : null;
    const kw = straightQuotes(keywordFilter).trim().toLowerCase();
    return rows.filter((row) => {
      if (!row.card) return false;
      if (row.card.game !== gameFilter) return false;
      if (matchesName && !matchesName(row.card.name)) return false;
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

  // Mirror the view → URL. Written synchronously via the History API rather than a
  // debounced router.replace: the user often clicks a card right after filtering,
  // and a pending replace would be cancelled on unmount, dropping params from the
  // URL. replaceState integrates with useSearchParams (see Next "Native History
  // API" docs). Not before the URL has been read, or this would erase its filters.
  const url = viewUrl({ ...state, page: safePage });
  useEffect(() => {
    if (followsUrl) window.history.replaceState(null, "", url);
  }, [followsUrl, url]);

  // The Collection tab clears the filters from the URL.
  useUrlChange((params) => {
    const view = readView(params);
    if (followsUrl && viewUrl(view) !== url) setState(view);
  });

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
          {/* Decks and wishlists can exist without any owned card. */}
          <div className="mt-4 space-y-2">
            <BackupButton busy={backupBusy} onBackup={backup} />
            <BackupStatus error={backupError} message={backupMsg} />
          </div>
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
