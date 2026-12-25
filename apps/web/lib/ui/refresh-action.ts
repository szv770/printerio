"use server";

import { refresh } from "next/cache";

/** Re-renders the current page only (see quiet-refresh.ts). Reads and writes nothing itself. */
export async function refreshPage(): Promise<void> {
  refresh();
}
