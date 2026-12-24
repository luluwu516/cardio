import { createServerClient, type CookieOptions } from "@supabase/ssr";
import type { AuthError } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";

import { pickDisplayName } from "@/lib/auth/displayName";

// Page paths that should NOT be redirected to /login when there's no session.
// `/api/*` is also treated as public (handled inline) so API routes return
// their own JSON instead of a 307 to a login page.
const PUBLIC_PATHS = ["/login", "/auth"];

// Request header set on the forwarded request after getUser succeeds.
// components/TopBar.tsx reads it instead of doing a second auth round-trip.
const USER_NAME_HEADER = "x-cardio-user-name";

// True when getUser failed because Supabase is unreachable, broken or rate
// limiting us, which says nothing about whether the user is signed in.
function isAuthOutage(error: AuthError | null): boolean {
  if (!error) return false;
  return !error.status || error.status === 429 || error.status >= 500;
}

export async function updateSession(request: NextRequest) {
  // Strip any inbound copy of our user-name header so a client can't forge
  // it on a public route where middleware doesn't otherwise set it.
  const fwdHeaders = new Headers(request.headers);
  fwdHeaders.delete(USER_NAME_HEADER);

  // Cookies Supabase wants to write during getUser are collected and applied
  // to the final response at the bottom.
  let pendingCookies: { name: string; value: string; options: CookieOptions }[] = [];

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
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
  const { data: { user }, error } = await supabase.auth.getUser();
  const outage = isAuthOutage(error);

  const path = request.nextUrl.pathname;
  const isApi = path.startsWith("/api/");
  const isPublic = isApi || PUBLIC_PATHS.some((p) => path.startsWith(p));

  // supabase-js drops the session when a token refresh gets a 429. Don't pass
  // that on: the refresh token is still good once the outage ends. A refresh
  // that succeeded has non-empty values (plus blanks for stale chunks) and must
  // be kept whole.
  if (pendingCookies.length > 0 && outage && pendingCookies.every((c) => !c.value)) {
    // Route handlers can write cookies, so hide the expired session from them:
    // their own client would retry the refresh and clear it for real.
    if (isApi) {
      for (const c of pendingCookies) request.cookies.delete(c.name);
      fwdHeaders.set("cookie", request.headers.get("cookie") ?? "");
    }
    pendingCookies = [];
  }

  // Encoded because header values are Latin-1 only: a name like "吳露" would
  // otherwise throw here and fail every request. TopBar decodes it.
  if (user) {
    fwdHeaders.set(USER_NAME_HEADER, encodeURIComponent(pickDisplayName(user)));
  }

  let response: NextResponse;
  if (outage && !isPublic) {
    // Not a redirect: /login wipes the offline cache, and the user may well be
    // signed in. The service worker answers a 503 with the cached page.
    response = new NextResponse(
      "cardIO can't reach its database right now. Please try again in a few minutes.",
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  } else if (!user && !isPublic) {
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
