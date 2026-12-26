import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { pickDisplayName } from "@/lib/auth/displayName";
import { AUTH_DOWN_MESSAGE, isAuthOutage } from "@/lib/auth/outage";

// Page paths that should NOT be redirected to /login when there's no session.
// `/api/*` is also treated as public (handled inline) so API routes return
// their own JSON instead of a 307 to a login page.
const PUBLIC_PATHS = ["/login", "/auth"];

// Request header set on the forwarded request after getUser succeeds.
// components/TopBar.tsx and app/login/page.tsx read it instead of doing a
// second auth round-trip.
const USER_NAME_HEADER = "x-cardio-user-name";

// Request header that tells /login the user may still be signed in: there is a
// session cookie, but Supabase Auth can't check it.
const AUTH_DOWN_HEADER = "x-cardio-auth-down";

// supabase-js retries a failing token refresh for about 25 seconds, so cap the
// whole auth check instead of each request.
const AUTH_TIMEOUT_MS = 5000;

export async function updateSession(request: NextRequest) {
  // Strip any inbound copy of our own headers so a client can't forge them on a
  // public route where middleware doesn't otherwise set them.
  const fwdHeaders = new Headers(request.headers);
  fwdHeaders.delete(USER_NAME_HEADER);
  fwdHeaders.delete(AUTH_DOWN_HEADER);

  // Cookies Supabase wants to write during getUser are collected and applied
  // to the final response at the bottom.
  let pendingCookies: { name: string; value: string; options: CookieOptions }[] = [];

  const deadline = AbortSignal.timeout(AUTH_TIMEOUT_MS);

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      // Past the deadline the leftover retries fail without reaching Supabase,
      // so they can't rotate the refresh token after we have responded.
      global: { fetch: (url, init) => fetch(url, { ...init, signal: deadline }) },
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (toSet) => {
          for (const c of toSet) request.cookies.set(c.name, c.value);
          pendingCookies.push(...toSet);
        },
      },
    },
  );

  // Required: refreshes the auth token if needed. Calling anything else
  // first risks shipping stale cookies to the browser.
  const result = await Promise.race([
    supabase.auth.getUser(),
    new Promise<null>((resolve) => {
      deadline.addEventListener("abort", () => resolve(null));
    }),
  ]);
  const user = result?.data.user ?? null;
  const outage = !result || isAuthOutage(result.error);

  const path = request.nextUrl.pathname;
  const isApi = path.startsWith("/api/");
  const isPublic = isApi || PUBLIC_PATHS.some((p) => path.startsWith(p));

  // Actions called from client code. The browser would follow a redirect sent from
  // here and give the action the login page's HTML, so the user would only see
  // "An unexpected response was received". Let the action run instead: it checks
  // the user itself and redirects in a way Next's client understands.
  const isAction =
    request.method === "POST" && request.headers.has("next-action");

  // supabase-js drops the session when a token refresh gets a 429. Don't pass
  // that on: the refresh token is still good once the outage ends. A refresh
  // that succeeded has non-empty values (plus blanks for stale chunks) and must
  // be kept whole.
  if (outage && pendingCookies.every((c) => !c.value)) pendingCookies = [];

  // Encoded because header values are Latin-1 only: a name like "吳露" would
  // otherwise throw here and fail every request. TopBar decodes it.
  if (user) {
    fwdHeaders.set(USER_NAME_HEADER, encodeURIComponent(pickDisplayName(user)));
  }

  // Without a session cookie getUser doesn't ask Supabase, so an outage means that
  // there is one.
  if (outage) fwdHeaders.set(AUTH_DOWN_HEADER, "1");

  let response: NextResponse;
  if (outage && isApi) {
    // Answer for the route handler: its own client would start the same retries
    // again, and could clear the session cookies.
    response = NextResponse.json({ error: AUTH_DOWN_MESSAGE }, { status: 503 });
  } else if (outage && !isPublic) {
    // Not a redirect: the user may well be signed in. The service worker answers a 503 with the cached page.
    response = new NextResponse(
      "cardIO can't reach its database right now. Please try again in a few minutes.",
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  } else if (!user && !isPublic && !isAction) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    response = NextResponse.redirect(url);
  } else {
    response = NextResponse.next({ request: { headers: fwdHeaders } });
  }

  // Apply Supabase's pending cookie writes (e.g. a session-clearing hint)
  // to whichever response we return — including the redirect — so they
  // aren't lost on the way to /login.
  for (const c of pendingCookies) {
    response.cookies.set(c.name, c.value, c.options);
  }
  return response;
}
