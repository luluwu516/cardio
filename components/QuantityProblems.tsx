import type { QuantityProblem } from "@/lib/useQuantityEdits";

/** Failed quantity changes whose card isn't on the screen. */
export function QuantityProblems({
  problems,
  onDismiss,
}: {
  problems: QuantityProblem[];
  onDismiss: (key: string) => void;
}) {
  if (problems.length === 0) return null;
  return (
    <ul role="alert" className="mb-3 space-y-2">
      {problems.map((p) => (
        <li
          key={p.key}
          className="flex items-start justify-between gap-3 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300"
        >
          <span>
            <span className="font-medium">{p.name}:</span> {p.message}
          </span>
          <button
            onClick={() => onDismiss(p.key)}
            className="shrink-0 underline"
          >
            Dismiss
          </button>
        </li>
      ))}
    </ul>
  );
}
