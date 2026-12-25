"use client";

import { useMemo } from "react";
import { useRouter } from "next/navigation";
import { createQuietRefresh } from "./quiet-refresh";
import { refreshPage } from "./refresh-action";

export function useQuietRefresh(): () => void {
  const router = useRouter();
  return useMemo(() => createQuietRefresh(refreshPage, () => router.refresh()), [router]);
}
