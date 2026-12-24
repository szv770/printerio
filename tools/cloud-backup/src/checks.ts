// The self-checks of one backup run. Pure functions, tested in test/checks.test.ts.

export interface Manifest {
  server_version: string;
  /** True when the container restored this very dump into a throwaway database and the row counts matched. */
  restore_tested: boolean;
  /** Why not, with any data blanked. */
  restore_error: string;
  /** "schema.table" -> number of rows actually inside the dump file. */
  tables: Record<string, number>;
}

export interface LastGood {
  at: string;
  key: string;
  bytes: number;
  tables: Record<string, number>;
}

/** Must be in every dump. */
export const EXPECTED_TABLES = [
  "auth.users",
  "auth.identities",
  "public.organizations",
  "public.organization_settings",
  "public.profiles",
  "public.organization_members",
  "public.print_jobs",
  "supabase_migrations.schema_migrations",
];
/** Must also hold at least one row. */
export const NOT_EMPTY = ["auth.users", "public.organizations", "public.profiles", "public.organization_members"];
export const MIN_BYTES = 30_000;
/** The watchdog's limit: one night plus a margin. */
export const STALE_HOURS = 26;

export function findProblems(manifest: Manifest, bytes: number, last: LastGood | null): string[] {
  const problems: string[] = [];
  const { tables } = manifest;
  if (manifest.restore_tested !== true) problems.push(`the restore test failed: ${manifest.restore_error || "no reason given"}`);
  for (const t of EXPECTED_TABLES) if (!(t in tables)) problems.push(`table ${t} is missing`);
  for (const t of NOT_EMPTY) if (tables[t] === 0) problems.push(`table ${t} has no rows`);
  if (bytes < MIN_BYTES) problems.push(`file is only ${bytes} bytes`);
  if (!last) return problems;
  if (bytes < last.bytes / 2) problems.push(`file shrank from ${last.bytes} to ${bytes} bytes`);
  for (const t of Object.keys(last.tables)) {
    if (!(t in tables) && !EXPECTED_TABLES.includes(t)) problems.push(`table ${t} disappeared`);
  }
  for (const t of NOT_EMPTY) {
    const before = last.tables[t] ?? 0;
    const now = tables[t] ?? 0;
    if (now > 0 && now < before / 2) problems.push(`table ${t} went from ${before} to ${now} rows`);
  }
  return problems;
}

export function isStale(last: LastGood | null, now: Date): boolean {
  return !last || now.getTime() - Date.parse(last.at) > STALE_HOURS * 3_600_000;
}

/** The container prints one "MANIFEST {json}" line on stderr. */
export function parseManifest(stderr: string): Manifest {
  const line = stderr.split("\n").find((l) => l.startsWith("MANIFEST "));
  if (!line) throw new Error("the dump program did not report what it saved");
  return JSON.parse(line.slice("MANIFEST ".length)) as Manifest;
}
