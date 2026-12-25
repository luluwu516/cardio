// Shown while the deck list loads. When the database can't be reached, the read
// is retried for about 7 seconds before the page can show an error.
export default function Loading() {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 pb-24 pt-6">
      <div className="mb-4 h-8 w-24 animate-pulse rounded bg-zinc-200 dark:bg-zinc-800" />
      <div className="mb-5 h-36 w-full animate-pulse rounded-lg bg-zinc-200 dark:bg-zinc-800" />
      <ul className="space-y-2">
        {Array.from({ length: 5 }).map((_, i) => (
          <li
            key={i}
            className="h-16 animate-pulse rounded-lg bg-zinc-200 dark:bg-zinc-800"
          />
        ))}
      </ul>
    </main>
  );
}
