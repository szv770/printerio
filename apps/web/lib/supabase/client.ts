import { createBrowserClient } from "@supabase/ssr";
import type { Database } from "@/lib/database.types";

/** Browser-side Supabase client. Always RLS-governed (anon/authenticated role). */
export function createClient() {
  return createBrowserClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    // Sign-in codes are only ever exchanged on the server (app/auth/callback). Left on, this client mistakes the invite
    // in /join?code=... for a sign-in code and can then delete the PKCE verifier that Google sign-in needs (depends on timing).
    { auth: { detectSessionInUrl: false } },
  );
}
