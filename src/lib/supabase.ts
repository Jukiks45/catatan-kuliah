import { createClient } from "@supabase/supabase-js";

function normalizeSupabaseUrl(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  try {
    // Supabase's REST client appends /rest/v1 itself. Accept env values that
    // already include /rest/v1/ (a common copy-paste mistake) and strip it.
    return new URL(trimmed).origin;
  } catch {
    return trimmed.replace(/\/rest\/v1$/i, "");
  }
}

const supabaseUrl = normalizeSupabaseUrl(
  process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
);
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

export const isSupabaseConfigured =
  Boolean(supabaseUrl && supabaseKey) &&
  !supabaseUrl.includes("xxxxxxxx") &&
  !supabaseKey.includes("xxxxxxxx");

/**
 * Browser Supabase client (publishable/anon key).
 * The publishable key behaves like the legacy anon key for PostgREST + Storage.
 */
export const supabase = createClient(
  supabaseUrl || "https://placeholder.supabase.co",
  supabaseKey || "public-anon-key",
  {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  },
);

export function assertSupabaseConfigured() {
  if (!isSupabaseConfigured) {
    throw new Error(
      "Supabase belum dikonfigurasi. Isi NEXT_PUBLIC_SUPABASE_URL dan NEXT_PUBLIC_SUPABASE_ANON_KEY di .env.local.",
    );
  }
}
