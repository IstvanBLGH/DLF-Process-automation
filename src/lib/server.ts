import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

/** Client cu drepturi depline – DOAR pe server (API-ul de administrare a conturilor). */
export function admin(): SupabaseClient {
  if (!URL || !SERVICE) throw new Error("Lipsește SUPABASE_SERVICE_ROLE_KEY");
  return createClient(URL, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
}

type Caller = { id: string; email: string; role: string; _why?: string };

/** Verifică tokenul trimis de browser; întoarce utilizatorul și rolul lui.
 *  Profilul se citește ca utilizatorul însuși prin ensure_profile (security definer),
 *  așa nu depinde de drepturile cheii de service pe tabele. */
export async function caller(req: Request): Promise<Caller | null> {
  const tok = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/, "");
  if (!tok || !URL || !ANON) return null;
  const u = createClient(URL, ANON, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${tok}` } },
  });
  const { data, error } = await u.auth.getUser(tok);
  if (error || !data.user) return null;
  const email = data.user.email ?? "";
  const p = await u.rpc("ensure_profile");
  if (p.error) return { id: data.user.id, email, role: "", _why: `eroare_profil: ${p.error.message}` };
  const d = p.data as { role?: string; active?: boolean } | null;
  if (!d) return { id: data.user.id, email, role: "", _why: "profil_lipsa" };
  if (d.active === false) return { id: data.user.id, email, role: "", _why: "dezactivat" };
  return { id: data.user.id, email, role: d.role ?? "" };
}
