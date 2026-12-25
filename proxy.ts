import { type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function proxy(request: NextRequest) {
  return await updateSession(request);
}

export const config = {
  matcher: [
    // The manifest and service worker must load without a session: browsers
    // fetch the manifest without cookies, so a redirect to /login breaks it.
    // Images are skipped at the root only ([^/]*), where public/ keeps them;
    // otherwise /cards/YGO/123.png would reach the card page signed out.
    "/((?!_next/static|_next/image|favicon.ico|manifest\\.webmanifest$|sw\\.js$|[^/]*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
