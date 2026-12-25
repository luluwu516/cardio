"use client";

import type { ReactNode } from "react";

import { useOnlineStatus } from "@/lib/useOnlineStatus";

/** Submit button for forms rendered by Server Components: disabled offline, and
 *  asks first when `confirmText` is set. */
export function SubmitButton({
  className,
  confirmText,
  children,
}: {
  className: string;
  confirmText?: string;
  children: ReactNode;
}) {
  const online = useOnlineStatus();
  return (
    <button
      // These forms work before React has loaded, when onClick can't ask yet. So
      // a button that must ask isn't a submit button and does nothing until then.
      type={confirmText ? "button" : "submit"}
      onClick={
        confirmText
          ? (e) => {
              if (window.confirm(confirmText)) {
                e.currentTarget.form?.requestSubmit();
              }
            }
          : undefined
      }
      disabled={!online}
      title={online ? undefined : "Unavailable offline"}
      className={`${className} disabled:cursor-not-allowed disabled:opacity-40`}
    >
      {children}
    </button>
  );
}
