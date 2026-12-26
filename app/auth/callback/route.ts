import { NextResponse } from "next/server";

import { AUTH_DOWN_MESSAGE, isAuthOutage } from "@/lib/auth/outage";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(`${origin}/`);
    }
    return NextResponse.redirect(
      `${origin}/login?error=${encodeURIComponent(
        isAuthOutage(error) ? AUTH_DOWN_MESSAGE : error.message,
      )}`,
    );
  }

  // Without a code, Supabase explains why in error_description, e.g. "Signups
  // not allowed for this instance" for someone who wasn't invited.
  const reason = searchParams.get("error_description") ?? "Missing OAuth code";
  return NextResponse.redirect(
    `${origin}/login?error=${encodeURIComponent(reason)}`,
  );
}
