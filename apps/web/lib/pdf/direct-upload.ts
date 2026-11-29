/**
 * Browser side of a direct upload (server side: lib/jobs/staged-upload.ts). A large PDF cannot go inside a Server
 * Action (Vercel rejects request bodies over about 4.5 MB), so: ask the server for a signed upload slot, upload the
 * file straight to Supabase Storage with it, then submit only the staged path. The two failure kinds get different
 * words: the upload itself failing (connection) versus the server saying no (size limit, rate limit, ...).
 */

/** Files at or below this still go inside the form post (one round trip, below the platform body limit). */
export const DIRECT_UPLOAD_THRESHOLD_BYTES = 3_500_000;

export const UPLOAD_NETWORK_FAILED =
  "Your file didn't reach Printio: the connection dropped while uploading it. Nothing was printed. Check your connection and press the button again.";

export type StageResult = { ok: true; path: string } | { ok: false; error: string };

export interface StageDeps {
  getSlot(claimedBytes: number): Promise<{ ok: true; path: string; token: string } | { ok: false; error: string }>;
  upload(path: string, token: string, file: File): Promise<{ error: { message: string } | null }>;
  /** Overridable in tests so retry backoff doesn't actually sleep. */
  wait?(ms: number): Promise<void>;
}

// supabase-js's storage client catches a dropped connection / DNS / CORS failure itself and returns it as
// an `error` rather than throwing, so on the wire a flaky mobile upload looks identical to Supabase
// actually rejecting the file. Tell them apart by message so the user isn't told "use a smaller file" for
// what's really a connection problem, and retry the kind that's worth retrying.
const NETWORK_ERROR_PATTERN = /failed to fetch|load failed|network ?error|ECONNRESET|ETIMEDOUT/i;
const UPLOAD_ATTEMPTS = 3;
const RETRY_DELAY_MS = [1000, 2000];

export async function stageLargeFile(file: File, deps: StageDeps): Promise<StageResult> {
  let slot;
  try {
    slot = await deps.getSlot(file.size);
  } catch {
    return { ok: false, error: UPLOAD_NETWORK_FAILED };
  }
  if (!slot.ok) return { ok: false, error: slot.error };

  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 1; attempt <= UPLOAD_ATTEMPTS; attempt++) {
    let error: { message: string } | null;
    try {
      ({ error } = await deps.upload(slot.path, slot.token, file));
    } catch {
      error = { message: "Failed to fetch" };
    }
    if (!error) return { ok: true, path: slot.path };
    // A previous attempt's bytes may have actually landed even though the client saw a failure first;
    // Supabase reporting a conflict on retry means the file is already there, so that counts as success.
    if (/already exists/i.test(error.message)) return { ok: true, path: slot.path };
    if (!NETWORK_ERROR_PATTERN.test(error.message)) return { ok: false, error: `Storage refused the upload (${error.message}). Try again, or use a smaller file.` };
    if (attempt < UPLOAD_ATTEMPTS) await wait(RETRY_DELAY_MS[attempt - 1] ?? 1000);
  }
  return { ok: false, error: UPLOAD_NETWORK_FAILED };
}

/** The browser half of the real dependencies: the upload itself, with the browser Supabase client and the signed token. */
export async function browserUpload(path: string, token: string, file: File): Promise<{ error: { message: string } | null }> {
  const [{ createClient }, { PRINT_JOBS_BUCKET }] = await Promise.all([import("@/lib/supabase/client"), import("@/lib/storage")]);
  const { error } = await createClient().storage.from(PRINT_JOBS_BUCKET).uploadToSignedUrl(path, token, file, { contentType: "application/pdf" });
  return { error: error ? { message: error.message } : null };
}
