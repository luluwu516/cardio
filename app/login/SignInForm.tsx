"use client";

import { useState, type ReactNode } from "react";

import { callAction, LostReplyError } from "@/lib/actionResult";
import { deleteSavedCopies } from "@/lib/savedCopies";
import { login } from "./actions";

export function SignInForm({ children }: { children: ReactNode }) {
  const [error, setError] = useState<string | null>(null);

  async function submit(formData: FormData) {
    setError(null);
    try {
      await callAction(login, formData);
    } catch (e) {
      // Without a reply this person may be signed in all the same.
      if (e instanceof LostReplyError) await deleteSavedCopies().catch(() => {});
      setError((e as Error).message);
      return;
    }
    // The saved pages can belong to someone else: /login keeps them while it can't
    // tell whether that person is still signed in.
    await deleteSavedCopies().catch(() => {});
    // A full load, so nothing of the previous session stays in memory.
    window.location.replace("/");
  }

  return (
    // `action`, not onSubmit: a press before React has loaded is then held back
    // and sent later, instead of putting the password in the address bar.
    <form action={submit} className="space-y-3">
      {error ? <SignInError>{error}</SignInError> : null}
      {children}
    </form>
  );
}

export function SignInError({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300"
    >
      {children}
    </p>
  );
}
