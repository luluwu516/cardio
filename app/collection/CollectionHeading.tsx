"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { callAction } from "@/lib/actionResult";
import {
  addResults,
  importBatches,
  importedText,
  NOTHING_IMPORTED,
  rowsFromCsv,
  skippedText,
} from "@/lib/backup";
import { setOutdated } from "@/lib/pageRefresh";
import {
  ALL_DECKS,
  downloadLatest,
  savedCopiesChanged,
} from "@/lib/savedCopies";
import { useOnlineStatus } from "@/lib/useOnlineStatus";
import { importCollectionBackup } from "./actions";

// How long the "Collection" title must be held before the (rarely needed)
// restore-import control appears. Deliberately long so it's never triggered by
// accident — cloud data loss is unlikely, this is a break-glass feature.
const HOLD_MS = 6000;

export function CollectionHeading() {
  const router = useRouter();
  const online = useOnlineStatus();
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  function startHold() {
    if (revealed || holdTimer.current) return;
    holdTimer.current = setTimeout(() => {
      holdTimer.current = null;
      setRevealed(true);
    }, HOLD_MS);
  }
  function cancelHold() {
    if (holdTimer.current) {
      clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // let the same file be re-selected later
    if (!file) return;
    // The picker may have been opened online and the file chosen after going
    // offline — bail with a clear message instead of a raw network error.
    if (!online) {
      setError("You're offline — reconnect to import.");
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    let total = NOTHING_IMPORTED;
    let rowsInFile = 0;
    try {
      const text = await file.text();
      const rows = rowsFromCsv(text);
      if (rows.length === 0) throw new Error("No rows found in the file.");
      rowsInFile = rows.length;
      // One at a time and in order: later rows rely on cards created by earlier ones.
      for (const batch of importBatches(rows)) {
        total = addResults(
          total,
          await callAction(importCollectionBackup, batch),
        );
      }
      setMessage(importedText(total) + skippedText(total));
    } catch (err) {
      const reason = (err as Error).message;
      setError(
        rowsInFile === 0
          ? reason
          // "At least": the reply about the last rows may be what was lost.
          : `imported at least ${total.entries + total.deckCards} of ${rowsInFile} rows before it stopped. You can import the same file again to finish. Reason: ${reason}`,
      );
    } finally {
      setBusy(false);
      // Also after a failure: the batches before it are already saved.
      if (rowsInFile > 0) {
        savedCopiesChanged(["/decks"], ALL_DECKS);
        // A refresh that fails reloads the whole page, and with it this message and
        // the user's unconfirmed quantities. So first make sure it can work.
        if (await downloadLatest("/collection")) router.refresh();
        else setOutdated("/collection");
      }
    }
  }

  return (
    <div className="flex-1">
      <h1
        onPointerDown={startHold}
        onPointerUp={cancelHold}
        onPointerLeave={cancelHold}
        onPointerCancel={cancelHold}
        className="select-none text-2xl font-semibold tracking-tight"
      >
        Collection
      </h1>

      {revealed ? (
        <div className="mt-2 rounded-lg border border-zinc-200 bg-zinc-50 p-3 text-sm dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-zinc-500">
              Restore from a backup CSV. Existing cards, decks and wishlists
              are updated to the backup&apos;s quantities and notes; nothing is
              deleted.
            </p>
            <button
              onClick={() => setRevealed(false)}
              className="shrink-0 text-xs text-zinc-500 underline hover:text-zinc-900 dark:hover:text-zinc-100"
            >
              Hide
            </button>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            onChange={onFile}
            className="hidden"
          />
          <button
            onClick={() => fileRef.current?.click()}
            disabled={busy || !online}
            title={online ? undefined : "Unavailable offline"}
            className="mt-2 rounded-md border border-zinc-300 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-800"
          >
            {busy ? "Importing…" : "Import backup CSV"}
          </button>
          {!online ? (
            <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
              Offline — import needs a connection.
            </p>
          ) : null}
          {message ? (
            <p className="mt-2 text-xs text-green-700 dark:text-green-400">
              {message}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">
              Import failed: {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
