/** Shown when a page's data failed to load.
 *
 *  data-offline-skip tells public/sw.js not to cache a page containing it, so a
 *  failed load can't replace the user's good offline copy. */
export function LoadError({ children }: { children: React.ReactNode }) {
  return (
    <p
      data-offline-skip
      className="mb-3 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300"
    >
      {children}
    </p>
  );
}
