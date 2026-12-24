import "server-only";
import { googleEnabledInSettings } from "@/lib/auth/google";
import { logger } from "@/lib/logger";

/** Whether the Google provider is switched on in Supabase right now (checked at most once a minute). The button follows
 *  the Supabase switch by itself, so nothing has to be set on the server PC. Any failure means "off": email still works. */
export async function isGoogleSignInEnabled(): Promise<boolean> {
  try {
    const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/settings`, {
      headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY! },
      next: { revalidate: 60 },
      signal: AbortSignal.timeout(3000),
    });
    return res.ok && googleEnabledInSettings(await res.json());
  } catch (e) {
    logger.warn("could not read the Google sign-in setting", { error: e instanceof Error ? e.message : String(e) });
    return false;
  }
}
