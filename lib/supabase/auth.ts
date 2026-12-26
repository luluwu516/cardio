import { redirect } from "next/navigation";

import { AUTH_DOWN_MESSAGE, isAuthOutage } from "@/lib/auth/outage";
import { createClient } from "./server";

/** For Server Actions: the signed-in user, or a redirect to /login. */
export async function requireUser() {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  // Thrown, not redirected: leaving the page would lose unconfirmed changes.
  if (isAuthOutage(error)) throw new Error(AUTH_DOWN_MESSAGE);
  if (!user) redirect("/login");
  return { supabase, user };
}

/** For route handlers: the reply when getUser returned no user. */
export function authErrorResponse(error: { status?: number } | null) {
  return isAuthOutage(error)
    ? Response.json({ error: AUTH_DOWN_MESSAGE }, { status: 503 })
    : Response.json(
        { error: "Your session has ended. Please sign in again." },
        { status: 401 },
      );
}
