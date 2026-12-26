import type { EditView } from "@/lib/useQuantityEdits";

const BUTTON =
  "h-8 w-8 rounded-md border border-zinc-300 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800 ";
const DISABLED = "disabled:cursor-not-allowed disabled:opacity-40";

/** The −, + and Confirm buttons around a quantity. Only shows what
 *  lib/useQuantityEdits.ts holds; nothing is decided or saved here. */
export function QuantityStepper({
  edit: { quantity, dirty, saving },
  online,
  labels,
  onAdjust,
  onConfirm,
  numberClass = dirty ? "w-6 text-zinc-900 dark:text-zinc-100" : "w-6",
  addClass = "disabled:opacity-60",
  confirmClass = "ml-1 h-8",
}: {
  edit: EditView;
  online: boolean;
  /** What − and + do, for screen readers. */
  labels: { remove: string; add: string };
  onAdjust: (sign: 1 | -1) => void;
  onConfirm: () => void;
  numberClass?: string;
  addClass?: string;
  confirmClass?: string;
}) {
  const locked = saving || !online;
  return (
    <div className="flex shrink-0 items-center gap-1 self-end sm:self-auto">
      <button
        onClick={() => onAdjust(-1)}
        disabled={locked || quantity === 0}
        aria-label={labels.remove}
        className={BUTTON + DISABLED}
      >
        −
      </button>
      <span
        className={`text-center text-sm font-medium tabular-nums ${numberClass}`}
      >
        {quantity}
      </span>
      <button
        onClick={() => onAdjust(1)}
        disabled={locked}
        aria-label={labels.add}
        className={BUTTON + addClass}
      >
        +
      </button>
      <button
        onClick={onConfirm}
        disabled={locked || !dirty}
        className={`rounded-md bg-zinc-900 px-3 text-xs font-medium text-white hover:bg-zinc-800 dark:bg-white dark:text-black dark:hover:bg-zinc-200 ${DISABLED} ${confirmClass}`}
      >
        {saving ? "Saving…" : "Confirm"}
      </button>
    </div>
  );
}
