"use client";

import { useMemo, useState } from "react";

import { callAction } from "@/lib/actionResult";
import type { Game } from "@/lib/cards/types";
import { resolveTypedRarity, YGO_RARITY_ORDER } from "@/lib/cards/variants";
import { cardPath, savedCopiesChanged } from "@/lib/savedCopies";
import { useOnlineStatus } from "@/lib/useOnlineStatus";
import { useQuantityEdits } from "@/lib/useQuantityEdits";
import { QuantityProblems } from "@/components/QuantityProblems";
import { applyDelta } from "@/app/search/actions";

// Sentinel <option> value: reveal the free-text field so the user can enter a
// rarity that isn't in YGO_RARITY_ORDER yet (e.g. a freshly released one).
const OTHER = "__other__";

interface Props {
  game: Game;
  externalId: string;
  /** The card's name. */
  name: string;
  variants: string[];
  /** Owned quantity keyed by variant name. */
  ownedByVariant: Record<string, number>;
  /** Open the picker on mount — used when the user clicks "Add" from the
   *  search results page (`?action=add`). All variants start at the user's
   *  current owned quantity; nothing is pre-incremented so the user picks
   *  which rarity/finish to bump. */
  autoOpen: boolean;
}

export function VariantPicker({
  game,
  externalId,
  name,
  variants,
  ownedByVariant,
  autoOpen,
}: Props) {
  const quantities = useMemo(
    () => new Map(Object.entries(ownedByVariant)),
    [ownedByVariant],
  );
  const edits = useQuantityEdits(quantities);
  const online = useOnlineStatus();
  const [open, setOpen] = useState<boolean>(autoOpen || quantities.size > 0);
  // Rarities the user added that weren't in the card's API payload. Rendered
  // after `variants`; the +/− / Confirm flow below works on them unchanged.
  const [customVariants, setCustomVariants] = useState<string[]>([]);
  const [addChoice, setAddChoice] = useState<string>("");
  const [customText, setCustomText] = useState<string>("");
  const [customError, setCustomError] = useState<string | null>(null);
  // Dedupe: after a Confirm the server revalidation can fold a freshly-added
  // custom rarity back into `variants`, while `customVariants` still holds it —
  // without this the rarity would render twice (and collide on the React key).
  const allVariants = [...new Set([...variants, ...customVariants])];
  const total = allVariants.reduce((s, v) => s + edits.current(v), 0);

  // Dropdown only offers rarities not already shown; "Other…" is always last.
  const addableRarities = YGO_RARITY_ORDER.filter(
    (r) => !allVariants.includes(r),
  );

  function addVariant() {
    const typed = (addChoice === OTHER ? customText : addChoice).trim();
    if (!typed) return;
    const name = resolveTypedRarity(typed, allVariants);
    if (!name) {
      setCustomError(`“${typed}” isn't a rarity. Enter the rarity's name.`);
      return;
    }
    if (!allVariants.includes(name)) {
      setCustomVariants((v) => [...v, name]);
    }
    setAddChoice("");
    setCustomText("");
  }

  return (
    <section className="mt-5 rounded-lg border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium">
          {total === 0
            ? "Not in collection"
            : `In collection · ${total}`}
        </p>
        {!open ? (
          <button
            onClick={() => setOpen(true)}
            disabled={!online}
            title={online ? undefined : "Unavailable offline"}
            className="rounded-md bg-zinc-900 px-3 py-2 text-sm font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
          >
            Add
          </button>
        ) : null}
      </div>

      <div className="mt-2 empty:hidden">
        <QuantityProblems
          problems={edits.hiddenProblems((v) => allVariants.includes(v))}
          onDismiss={edits.dismiss}
        />
      </div>

      {open ? (
        <ul className="mt-3 space-y-2 border-t border-zinc-200 pt-3 dark:border-zinc-800">
          {allVariants.map((variant) => {
            const { quantity, dirty, saving, error } = edits.view(variant);
            const label = `${name} (${variant})`;
            return (
              <li
                key={variant}
                className="grid grid-cols-[1fr_auto] items-center gap-2"
              >
                <span className="truncate text-sm font-medium">{variant}</span>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => edits.adjust(variant, label, -1)}
                    disabled={saving || quantity === 0 || !online}
                    aria-label="Decrease"
                    className="h-8 w-8 rounded-md border border-zinc-300 text-sm hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-800"
                  >
                    −
                  </button>
                  <span
                    className={
                      "w-7 text-center text-sm font-medium tabular-nums " +
                      (quantity > 0
                        ? "text-zinc-900 dark:text-zinc-100"
                        : "text-zinc-500")
                    }
                  >
                    {quantity}
                  </span>
                  <button
                    onClick={() => edits.adjust(variant, label, +1)}
                    disabled={saving || !online}
                    aria-label="Increase"
                    className="h-8 w-8 rounded-md border border-zinc-300 text-sm hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-800"
                  >
                    +
                  </button>
                  <button
                    onClick={() =>
                      edits.confirm(variant, async (change) => {
                        const outcome = await callAction(
                          applyDelta,
                          game,
                          externalId,
                          variant,
                          change,
                        );
                        savedCopiesChanged(
                          ["/collection", cardPath(game, externalId)],
                          externalId,
                        );
                        return outcome;
                      })
                    }
                    disabled={!dirty || saving || !online}
                    className="ml-1 rounded-md bg-zinc-900 px-3 py-1 text-xs font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
                  >
                    {saving ? "Saving…" : "Confirm"}
                  </button>
                </div>
                {error ? (
                  <p
                    role="alert"
                    className="col-span-2 text-xs text-red-600 dark:text-red-400"
                  >
                    {error}
                  </p>
                ) : null}
              </li>
            );
          })}

          {game === "YGO" ? (
            <li className="flex flex-wrap items-center gap-2 border-t border-zinc-200 pt-3 dark:border-zinc-800">
              <select
                value={addChoice}
                onChange={(e) => {
                  setAddChoice(e.target.value);
                  setCustomError(null);
                }}
                disabled={!online}
                aria-label="Rarity to add"
                className="h-8 rounded-md border border-zinc-300 bg-white px-2 text-sm disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900"
              >
                <option value="">Add a rarity…</option>
                {addableRarities.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
                <option value={OTHER}>Other…</option>
              </select>
              {addChoice === OTHER ? (
                <input
                  type="text"
                  value={customText}
                  onChange={(e) => {
                    setCustomText(e.target.value);
                    setCustomError(null);
                  }}
                  disabled={!online}
                  placeholder="Rarity name"
                  aria-label="Custom rarity name"
                  aria-invalid={!!customError}
                  className="h-8 min-w-0 flex-1 rounded-md border border-zinc-300 bg-white px-2 text-sm disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900"
                />
              ) : null}
              <button
                onClick={addVariant}
                disabled={
                  !online ||
                  addChoice === "" ||
                  (addChoice === OTHER && customText.trim() === "")
                }
                className="h-8 rounded-md border border-zinc-300 px-3 text-xs font-medium hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-800"
              >
                Add
              </button>
              {customError ? (
                <p
                  role="alert"
                  className="basis-full text-xs text-red-600 dark:text-red-400"
                >
                  {customError}
                </p>
              ) : null}
            </li>
          ) : null}
        </ul>
      ) : null}
    </section>
  );
}
