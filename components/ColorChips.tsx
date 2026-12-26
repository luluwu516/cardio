import { MTG_COLOR_CHIPS, toggleColor } from "@/lib/cards/mtgColors";

/** Picks MTG colors, as a string like "WU". */
export function ColorChips({
  value,
  onChange,
}: {
  value: string;
  onChange: (colors: string) => void;
}) {
  return (
    <div className="flex gap-1">
      {MTG_COLOR_CHIPS.map((c) => {
        const active = value.includes(c);
        return (
          <button
            key={c}
            type="button"
            onClick={() => onChange(toggleColor(value, c))}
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
  );
}
