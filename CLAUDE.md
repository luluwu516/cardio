@AGENTS.md

# cardIO

Personal, invite-only PWA for tracking a Yu-Gi-Oh! (YGO) and Magic (MTG) collection, building decks against owned cards, and shopping from wishlists in a store. Mobile-first, and it holds a real collection of 3,000+ cards, so treat data-loss bugs as the most serious kind.

Stack: Next.js 16 App Router, React 19, TypeScript strict, Tailwind 4, Supabase (Postgres + Auth + RLS), Vitest. Hosted on Vercel. `README.md` has the product background and design write-ups.

## Commands

```bash
npm run dev                        # http://localhost:3000, needs .env.local
npx tsc --noEmit                   # type-check (no npm script)
npm run lint
npm test                           # vitest run
npx vitest run lib/csv.test.ts     # one file
npm run build
```

CI (Node 22) runs type-check, lint, test, then build on PRs and pushes to `main`. Run the first three before calling a change done, plus the build if you touched routing, config or the server/client boundary.

Env vars are listed in `.env.local.example`. There is no local or mock database: dev writes go to whichever Supabase project `.env.local` names, so assume they are real.

## Layout

```
proxy.ts                  Next 16's middleware; calls lib/supabase/middleware.ts
app/collection/           Home screen ("/" redirects here). actions.ts: quantity edits, backup/restore
app/search/               Client search page. actions.ts: applyDelta (set an owned quantity, used by VariantPicker)
app/cards/[game]/[externalId]/   Card detail + VariantPicker
app/decks/                Decks and wishlists; [id]/ has DeckEditor and WishlistStoreView
app/api/search/[game]/    Authenticated proxy to the card APIs
app/api/collection/search/  Search within owned cards (deck builder)
app/api/health/           Cron ping, guarded by CRON_SECRET
lib/cards/                API clients and pure card logic (no React)
lib/supabase/server.ts    Session-scoped client; there is no browser client
components/               Shared UI
public/sw.js              Hand-written offline service worker
supabase/schema.sql       Entire database schema
```

## Architecture

- **Reads:** Server Components query Supabase directly. **Writes:** Server Actions in each feature's `actions.ts`, which check the user, write, then `revalidatePath`. **Route Handlers** exist for searches the browser triggers, plus health.
- **Auth:** `proxy.ts` refreshes the session on every matched request and redirects signed-out page requests to `/login`. If Supabase Auth itself fails (no status, 429, 5xx, or no answer within 5 seconds), pages get a 503 and `/api/*` a JSON 503 straight from the proxy, and the session cookies are kept. Never read a failed `getUser` as "signed out": check its error with `isAuthOutage`. It treats all of `/api/*` as public, so **every new route handler must check auth itself** (return `authErrorResponse(error)` when there is no user). Server Action requests also pass through without a session, so **every action must check the user itself** with `requireUser` from `lib/supabase/auth.ts`, which redirects to `/login`; a redirect from the proxy would hand the action the login page's HTML. The matcher skips `/manifest.webmanifest` and `/sw.js`, which must load without a session, and image files at the root of `public/` only. Put new images there, not in subfolders.
- The proxy passes the display name to `TopBar` and the login page in the `x-cardio-user-name` header (URL-encoded, since headers are Latin-1 only; any inbound copy is stripped), which avoids a second auth call per page.
- **Signing in and out:** both buttons call their action from client code, delete the saved pages (`deleteSavedCopies`) and then load the next page in full. `supabase.auth.signOut()` clears the local session even when Supabase answers with an error, so `signOut` removes the cookies only after a real sign-out. A failed one keeps the session, the saved pages and unconfirmed edits.
- **External APIs:** YGOPRODeck (YGO) and Scryfall (MTG), called only from the server. Clients live in `lib/cards/ygoprodeck.ts` and `lib/cards/scryfall.ts`. Give every upstream fetch `AbortSignal.timeout(8000)` and a `next.revalidate`.

## Data model

| Table | Holds | Key |
| --- | --- | --- |
| `cards` | Card data shared by all users, cached from the APIs | unique `(game, external_id)` |
| `user_cards` | Owned quantity per variant | unique `(user_id, card_id, variant)` |
| `decks` | Decks and wishlists (`is_wishlist`) | `id` |
| `deck_cards` | Quantity, board, note | `(deck_id, card_id, board)` |

- `Game` is `"YGO" | "MTG"`. `external_id` is the YGO passcode or the Scryfall id. An MTG row is one printing; a YGO row covers every printing of the card.
- `variant` is a YGO rarity or an MTG finish (Nonfoil / Foil / Etched). One card can span several `user_cards` rows, so **sum across variants** to get an owned count.
- Quantities must be > 0. Reaching zero deletes the row.
- Adding a deck's missing cards to a wishlist goes through the SQL function `add_to_wishlist`, which adds to the stored quantities in one statement. Don't read them and write back the sum: a change made in between is lost.

### Invariants

1. **`cards` is insert-only for clients.** RLS has no UPDATE policy. Insert with `upsert(..., { onConflict: "game,external_id", ignoreDuplicates: true })`, then re-select the id, because skipped duplicates are not returned. `ensureCard` in `lib/cards/upsert.ts` does this when someone saves a card; pass `mayCreate` only for a first copy.
2. **No `service_role` key.** Everything runs under the user's RLS-scoped session. New tables need both explicit `grant`s and RLS policies; tables created by SQL get no automatic grants. Functions are the opposite: everyone may call them, so revoke `execute` from `public, anon`.
3. **PostgREST silently truncates at 1000 rows.** Read any query that can exceed that with `readAll` (`lib/supabase/readAll.ts`), which pages with `.gt("id", lastId).order("id").limit(1000)`. Don't pass hundreds of ids to `.in()` either: the URL gets too long at about 400, so nest the related rows in the select instead. Don't use `.range()`: it counts rows, so a row deleted between two pages makes it skip another one.
4. **`/collection` must not select `raw`.** It is the landing page and `raw` is several KB per row. Use the derived columns `set_name`, `race`, `level`, `colors`. Adding one means updating `schema.sql` (column + backfill), `lib/cards/rawFields.ts`, `lib/cards/upsert.ts` and `cardFromRow` in `lib/backup.ts`.
5. **`cards.raw` is frozen when first cached.** Prices and banlist status go stale, so the deck page refetches prices for missing cards and pulls the current banlist. `revalidatePath` also drops the cached upstream responses of that page, so every save there fetches them again.
6. **Backup/restore must round-trip without calling the card APIs.** One CSV holds the collection rows first, then one row per deck or wishlist card (blank `variant`), then one row per empty deck. `raw` is written only on a card's first row, so restore must run the rows in order. A failed read must fail the whole backup. Restore sends batches of at most 100 rows and 900 KB (`importBatches`) to stay under the Server Action body limit, and must stay idempotent. It reuses `deck_id`, keeps the name of a deck that exists, never deletes, and skips decks another user owns, which must not fail the batch. A row without a valid `raw` may update the quantity of an existing card, but never create the card: `cards` rows can't be corrected afterwards. The CSV format lives in `lib/backup.ts`; files made by older versions must stay importable.

### Schema changes

There is no Supabase CLI or migration runner. `schema.sql` is the source of truth: it must stay re-runnable and work for both fresh and existing databases. Make the change there, add a dated entry to its header changelog, and tell the user to run the SQL in the Supabase SQL Editor before deploying. The exception is a backfill that only corrects what the code used to insert: run it after deploying, because the old code keeps inserting wrong rows until then. See `supabase/migrations/README.md`.

## Domain rules

- **Aliases:** `lib/cards/aliases.ts` corrects outdated upstream names. Pass names through `applyAlias` wherever they are displayed or used in a TCGPlayer link, and use `aliasesMatching` in searches. Never write the alias to the database.
- **Rarities:** YGOPRODeck returns junk rarities. Go through `lib/cards/variants.ts`; unknown but plausible values are kept on purpose. A rarity the user types goes through `resolveTypedRarity`, so another spelling doesn't become a second row. Rows already stored under a junk or misspelled rarity must stay visible and editable; never rename or merge them automatically.
- **Boards:** `boardForCard` sends Fusion/Synchro/Xyz/Link to `extra`. A card sits on one board per deck. `side` and `commander` are allowed by the schema but have no UI.
- **Deck checks** (YGO main 40–60, extra 0–15, copies per TCG banlist) only warn; they never block an edit.
- **Wishlist quantities** are copies still to buy, with owned ones already left out. Never subtract `owned` from them again.
- **Wishlists** are flat: always `main`, no banlist or size rules, and cached prices only (live lookups for a long one would take several batches).
- **Store mode** is shown to shop staff. Never display `deck_cards.note` there. Its check-offs live in `sessionStorage` and don't change the wishlist.
- **YGOPRODeck quirks:** `num`/`offset` return 500s, so results are sorted and sliced locally. An ATK or DEF of `-1` means "?" (its own `lte` filters return those cards too), and a Link monster has a `level` of 0 or null. A few Xyz and Synchro monsters really are Level 0, so tell them apart by `linkval` or the type: use `pickYgoStats` and `shownLevel`. Some names come HTML-encoded (`&apos;`, `&amp;`): decode them once with `decodeEntities` before storing or showing them. `raw` keeps the original, and `decode_entities` in `schema.sql` repeats the rules, so change both together. HTTP 400 means no match. More than 20 requests per second gets our IP blocked for an hour, which breaks YGO search for everyone, so look up several cards with `getYgoByIds`, never one request per card. Names with special characters are found through the archetype fallback.
- **Scryfall quirks:** 404 means no match. Look up several cards with `getScryfallByIds`: `/cards/collection` takes 75 ids and allows 2 requests per second. `unique=art` keeps alternate-art printings separate. Without `order` it sorts by name (it has no relevance ranking), and with `order` always send `dir`: the default is descending for some fields. A bare `or` in a name is an operator, so it gets quoted. Sort options must match between `MTG_SORT_FIELDS` and `MTG_SORTS`. `order=usd` uses the nonfoil price, or else foil, or else etched, and puts cards without a price first when ascending.
- **Prices on `/search`** come from the search reply itself (`lib/cards/price.ts`), never from extra requests. YGOPRODeck has one price per card for all rarities, so it is shown as an estimate, and its `0.00` means no price.
- **MTG cards with two faces or halves:** Scryfall moves some fields to `card_faces`, and which ones depends on the layout (a split card keeps its colors but not its text). Always read `type`, `mana_cost`, `description` and `colors` through `pickMtgFields`; the backfill in `schema.sql` repeats its rules, so change both together. The Type filter uses the front face only.
- **Curly quotes:** phone keyboards type ’ and “”, card data uses ' and ". Pass what the user typed through `straightQuotes` when comparing or sending it, but never change the input's own value, which would move the cursor.

## UI conventions

- **Quantity edits are staged:** −/+ changes local state and only Confirm writes. Use `lib/useQuantityEdits.ts`, with the rules in `lib/quantity.ts`, and show the buttons with `components/QuantityStepper.tsx`, which holds no logic. The browser sends the target and the quantity seen at the first press, and the action writes only if the stored quantity still matches, in the same query. Never send a delta: a retry after a lost reply would apply it twice. Never refresh the expected quantity of an open edit either, since the newer number may already include it. After a conflict, write nothing, drop the edit and show the latest quantity. After any other failure, keep the edit so the user can retry. An edit whose card isn't on the screen must stay reachable: the deck editor lists those from `hiddenEdits`.
- **Text drafts:** wishlist notes and the deck name use `lib/useDrafts.ts`, with the rules in `lib/draft.ts`. Keep only what the user typed and show the stored value otherwise, so an untouched field never writes. Drop a draft only once the page has the saved value, and keep it after a failure. When two devices type, the last save wins. Note drafts live in `DeckEditor`, because Store mode removes the rows, and unsaved ones are sent when it unmounts or the page goes to the background (`visibilitychange`), the last event a phone reliably fires before closing the app. That save is best effort: nothing waits for the reply, and offline nothing is sent. Never save the deck name that way: it needs Save.
- **Errors appear inline.** Next.js hides thrown Server Action messages in production, so actions called from client code return expected errors: wrap them in `defineAction`, return `fail(message)`, and call them with `callAction` inside a `try`/`catch` (`lib/actionResult.ts`). `callAction` throws on a returned error, and calling the action directly is a type error. It throws `LostReplyError` when no reply came back, so the action may have saved; if repeating the action isn't safe, tell the user to check first. The same goes for a Supabase write that fails without an `error.code`: no answer came from the database, so the write may have been saved. Don't wrap `redirect()` in a `try`; it works by throwing. Forms on `/decks` and the deck page call their action from `onSubmit` and show the error in place: a redirect to `?error=` rebuilds the page and loses unconfirmed quantities and drafts, and a dropped connection makes a form action throw into `app/error.tsx`. Check the `error` of every Supabase write, since the client returns errors rather than throwing.
- **Error text** for the user comes from `lib/dbError.ts` (server only), which also logs the original error without personal data. Never show or return a raw `error.message` from Supabase or a card API. Use `saveFailed` for the write itself: without an `error.code` it says that the change may be saved.
- **Saves the user can't see any more:** `useQuantityEdits` and `useDrafts` record each save (`lib/unconfirmedSaves.ts`) until it is confirmed. After the user leaves the page, `SaveNotices` in the root layout lists those that are running, failed or were never answered. It never sends anything again. The labels are also shown in Store mode, so they must not contain the text of a note.
- **A save must not cost the other edits.** Every save renders the page again. `components/PageContent.tsx` is the `<main>` of each page with the user's data: when a query fails in that render, it keeps the content already on the screen, so every return of the page must use it (`failed` for an error). When the connection breaks after the result but before the new page, `keepPageWhenReplyBreaks` keeps the page too. Both make `SaveNotices` say that the page is out of date. Before a `router.refresh()` on a page with edits, call `downloadLatest`: a failed refresh reloads the whole page. Don't run a save in `startTransition`: React then holds back every link until the reply arrives.
- **Search is submit-driven** on `/search` and in the deck editor (draft vs committed state). Both get their results from `lib/useSearchResults.ts` and keep their own form state. Pass it a new request object on every submit, or a failed search can't be retried with the same words. `/collection` filters live in the browser over all rows; its name search goes through `nameMatcher`, which ignores accents and symbols but never finds less than the plain text comparison. `/search` writes each committed search to the URL with `history.replaceState`. **Never call `router.replace` when a page opens:** it asks the server for the page again, and when that fails (offline, for example) Next reloads the whole page, which asks again, without end. `/search` did this.
- **View state is mirrored to the URL** so Back restores it. `/collection` uses `history.replaceState` deliberately; a debounced router call loses params when the user taps a card quickly. The page number is part of it, and any new filter or sort goes back to page 1 (`lib/collectionView.ts`). `/decks` does the same. On both, the first render repeats the filters the server used, passed as props, and only then follows the URL (and only then may write it): offline, the page can be a copy saved under other filters, and reading the URL during hydration would not match it. For the same reason, sort text with `compareText`, never `localeCompare` without a locale, and write dates and other text that depends on the user's language or time zone only in the browser, with `useHydrated`.
- **Saved copies say so.** Every page that shows the user's data renders `<SavedCopyNotice renderedAt={renderTime()} />` first in its `<main>`. The service worker marks a saved page with a `cardio-saved-copy` meta tag holding that same time, and the notice shows only while the two match, so it goes away as soon as newer content arrives. While it shows, it also asks the worker (`compareSavedCopy`) whether a newer copy is stored: it hides when only the time differs, and says that a newer version is available when more does. No answer (still downloading, failed, an older worker) leaves it as it is. When the phone is online again, or the app comes back to the foreground (where it can have missed that event, and iOS stops downloads), and there is still no answer, it asks with `retry`: the worker then downloads this page only. It tries at most twice, 1 second and then 5 seconds later, because phones can say "online" before requests work. It asks again each time it appears and when Back restores the document (`pageshow`): remembering "same" would present old content as the latest after a save on another page. Never refresh the page by itself here: Back right after tapping a card then sometimes showed an empty page. Don't decide this from the phone's clock, which can be wrong. A saved copy doesn't disable editing: quantity saves compare the old value.
- **Offline is read-only.** Disable anything needing the network with `useOnlineStatus()`, but not links: a card opened before must still open. Form buttons use `components/SubmitButton.tsx`, which does this and can ask before a delete.
- **Tapping the tab of the page on the screen** only clears its filters (`BottomTabBar`). It sends no request: a link that fails loads the whole page, which drops unconfirmed quantities, and a `router.refresh()` there left an empty page on Back when a card was tapped right after. It changes the URL, and the page follows with `lib/useUrlChange.ts`; a new page that keeps its filters in state must do the same. `/search` works this way too, and its first render also repeats the search the server used.
- **Styling:** Tailwind utilities, `zinc` palette, emerald = owned/done, red = error/missing, amber = offline/wishlist. Dark mode follows the system, so pair colors with `dark:` variants. Pages use `mx-auto w-full max-w-3xl px-4 pb-24 pt-6` (`max-w-5xl` for search); `pb-24` clears the fixed tab bar. Fixed elements need `env(safe-area-inset-*)`.
- Use `next/image` for card art. Optimization is off in `next.config.ts` to save Vercel quota; new image hosts still go in `remotePatterns`.
- **Accessibility:** a toggle button says whether it is on with `aria-pressed`, a control whose label is hidden on phones gets an `aria-label`, and an error that appears after an action has `role="alert"`. `globals.css` makes every field 16px on touch screens, or iPhones zoom in when one is tapped.
- Card links on `/collection` have `prefetch={false}`: prefetching sent about 20 requests per page of cards and didn't open them any faster.
- UI text is English.

## Service worker

Registered in production builds only; test it with `next build && next start` or a deployment. `lib/sw.test.ts` runs the real `public/sw.js` with fake caches and a fake network: extend it when you change the worker, since most of its bugs are about order.

- **What is saved:** one HTML copy per page under `/collection`, `/search`, `/decks` and `/cards`, without the query string. RSC payloads are never saved: they only fit the router state they were made for. `/api`, `/auth` and non-GET requests are never cached. Only a complete answer is stored (it ends with `</html>`), and a page whose query failed must show the message with `components/LoadError.tsx`, whose `data-offline-skip` attribute keeps it from replacing the user's copy. Pages stream, so errors and `notFound()` still answer 200; the worker recognizes them in the HTML. When there is a copy, it shows that instead of the error, for links too.
- **When there is a copy,** a page gets `LIMIT` (3.5 seconds) to arrive in full, scripts included, before the copy is shown. The first bytes are only `loading.tsx`, and once they are sent there is no way back. The next `SLOW_PERIOD` uses copies right away, and the download goes on in the background. Without a copy it streams as usual and never times out.
- **Comparing copies:** `showCopy` puts a hash of the page without its time in the tag's `data-version`, and `compare` hashes the stored copy the same way after waiting for a running download. It sends no request, except with `retry` when nothing newer is stored, and keeps nothing in memory, because iOS stops the worker at any time. An equal time means that nothing newer was stored, so it isn't "same". `unordered` sorts the parts first, because Next cuts and orders them differently depending on how fast the database answered. So a page's HTML must depend only on its data: another time or random value in it makes every copy look changed. The query string changes the HTML too, so it is saved in the `X-Cardio-Search` header, and copies with different ones aren't compared. A new deployment counts as a change.
- **Links:** when the RSC request fails or takes too long, the worker answers with an error. Next then loads the page's HTML, so a link and a direct visit show the same copy.
- **Two links tapped quickly:** the same fallback opens the older link when its request fails later, or when WebKit cancels it. `newerTap` in the worker sends that page load on to the link tapped last.
- **No endless reloads:** the same fallback would make a page that asks for its own data load again and again. `showCopy` therefore adds the script `keepPage` to every copy it serves: the page isn't told that such a request failed and stays as it is. It has to be in the page, because copies saved by earlier versions still run the old code. Don't leave the request unanswered in the worker instead: WebKit cancels it when a link is tapped, and Next takes that for a failure and goes back to the old page.
- **After a save, tell the worker** with `lib/savedCopies.ts`, naming every page that shows the changed data, and only once the server has confirmed it. A write that skips this leaves old data offline. Each page has at most one download running and one queued, and loads are numbered so an older answer can't replace a newer one. All of this is best effort: if the app is closed or the signal goes right after a save, the old copy stays until the page is opened again online.
- **Caches:** `CACHE` (`cardio-offline-v1`) holds private pages, and `deleteSavedCopies` deletes every `cardio-offline` cache. Bump it only when the format of the content changes, since a new name deletes the offline collection on users' devices. `cardio-static-v1` holds files from `/_next/static` only and survives signing out. After a save, files that no saved page needs are deleted.
- **When the user changes:** `/login` deletes the saved pages, except when the proxy says (`x-cardio-auth-down`) that there is a session it can't check: the user is probably still signed in and has nothing else to read. Whoever signs in next deletes them then, in `SignInForm`, or in the worker's `signIn` for Google. A new way to sign in must do the same. Open the cache before the fetch, in every download: if the cache is deleted meanwhile, the late write goes to the deleted cache instead of putting private data back.
- **Older versions** left several copies per page and RSC payloads in `CACHE`. They must keep working until the page is saved again: `savedPage` picks the newest copy by its `Date` header, and `oldPageData` serves the payloads.
- **Launch:** the installed app opens `/`. When `/collection` has a saved copy, the worker redirects there without asking the server, because `/` does nothing else and a signed-out user gets from there to `/login` too. If `/` ever does more, change `launch`. Without a copy the server answers, and the worker redirects only when that fails or gets a 503.
- Next can show a page without the worker seeing its HTML (after email sign-in, or an action that redirects), so `components/SaveForOffline.tsx` reports each visited page and the worker downloads it if no copy exists.

## Code style

- Import across folders with `@/`. Keep feature-specific components in their route folder.
- `"use server"` files can only export async functions, so put pure logic in `lib/` with a `*.test.ts` beside it. Tests cover pure functions, plus API clients and a few actions with a stubbed `fetch`; there are no component or E2E tests.
- Comments explain why, often recording a past bug. Read them before simplifying code, and update them when behavior changes.
- Commits follow `type(scope): summary`, e.g. `fix(collection): …`.
