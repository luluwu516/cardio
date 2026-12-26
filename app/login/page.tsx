import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { ClearOfflineCache } from "@/components/ClearOfflineCache";
import { AUTH_DOWN_MESSAGE } from "@/lib/auth/outage";
import { signInWithGoogle } from "./actions";
import { SignInError, SignInForm } from "./SignInForm";

type SearchParams = Promise<{ error?: string }>;

export default async function LoginPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  // Set by the proxy for signed-in users. Asking Supabase again here would double
  // the wait while Auth is down.
  const requestHeaders = await headers();
  if (requestHeaders.get("x-cardio-user-name")) redirect("/");
  // Set by the proxy when there is a session that it can't check.
  const authDown = requestHeaders.has("x-cardio-auth-down");

  const { error } = await searchParams;

  return (
    <main className="flex min-h-screen items-center justify-center bg-zinc-50 px-4 py-12 dark:bg-black">
      {/* Not while the user may still be signed in: these pages are all they can
          read until Supabase is back. Whoever signs in next deletes them. */}
      {authDown ? null : <ClearOfflineCache />}
      <div className="w-full max-w-sm space-y-6">
        <div className="space-y-2 text-center">
          <h1 className="text-3xl font-semibold tracking-tight">cardIO</h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Sign in to manage your YGO &amp; MTG collection.
          </p>
        </div>

        {authDown ? (
          <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
            <p>{AUTH_DOWN_MESSAGE}</p>
            {/* A full load, which the service worker answers with the saved copy. */}
            <a href="/collection" className="inline-block font-medium underline">
              Open your saved collection
            </a>
          </div>
        ) : null}

        {error ? <SignInError>{error}</SignInError> : null}

        <SignInForm>
          <div className="space-y-1">
            <label htmlFor="email" className="text-sm font-medium">
              Email
            </label>
            <input
              id="email"
              name="email"
              type="email"
              required
              autoComplete="email"
              className="w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm outline-none focus:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-900"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="password" className="text-sm font-medium">
              Password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              required
              minLength={6}
              autoComplete="current-password"
              className="w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm outline-none focus:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-900"
            />
          </div>
          <div className="pt-1">
            <button
              type="submit"
              className="w-full rounded-md bg-zinc-900 px-3 py-2 text-sm font-medium text-white hover:bg-zinc-800 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
            >
              Sign in
            </button>
          </div>
        </SignInForm>

        <div className="flex items-center gap-3">
          <div className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
          <span className="text-xs text-zinc-500">or</span>
          <div className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
        </div>

        <form>
          <button
            formAction={signInWithGoogle}
            className="w-full rounded-md border border-zinc-300 px-3 py-2 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
          >
            Continue with Google
          </button>
        </form>
      </div>
    </main>
  );
}
