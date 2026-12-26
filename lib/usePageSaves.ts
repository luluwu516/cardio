"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { PageSaves } from "@/lib/unconfirmedSaves";

/** Remembers saves until the server confirms them, for after the user has left.
 *  `openKeys` are the ones that this page still shows as saving or failed. */
export function usePageSaves(openKeys: string[]): PageSaves {
  const path = usePathname();
  const [saves] = useState(() => new PageSaves(path));

  useEffect(() => {
    saves.keepOnly(openKeys);
  });
  useEffect(() => {
    saves.enter();
    return () => saves.leave();
  }, [saves]);

  return saves;
}
