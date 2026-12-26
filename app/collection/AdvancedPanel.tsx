"use client";

import { ColorChips } from "@/components/ColorChips";
import { SelectField, TextField } from "@/components/FilterFields";

import type { AdvancedOptions, CollectionState, Patch } from "./types";

interface Props {
  state: CollectionState;
  patch: Patch;
  options: AdvancedOptions;
  advancedActive: boolean;
  onReset: () => void;
}

// Advanced search form for /collection. Row 1 (Type / Keyword / Variant) is
// shared across games; row 2 swaps in YGO-specific dropdowns or the MTG
// color chip picker. Live-filter — every change applies immediately, no
// Apply button (the underlying filter is client-side and free).
export function AdvancedPanel({
  state,
  patch,
  options,
  advancedActive,
  onReset,
}: Props) {
  const {
    gameFilter,
    typeFilter,
    keywordFilter,
    variantFilter,
    attributeFilter,
    raceFilter,
    levelFilter,
    colorsFilter,
  } = state;
  const { typeOptions, variantOptions, attributeOptions, raceOptions, levelOptions } =
    options;

  return (
    <section className="rounded-lg border border-zinc-300 bg-white p-3 shadow-sm dark:border-zinc-700 dark:bg-zinc-900">
      {/* Row 1 — common to both games. */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <SelectField
          label="Type"
          value={typeFilter}
          onChange={(v) => patch({ typeFilter: v })}
          options={typeOptions}
        />
        <TextField
          label="Keyword"
          value={keywordFilter}
          onChange={(v) => patch({ keywordFilter: v })}
          placeholder={gameFilter === "YGO" ? "e.g. negate" : "e.g. draw a card"}
        />
        <SelectField
          label="Variant"
          value={variantFilter}
          onChange={(v) => patch({ variantFilter: v })}
          options={variantOptions}
          className="col-span-2 sm:col-span-1"
        />
      </div>

      {/* Row 2 — YGO: Attribute / Race / Level, MTG: Colors. */}
      {gameFilter === "YGO" ? (
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <SelectField
            label="Attribute"
            value={attributeFilter}
            onChange={(v) => patch({ attributeFilter: v })}
            options={attributeOptions}
          />
          <SelectField
            label="Race"
            value={raceFilter}
            onChange={(v) => patch({ raceFilter: v })}
            options={raceOptions}
          />
          <SelectField
            label="Level"
            value={levelFilter}
            onChange={(v) => patch({ levelFilter: v })}
            options={levelOptions.map(String)}
            className="col-span-2 sm:col-span-1"
          />
        </div>
      ) : (
        <div className="mt-3">
          <span className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
            Colors
          </span>
          <ColorChips
            value={colorsFilter}
            onChange={(colors) => patch({ colorsFilter: colors })}
          />
        </div>
      )}

      <div className="mt-3 flex items-center justify-end border-t border-zinc-200 pt-3 dark:border-zinc-800">
        <button
          onClick={onReset}
          disabled={!advancedActive}
          className="rounded-md border border-zinc-300 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-800"
        >
          Reset
        </button>
      </div>
    </section>
  );
}
