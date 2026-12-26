import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";

import { loadFailed } from "@/lib/dbError";
import { renderTime } from "@/lib/renderTime";
import { createClient } from "@/lib/supabase/server";
import { getScryfallById } from "@/lib/cards/scryfall";
import { getYgoById, ygoImage } from "@/lib/cards/ygoprodeck";
import {
  mtgVariantsFromRaw,
  ygoVariantsFromRaw,
} from "@/lib/cards/variants";
import { applyAlias } from "@/lib/cards/aliases";
import { pickMtgFields, pickSetInfo } from "@/lib/cards/rawFields";
import { tcgPlayerSearchUrl } from "@/lib/cards/tcgplayer";
import { mtgRow } from "@/lib/cards/upsert";
import { isGame, type Game } from "@/lib/cards/types";
import { BackButton } from "@/components/BackButton";
import { LoadError } from "@/components/LoadError";
import { PageContent } from "@/components/PageContent";
import { InlineSymbols } from "@/components/ManaSymbols";
import { SavedCopyNotice } from "@/components/SavedCopyNotice";
import { VariantPicker } from "./VariantPicker";

interface CardDetail {
  /** UUID on the public.cards row when the card has already been cached
   *  there; null if we constructed the detail from a live external fetch
   *  (in which case there can't be any user_cards rows pointing at it). */
  internal_id: string | null;
  game: Game;
  external_id: string;
  name: string;
  type: string | null;
  description: string | null;
  image_url: string | null;
  mana_cost: string | null;
  /** MTG only: e.g. ["W","U"]. Empty array means colorless; null means YGO
   *  (the row should be hidden on the detail page). */
  colors: string[] | null;
  attribute: string | null;
  atk: number | null;
  def: number | null;
  level: number | null;
  archetype: string | null;
  legalities: Record<string, string> | null;
  tcgplayer_url: string | null;
  scryfall_uri: string | null;
  set_name: string | null;
  set_query: string | null;
  /** Available variants for this card — rarities for YGO, finishes for MTG. */
  variants: string[];
}


async function loadFromCards(
  supabase: ReturnType<typeof createClient> extends Promise<infer S> ? S : never,
  game: Game,
  externalId: string,
): Promise<CardDetail | null> {
  const { data, error } = await supabase
    .from("cards")
    .select("*")
    .eq("game", game)
    .eq("external_id", externalId)
    .maybeSingle();
  // Not the same as "not cached yet": falling back to the card API would show an
  // owned card as not owned.
  if (error) throw error;
  if (!data) return null;
  const raw = (data.raw ?? {}) as Record<string, unknown>;
  const setInfo = pickSetInfo(game, raw);
  const variants =
    game === "YGO" ? ygoVariantsFromRaw(raw) : mtgVariantsFromRaw(raw);
  // Use the official name for both the heading and the TCGPlayer search link —
  // TCGPlayer indexes the official name, not the upstream's outdated one.
  const displayName = applyAlias(game, data.external_id, data.name);
  return {
    internal_id: data.id,
    game,
    external_id: data.external_id,
    name: displayName,
    type: data.type,
    description: data.description,
    image_url: data.image_url,
    mana_cost: data.mana_cost,
    colors: game === "MTG" ? pickMtgFields(raw).colors : null,
    attribute: data.attribute,
    atk: typeof raw.atk === "number" ? (raw.atk as number) : null,
    def: typeof raw.def === "number" ? (raw.def as number) : null,
    level: typeof raw.level === "number" ? (raw.level as number) : null,
    archetype:
      typeof raw.archetype === "string" ? (raw.archetype as string) : null,
    legalities:
      raw.legalities && typeof raw.legalities === "object"
        ? (raw.legalities as Record<string, string>)
        : null,
    tcgplayer_url: tcgPlayerSearchUrl(game, displayName),
    scryfall_uri:
      typeof raw.scryfall_uri === "string" ? (raw.scryfall_uri as string) : null,
    ...setInfo,
    variants,
  };
}

async function loadFromExternal(
  game: Game,
  externalId: string,
): Promise<CardDetail | null> {
  if (game === "MTG") {
    const c = await getScryfallById(externalId);
    if (!c) return null;
    const displayName = applyAlias("MTG", c.id, c.name);
    // The same values the card gets once it is cached.
    const row = mtgRow(c);
    return {
      internal_id: null,
      game,
      external_id: c.id,
      name: displayName,
      type: row.type,
      description: row.description,
      image_url: row.image_url,
      mana_cost: row.mana_cost,
      colors: row.colors,
      attribute: null,
      atk: null,
      def: null,
      level: null,
      archetype: null,
      legalities: c.legalities ?? null,
      tcgplayer_url: tcgPlayerSearchUrl("MTG", displayName),
      scryfall_uri: null,
      set_name: c.set_name ?? c.set ?? null,
      set_query: c.set ?? null,
      variants: mtgVariantsFromRaw(c),
    };
  }
  const c = await getYgoById(externalId);
  if (!c) return null;
  const ygoSetName = c.card_sets?.[0]?.set_name ?? null;
  const displayName = applyAlias("YGO", String(c.id), c.name);
  return {
    internal_id: null,
    game,
    external_id: String(c.id),
    name: displayName,
    type: c.type,
    description: c.desc,
    image_url: ygoImage(c),
    mana_cost: null,
    colors: null,
    attribute: c.attribute ?? null,
    atk: typeof c.atk === "number" ? c.atk : null,
    def: typeof c.def === "number" ? c.def : null,
    level: typeof c.level === "number" ? c.level : null,
    archetype: c.archetype ?? null,
    legalities: null,
    tcgplayer_url: tcgPlayerSearchUrl("YGO", displayName),
    scryfall_uri: null,
    set_name: ygoSetName,
    set_query: ygoSetName,
    variants: ygoVariantsFromRaw(c),
  };
}

// A failed read must not look like a missing card or like owning zero copies.
function CardLoadError({ message }: { message: string }) {
  return (
    <PageContent failed className="mx-auto w-full max-w-2xl px-4 pb-24 pt-6">
      <div className="mb-4">
        <BackButton />
      </div>
      <LoadError>{message}</LoadError>
    </PageContent>
  );
}

interface OwnedRow {
  quantity: number;
  variant: string;
}

export default async function CardDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ game: string; externalId: string }>;
  searchParams: Promise<{ action?: string }>;
}) {
  const { game: rawGame, externalId } = await params;
  const { action } = await searchParams;
  if (!isGame(rawGame)) notFound();
  const game = rawGame;

  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  // The proxy only lets signed-in users through, so this is a failed lookup.
  // supabase-js gives no useful text for it (the message is "{}" on a 5xx).
  if (userError) {
    return (
      <CardLoadError message="Couldn't check your sign-in. Please try again in a few minutes." />
    );
  }

  let detail: CardDetail | null;
  try {
    detail =
      (await loadFromCards(supabase, game, externalId)) ??
      (await loadFromExternal(game, externalId));
  } catch (e) {
    return <CardLoadError message={loadFailed("this card", e)} />;
  }
  if (!detail) notFound();

  // Initial owned quantities, keyed by variant. Aggregates over the small
  // possibility of duplicate rows (shouldn't happen with our unique index,
  // but be defensive). When detail.internal_id is null the card was loaded
  // from a live external fetch — no row in public.cards yet, so by FK
  // there can't be user_cards rows either; skip the query.
  const ownedByVariant: Record<string, number> = {};
  if (user && detail.internal_id) {
    // RLS already restricts user_cards to the current user, but the explicit
    // filter is cheap insurance and reads clearly at the call site.
    const { data, error } = await supabase
      .from("user_cards")
      .select("quantity, variant")
      .eq("card_id", detail.internal_id)
      .eq("user_id", user.id);
    if (error) return <CardLoadError message={loadFailed("your copies of this card", error)} />;
    for (const row of (data ?? []) as OwnedRow[]) {
      ownedByVariant[row.variant] = (ownedByVariant[row.variant] ?? 0) + row.quantity;
    }
  }

  // Make sure any variant a user already owns shows up in the picker even
  // if the card's current API payload no longer lists that rarity / finish.
  const seenVariants = new Set(detail.variants);
  for (const v of Object.keys(ownedByVariant)) {
    if (!seenVariants.has(v)) {
      detail.variants.push(v);
      seenVariants.add(v);
    }
  }

  const autoOpen = action === "add";

  return (
    <PageContent className="mx-auto w-full max-w-2xl px-4 pb-24 pt-6">
      <SavedCopyNotice renderedAt={renderTime()} />
      <div className="mb-4">
        <BackButton />
      </div>

      <div className="flex flex-col gap-5 sm:flex-row">
        <div className="relative mx-auto aspect-[5/7] w-full max-w-[260px] overflow-hidden rounded-lg bg-zinc-100 sm:w-1/2 dark:bg-zinc-800">
          {detail.image_url ? (
            <Image
              src={detail.image_url}
              alt={detail.name}
              fill
              sizes="(min-width:640px) 260px, 90vw"
              priority
              className="object-contain"
            />
          ) : (
            <div className="flex h-full items-center justify-center text-xs text-zinc-500">
              No image
            </div>
          )}
        </div>

        <div className="flex-1 space-y-2">
          <div>
            <span className="inline-block rounded bg-zinc-100 px-2 py-0.5 text-xs font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
              {detail.game}
            </span>
          </div>
          <h1 className="text-xl font-semibold tracking-tight">{detail.name}</h1>
          {detail.type ? (
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              {detail.type}
            </p>
          ) : null}
          {detail.set_name && detail.set_query ? (
            <p className="text-sm">
              <Link
                href={`/search?game=${detail.game}&set=${encodeURIComponent(detail.set_query)}`}
                className="font-medium text-zinc-700 underline decoration-dotted hover:text-zinc-900 dark:text-zinc-300 dark:hover:text-zinc-100"
              >
                {detail.set_name}
              </Link>
            </p>
          ) : null}

          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 pt-2 text-sm">
            {detail.mana_cost ? (
              <>
                <dt className="text-zinc-500">Mana</dt>
                <dd className="font-medium">
                  <InlineSymbols text={detail.mana_cost} size={18} />
                </dd>
              </>
            ) : null}
            {detail.colors !== null ? (
              <>
                <dt className="text-zinc-500">Color</dt>
                <dd className="font-medium">
                  <InlineSymbols
                    text={
                      detail.colors.length > 0
                        ? detail.colors.map((c) => `{${c}}`).join("")
                        : "{C}"
                    }
                    size={18}
                  />
                </dd>
              </>
            ) : null}
            {detail.attribute ? (
              <>
                <dt className="text-zinc-500">Attribute</dt>
                <dd className="font-medium">{detail.attribute}</dd>
              </>
            ) : null}
            {detail.level !== null ? (
              <>
                <dt className="text-zinc-500">Level</dt>
                <dd className="font-medium">{detail.level}</dd>
              </>
            ) : null}
            {detail.atk !== null ? (
              <>
                <dt className="text-zinc-500">ATK / DEF</dt>
                <dd className="font-medium">
                  {detail.atk} / {detail.def ?? "—"}
                </dd>
              </>
            ) : null}
            {detail.archetype ? (
              <>
                <dt className="text-zinc-500">Archetype</dt>
                <dd className="font-medium">{detail.archetype}</dd>
              </>
            ) : null}
          </dl>
        </div>
      </div>

      {detail.description ? (
        <section className="mt-5 whitespace-pre-wrap rounded-lg border border-zinc-200 bg-white p-3 text-sm leading-relaxed dark:border-zinc-800 dark:bg-zinc-900">
          {detail.game === "MTG" ? (
            <InlineSymbols text={detail.description} />
          ) : (
            detail.description
          )}
        </section>
      ) : null}

      <VariantPicker
        game={detail.game}
        externalId={detail.external_id}
        name={detail.name}
        variants={detail.variants}
        ownedByVariant={ownedByVariant}
        autoOpen={autoOpen}
      />

      {detail.tcgplayer_url ? (
        <a
          href={detail.tcgplayer_url}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 inline-block text-sm text-zinc-500 underline hover:text-zinc-900 dark:hover:text-zinc-100"
        >
          View on TCGPlayer ↗
        </a>
      ) : null}
    </PageContent>
  );
}
