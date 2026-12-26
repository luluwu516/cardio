"use client";

import Image from "next/image";
import Link from "next/link";

import { QuantityStepper } from "@/components/QuantityStepper";
import { useOnlineStatus } from "@/lib/useOnlineStatus";
import type { EditView } from "@/lib/useQuantityEdits";
import type { CollectionRow } from "./types";

// One row in the collection list. The −/+ buttons only stage a change; the
// server is only hit when the user presses Confirm. When the resulting quantity
// reaches 0 the server action deletes the row, which replaces the dedicated
// Remove button. The staged change lives in CollectionList, because this
// component unmounts when the user pages or filters.
export function CollectionItem({
  row,
  edit,
  onAdjust,
  onConfirm,
}: {
  row: CollectionRow;
  edit: EditView;
  onAdjust: (sign: 1 | -1) => void;
  onConfirm: () => void;
}) {
  // CollectionRow.card is nullable in the type but the caller filters out
  // rows without a card before rendering — keep the bang assertion local.
  const card = row.card!;
  const online = useOnlineStatus();

  return (
    <li className="flex flex-col gap-1 rounded-lg border border-zinc-200 bg-white p-2 dark:border-zinc-800 dark:bg-zinc-900">
      <div className="flex gap-3">
        <Link
          href={`/cards/${card.game}/${encodeURIComponent(card.external_id)}`}
          prefetch={false}
          aria-label={card.name}
          className="relative h-20 w-14 shrink-0 overflow-hidden rounded bg-zinc-100 dark:bg-zinc-800"
        >
          {card.image_url ? (
            <Image
              src={card.image_url}
              alt={card.name}
              fill
              sizes="56px"
              className="object-cover"
            />
          ) : null}
        </Link>
        {/* Right column matches the image height. The name/variant link grows
            so the controls sit at the bottom on mobile (and to the right,
            vertically centered, on desktop). */}
        <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
          <Link
            href={`/cards/${card.game}/${encodeURIComponent(card.external_id)}`}
            prefetch={false}
            className="block min-w-0 flex-1"
          >
            <p className="truncate text-sm font-medium">
              {card.name}
              {/* Variant sits inline on desktop, but on mobile it gets its own
                  line below so a long name can't push it out of view. */}
              <span className="ml-1 hidden text-xs font-normal text-zinc-500 sm:inline">
                ({row.variant})
              </span>
            </p>
            <p className="truncate text-xs text-zinc-500 sm:hidden">
              {row.variant}
            </p>
          </Link>
          <QuantityStepper
            edit={edit}
            online={online}
            labels={{ remove: "Decrease quantity", add: "Increase quantity" }}
            onAdjust={onAdjust}
            onConfirm={onConfirm}
            confirmClass="ml-2 h-8"
          />
        </div>
      </div>
      {edit.error ? (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
          {edit.error}
        </p>
      ) : null}
    </li>
  );
}
