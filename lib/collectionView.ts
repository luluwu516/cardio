// The filters, sort and page of /collection, to and from its URL.

import type {
  CollectionState,
  SortDir,
  SortKey,
} from "@/app/collection/types";
import { parseGameParam } from "./cards/types";

/** The advanced filters, all off. */
export const NO_ADVANCED = {
  typeFilter: "",
  keywordFilter: "",
  variantFilter: "",
  attributeFilter: "",
  raceFilter: "",
  levelFilter: "",
  colorsFilter: "",
};

export function hasAdvanced(view: typeof NO_ADVANCED): boolean {
  return Object.keys(NO_ADVANCED).some(
    (key) => view[key as keyof typeof NO_ADVANCED],
  );
}

const SORT_KEYS: SortKey[] = ["name", "quantity", "recent", "set"];

function parseSort(raw: string | null): { sortKey: SortKey; sortDir: SortDir } {
  const [k, d] = (raw ?? "").split(":");
  return {
    sortKey: (SORT_KEYS as string[]).includes(k) ? (k as SortKey) : "name",
    sortDir: d === "desc" ? "desc" : "asc",
  };
}

export function readView(params: {
  get: (key: string) => string | null;
}): CollectionState {
  const advanced = {
    typeFilter: params.get("type") ?? "",
    keywordFilter: params.get("kw") ?? "",
    variantFilter: params.get("variant") ?? "",
    attributeFilter: params.get("attr") ?? "",
    raceFilter: params.get("race") ?? "",
    levelFilter: params.get("level") ?? "",
    colorsFilter: params.get("colors") ?? "",
  };
  const page = Number(params.get("page"));
  return {
    query: params.get("q") ?? "",
    gameFilter: parseGameParam(params.get("game")),
    // Open when a filter is set, so the user can see what's active.
    showAdvanced: hasAdvanced(advanced),
    ...advanced,
    ...parseSort(params.get("sort")),
    // The list shows its last page when this is too high.
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
  };
}

export function viewUrl(view: CollectionState): string {
  const params = new URLSearchParams();
  const set = (key: string, value: string) => value && params.set(key, value);
  set("game", view.gameFilter === "YGO" ? "" : view.gameFilter);
  set("q", view.query.trim());
  set("type", view.typeFilter);
  set("kw", view.keywordFilter.trim());
  set("variant", view.variantFilter);
  set("attr", view.attributeFilter);
  set("race", view.raceFilter);
  set("level", view.levelFilter);
  set("colors", view.colorsFilter);
  if (view.sortKey !== "name" || view.sortDir !== "asc") {
    set("sort", `${view.sortKey}:${view.sortDir}`);
  }
  if (view.page > 1) set("page", String(view.page));
  const search = params.toString();
  return search ? `/collection?${search}` : "/collection";
}

/** Applies a change. Any new filter or sort starts at page 1. */
export function changeView(
  view: CollectionState,
  change: Partial<CollectionState>,
): CollectionState {
  const next = { ...view, ...change };
  const samePage = Object.keys(change).every(
    (key) => key === "page" || key === "showAdvanced",
  );
  return samePage ? next : { ...next, page: 1 };
}
