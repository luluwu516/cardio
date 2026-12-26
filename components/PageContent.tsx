"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

import { setOutdated } from "@/lib/pageRefresh";

/**
 * The <main> of a page with the user's data. A page is rendered again after every save, and when
 * a query fails then, its error message would replace the lists and with them the
 * user's other unconfirmed changes. So the last content that loaded stays, and
 * SaveNotices tells the user. `failed`: `children` is only an error message.
 *
 * Every return of the page must use this, or React starts it over.
 */
export function PageContent({
  className,
  failed = false,
  children,
}: {
  className: string;
  failed?: boolean;
  children: ReactNode;
}) {
  const path = usePathname();
  const [loaded, setLoaded] = useState<ReactNode>(failed ? null : children);
  if (!failed && loaded !== children) setLoaded(children);

  const isOld = failed && loaded !== null;
  useEffect(() => {
    setOutdated(isOld ? path : null);
  }, [isOld, children, path]);

  return <main className={className}>{isOld ? loaded : children}</main>;
}
