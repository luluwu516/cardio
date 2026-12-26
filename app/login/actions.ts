"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { createServerClient, type SetAllCookies } from "@supabase/ssr";

import { defineAction, fail, type ActionResult } from "@/lib/actionResult";
import {
  AUTH_DOWN_MESSAGE,
  isAuthOutage,
  SIGN_OUT_FAILED_MESSAGE,
} from "@/lib/auth/outage";
import { createClient } from "@/lib/supabase/server";

// Doesn't redirect: SignInForm must delete the previous user's saved pages first.
export const login = defineAction(async (
  formData: FormData,
): Promise<ActionResult> => {
  const supabase = await createClient();

  const { error } = await supabase.auth.signInWithPassword({
    email: formData.get("email") as string,
    password: formData.get("password") as string,
  });

  if (error) return fail(isAuthOutage(error) ? AUTH_DOWN_MESSAGE : error.message);
  return { ok: true, data: null };
});

export async function signInWithGoogle() {
  const supabase = await createClient();
  const headersList = await headers();
  const origin = headersList.get("origin") ?? "http://localhost:3000";

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: `${origin}/auth/callback` },
  });

  if (error) {
    redirect(`/login?error=${encodeURIComponent(error.message)}`);
  }

  if (data.url) {
    redirect(data.url);
  }
}

// Longer than the proxy waits, but the user is looking at the button.
const SIGN_OUT_TIMEOUT_MS = 8000;

export const signOut = defineAction(async (): Promise<ActionResult> => {
  const cookieStore = await cookies();
  const save: SetAllCookies = (toSet) => {
    for (const c of toSet) cookieStore.set(c.name, c.value, c.options);
  };
  // supabase-js drops the local session even when Supabase couldn't end it. The
  // user would look signed out while the session stays valid, so the cookies are
  // removed only after a real sign-out.
  let removeSession = () => {};
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: {
        fetch: (url, init) =>
          fetch(url, { ...init, signal: AbortSignal.timeout(SIGN_OUT_TIMEOUT_MS) }),
      },
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: (toSet, headers) => {
          // Not blank: a refreshed session, which is needed if signing out fails.
          if (toSet.some((c) => c.value)) save(toSet, headers);
          else removeSession = () => save(toSet, headers);
        },
      },
    },
  );
  const { error } = await supabase.auth.signOut();
  if (error) return fail(SIGN_OUT_FAILED_MESSAGE);
  removeSession();
  return { ok: true, data: null };
});
